# syntax=docker/dockerfile:1
FROM node:24-bookworm-slim AS webdeps
WORKDIR /build/web
COPY web/package*.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY web/ ./

# The signed-out home shows pictures of the real editor (web/editor-example). When the committed ones are out of date,
# this stage holds the page to photograph; otherwise it is empty and the next stage installs and does nothing.
FROM webdeps AS editorpage
RUN node editor-example/pictures.mjs stage /page

FROM node:24-bookworm-slim AS pictures
WORKDIR /page
COPY --from=editorpage /page/ ./
RUN mkdir /pictures && if [ -f capture.mjs ]; then \
    apt-get update && apt-get install -y --no-install-recommends chromium-headless-shell fonts-inter fonts-noto-cjk && \
    CHROME_HEADLESS_SHELL="$(command -v chromium-headless-shell)" node capture.mjs /page /pictures; fi

FROM webdeps AS frontend
COPY --from=pictures /pictures/ ./
RUN ./node_modules/.bin/tsc --noEmit && npm run build:release && npm prune --omit=dev --omit=optional --ignore-scripts --no-audit --no-fund

FROM rust:1.85-slim-bookworm AS rendercore
WORKDIR /build/render-core
COPY render-core/ ./
RUN cargo test --offline --locked && cargo build --release --offline --locked

FROM python:3.12-slim-bookworm AS runtime
COPY --from=frontend /usr/local/bin/node /usr/local/bin/node
COPY --from=ghcr.io/astral-sh/uv:0.9.18 /uv /usr/local/bin/uv
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg fonts-noto-cjk libgl1 libglib2.0-0 libstdc++6 libgomp1 ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV VIMAX_PYTHON_CMD=/app/.venv/bin/python3 NEKO_ACCOUNT_HOME=/data NEKO_ACCOUNT_PORT=4174 NEKO_CONTAINER=1 PYTHONDONTWRITEBYTECODE=1 UV_PYTHON_DOWNLOADS=never
COPY pyproject.toml uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project --no-cache --python /usr/local/bin/python3
COPY . .
COPY --from=rendercore /build/render-core/target/release/libneko_render_core.so ./render-core/target/release/
RUN .venv/bin/python -B -c "from agent_runtime.frame_engine import _native, _library; from agent_runtime.native_schedule import _scheduler, _piece_builder; assert all(_native()) and _scheduler() and _piece_builder() and _library().neko_cache_v1 and _library().neko_motion_v1 and _library().neko_review_v1" && \
    sha256sum agent_runtime/cut_render.py agent_runtime/peak_mix.py agent_runtime/piece_cache.py agent_runtime/frame_engine.py agent_runtime/native_schedule.py agent_runtime/edit_layers.py render-core/src/*.rs web/src/editor.css | sha256sum | cut -c1-16 > /app/web/render-build.txt
COPY --from=pictures /pictures/ ./web/
COPY --from=frontend /build/web/dist ./web/dist
COPY --from=frontend /build/web/node_modules ./web/node_modules
RUN groupadd -g 10001 studio && useradd -u 10001 -g studio -m studio && install -d -m 0700 -o studio -g studio /data
USER 10001:10001
RUN node --check web/accounts.mjs
RUN cd web && node --input-type=module -e "import 'node:sqlite'; import 'yaml'; import 'pg'"
RUN .venv/bin/python -c "import cv2; from agent_runtime.cut_render import _font; _font(32); from agent_runtime import studio_board, export_review" && ffmpeg -version >/dev/null
ARG STUDIO_REVISION=""
ENV NEKO_BUILD_REVISION=${STUDIO_REVISION}
EXPOSE 4174
CMD ["node","web/accounts.mjs"]
