from __future__ import annotations

import os
from functools import lru_cache
from pathlib import Path
from typing import Any

import yaml
from utils.image_selection import image_candidate_count_from_config

DEFAULT_LLM_MODEL = "gpt-5.5"
DEFAULT_LLM_MODEL_PROVIDER = "openai"
DEFAULT_NARRATIVE_MAX_TOKENS = 16_384
DEFAULT_LLM_BASE_URL = "https://yunwu.ai/v1"
DEFAULT_IMAGE_MODEL = "gemini-3.1-flash-image-preview"
DEFAULT_IMAGE_BASE_URL = "https://yunwu.ai"
DEFAULT_VIDEO_MODEL = "veo3.1-fast"
DEFAULT_VIDEO_BASE_URL = "https://openrouter.ai/api/v1"
DEFAULT_EMBEDDING_MODEL = "text-embedding-3-small"
DEFAULT_EMBEDDING_MODEL_PROVIDER = "openai"
DEFAULT_RERANKER_MODEL = "BAAI/bge-reranker-v2-m3"


# The local bridge runs a single turn at a time. Frames contain identifiers,
# never API keys. Clear the prior overlay before constructing the next runtime.
_turn_models: dict[str, dict[str, str]] = {}


def select_turn_models(choices=None):
    global _turn_models
    _turn_models = choices or {}
    load_agent_config.cache_clear()


def _resolve_connections(payload):
    store = payload.pop("studio_connections", None)
    defaults = store["defaults"] if store else {}
    entries = {c["id"]: c for c in store["entries"]} if store else {}
    revision = store["revision"] if store else payload.get("studio_connection_revision", "initial")
    original = {k: dict(payload.get(k) or {}) for k in ("llm", "image", "video")}
    # A temporary chat choice must never become the implicit image/video payer.
    if "llm" in _turn_models:
        configured = entries.get(defaults.get("llm", {}).get("connectionId"), original["llm"])
        for role, fallback in (("image", DEFAULT_IMAGE_BASE_URL), ("video", DEFAULT_VIDEO_BASE_URL)):
            section = original[role]
            if role in defaults or role in _turn_models or section.get("api_key") or section.get("disconnected"):
                continue
            base = os.getenv(f"VIMAX_{role.upper()}_BASE_URL") or section.get("base_url") or fallback
            if base.rstrip("/") == (configured.get("base_url") or DEFAULT_LLM_BASE_URL).rstrip("/"):
                payload[role] = {**section, "api_key": configured.get("api_key", "")}
    google = "https://generativelanguage.googleapis.com/v1beta"
    for role, choice in (store or {}).get("search", {}).items():
        if role not in ("embedding", "reranker"):
            raise ValueError("Unknown search role")
        if any(os.getenv(f"VIMAX_{role.upper()}_{field}") for field in ("BASE_URL", "API_KEY", "MODEL", "MODEL_PROVIDER")):
            continue
        entry = entries[choice["connectionId"]]
        base = entry["base_url"]
        if base != "https://openrouter.ai/api/v1" and not (role == "embedding" and base in (google, "https://api.openai.com/v1")):
            raise ValueError("Unsupported search connection")
        payload[role] = {"base_url": base + "/openai" if base == google else base, "model_provider": "openai",
                         "model": choice["model"], "api_key": entry["api_key"]}
    for role, choice in {**defaults, **_turn_models}.items():
        if role not in original or choice.get("revision", revision) != revision:
            raise ValueError("Provider configuration changed. Select the model again.")
        identity = choice["connectionId"]
        entry = entries.get(identity)
        if not store and identity.startswith("legacy-"):
            entry = original.get(identity[7:])
        if not entry or not entry.get("api_key") or (role not in entry.get("roles", [role]) and not (role == "llm" and entry["base_url"] == google)):
            raise ValueError("Model connection is no longer available.")
        payload[role] = {**original[role], "base_url": entry["base_url"],
                         "model": choice["model"], "api_key": entry["api_key"]}
        if role == "llm" and entry["base_url"] == google:
            payload[role]["base_url"] = google + "/openai"
        if role == "llm" and role in _turn_models:
            payload[role]["model_provider"] = "openai"
    return payload


@lru_cache(maxsize=4)
def load_agent_config(workspace_root: str | Path = ".") -> dict[str, Any]:
    path = Path(workspace_root).resolve() / "configs" / "agent.local.yaml"
    if not path.exists():
        # Only new workspaces inherit the template; keep existing private provider/key pairs intact.
        path = Path(__file__).resolve().parents[1] / "configs" / "agent.example.yaml"
    try:
        payload = yaml.safe_load(path.read_text(encoding="utf-8")) or {}
    except yaml.YAMLError as exc:
        raise RuntimeError(f"Invalid configs/agent.local.yaml: {exc}") from exc
    if not isinstance(payload, dict):
        raise RuntimeError("configs/agent.local.yaml must be a YAML mapping")
    return _resolve_connections(payload)


def config_value(section: str, key: str, env_names: list[str], default: str = "", workspace_root: str | Path = ".") -> str:
    for env_name in env_names:
        value = os.environ.get(env_name)
        if value:
            return value
    section_payload = load_agent_config(workspace_root).get(section, {})
    if isinstance(section_payload, dict):
        value = section_payload.get(key)
        if isinstance(value, str) and value:
            return value
    return default


def llm_model(workspace_root: str | Path = ".") -> str:
    return config_value("llm", "model", ["VIMAX_LLM_MODEL"], DEFAULT_LLM_MODEL, workspace_root)


def narrative_max_tokens(workspace_root: str | Path = ".") -> int:
    raw = os.environ.get("VIMAX_NARRATIVE_MAX_TOKENS")
    if raw is None:
        section = load_agent_config(workspace_root).get("llm", {})
        raw = section.get("max_completion_tokens") if isinstance(section, dict) else None
    if not isinstance(raw, (str, int)) or isinstance(raw, bool):
        return DEFAULT_NARRATIVE_MAX_TOKENS
    try:
        return max(256, int(raw))
    except ValueError:
        return DEFAULT_NARRATIVE_MAX_TOKENS


def llm_model_provider(workspace_root: str | Path = ".") -> str:
    return config_value("llm", "model_provider", ["VIMAX_LLM_MODEL_PROVIDER"], DEFAULT_LLM_MODEL_PROVIDER, workspace_root)


def llm_base_url(workspace_root: str | Path = ".") -> str:
    return config_value("llm", "base_url", ["VIMAX_LLM_BASE_URL"], DEFAULT_LLM_BASE_URL, workspace_root)


def llm_api_key(workspace_root: str | Path = ".") -> str:
    return config_value("llm", "api_key", ["VIMAX_LLM_API_KEY", "VIMAX_API_KEY"], "", workspace_root)


def image_model(workspace_root: str | Path = ".") -> str:
    return config_value("image", "model", ["VIMAX_IMAGE_MODEL"], DEFAULT_IMAGE_MODEL, workspace_root)


def image_base_url(workspace_root: str | Path = ".") -> str:
    return config_value("image", "base_url", ["VIMAX_IMAGE_BASE_URL"], DEFAULT_IMAGE_BASE_URL, workspace_root)


def image_api_key(workspace_root: str | Path = ".") -> str:
    key = config_value("image", "api_key", ["VIMAX_IMAGE_API_KEY"], "", workspace_root)
    if key:
        return key
    if load_agent_config(workspace_root).get("image", {}).get("disconnected"):
        return ""
    if "llm" not in _turn_models and image_base_url(workspace_root).rstrip("/") == llm_base_url(workspace_root).rstrip("/"):
        return llm_api_key(workspace_root)
    return ""


def image_num_candidates(workspace_root: str | Path = ".") -> int:
    return image_candidate_count_from_config(load_agent_config(workspace_root))



def embedding_model(workspace_root: str | Path = ".") -> str:
    return config_value("embedding", "model", ["VIMAX_EMBEDDING_MODEL"], DEFAULT_EMBEDDING_MODEL, workspace_root)


def embedding_model_provider(workspace_root: str | Path = ".") -> str:
    return config_value("embedding", "model_provider", ["VIMAX_EMBEDDING_MODEL_PROVIDER"], DEFAULT_EMBEDDING_MODEL_PROVIDER, workspace_root)


def embedding_base_url(workspace_root: str | Path = ".") -> str:
    return config_value("embedding", "base_url", ["VIMAX_EMBEDDING_BASE_URL"], "", workspace_root)


def embedding_api_key(workspace_root: str | Path = ".") -> str:
    return config_value("embedding", "api_key", ["VIMAX_EMBEDDING_API_KEY"], "", workspace_root)


def reranker_model(workspace_root: str | Path = ".") -> str:
    return config_value("reranker", "model", ["VIMAX_RERANKER_MODEL"], DEFAULT_RERANKER_MODEL, workspace_root)


def reranker_base_url(workspace_root: str | Path = ".") -> str:
    return config_value("reranker", "base_url", ["VIMAX_RERANKER_BASE_URL"], "", workspace_root)


def reranker_api_key(workspace_root: str | Path = ".") -> str:
    return config_value("reranker", "api_key", ["VIMAX_RERANKER_API_KEY"], "", workspace_root)


def video_model(workspace_root: str | Path = ".") -> str:
    return config_value("video", "model", ["VIMAX_VIDEO_MODEL"], DEFAULT_VIDEO_MODEL, workspace_root)


def video_base_url(workspace_root: str | Path = ".") -> str:
    return config_value("video", "base_url", ["VIMAX_VIDEO_BASE_URL"], DEFAULT_VIDEO_BASE_URL, workspace_root)


def video_api_key(workspace_root: str | Path = ".") -> str:
    key = config_value("video", "api_key", ["VIMAX_VIDEO_API_KEY"], "", workspace_root)
    if key:
        return key
    if load_agent_config(workspace_root).get("video", {}).get("disconnected"):
        return ""
    if "llm" not in _turn_models and video_base_url(workspace_root).rstrip("/") == llm_base_url(workspace_root).rstrip("/"):
        return llm_api_key(workspace_root)
    return ""


def api_provider_from_base_url(base_url: str) -> str:
    normalized = base_url.strip().lower()
    if normalized.rstrip("/") in {"https://generativelanguage.googleapis.com", "https://generativelanguage.googleapis.com/v1beta"}:
        return "google"
    if "openrouter.ai" in normalized:
        return "openrouter"
    if "yunwu.ai" in normalized:
        return "yunwu"
    return ""


def video_provider(workspace_root: str | Path = ".") -> str:
    """Infer the video API relay/provider from video.base_url.

    This is not a model provider setting. OpenRouter/Yunwu are transport/API
    gateways here, so users should configure base_url and let the adapter pick
    the matching implementation.
    """
    return api_provider_from_base_url(video_base_url(workspace_root))
