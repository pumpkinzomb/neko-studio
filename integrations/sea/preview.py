"""Read local MAGI estimates over newline-delimited MCP stdio."""

import asyncio
import json
from decimal import Decimal

from agent_runtime.shot_actions import contained

VERSION = "2025-03-26"


async def exchange(proc, cuts, selection):
    async def request(number, method, params):
        message = dict(jsonrpc="2.0", id=number, method=method, params=params)
        proc.stdin.write(json.dumps(message).encode() + b"\n")
        await proc.stdin.drain()
        reply = json.loads(await proc.stdout.readline())
        if (not isinstance(reply, dict) or reply.get("jsonrpc") != "2.0" or reply.get("id") != number
                or "error" in reply or not isinstance(reply.get("result"), dict)):
            raise ValueError(f"invalid MCP response to {method}")
        return reply["result"]

    async def tool(number, name, args):
        if name not in ("magi_scenes", "magi_preview"):
            raise ValueError("unsupported tool")
        result = await request(number, "tools/call", dict(name=name, arguments=args))
        if result.get("isError"):
            raise ValueError(f"{name} failed")
        data = json.loads(result["content"][0]["text"], parse_float=Decimal)
        if not isinstance(data, dict):
            raise ValueError("invalid MAGI result")
        return data

    hello = await request(1, "initialize", dict(protocolVersion=VERSION, capabilities={},
                                               clientInfo=dict(name="vimax-sea", version="0.1")))
    if hello.get("protocolVersion") != VERSION:
        raise ValueError("unsupported MCP version")
    proc.stdin.write(b'{"jsonrpc":"2.0","method":"notifications/initialized"}\n')
    scenes = (await tool(2, "magi_scenes", {}))["scenes"]
    if not isinstance(scenes, list) or any(c["scene"] not in scenes for c in cuts):
        raise ValueError("MAGI scene list does not match reveal-v2")
    quotes = []
    total = Decimal(0)
    for cut in cuts:
        if "preview" not in cut or selection not in ("all", cut["scene"]):
            continue
        args = cut["preview"]
        data = await tool(3 + len(quotes), "magi_preview", args)
        cost = data["estimated_usd"]
        if (any(data.get(k) != v for k, v in args.items()) or data.get("within_cap") is not True
                or type(cost) not in (Decimal, int) or not 0 <= cost <= Decimal("0.25")):
            raise ValueError("unexpected preview or estimate")
        quotes.append(dict(scene=cut["scene"], estimated_usd=str(cost), fingerprint=data["fingerprint"]))
        total += cost
    return dict(quotes=quotes, total_usd=str(total))


async def estimate(trusted, originals, cuts, selection):
    if not trusted.is_absolute() or trusted.resolve() != trusted or originals.resolve() != trusted / "originals":
        raise ValueError("use an absolute, canonical trusted path matching originals")
    server = contained(trusted, trusted / "magi_mcp/server.py")
    contained(trusted, trusted / "magi_one.py")
    if not server.is_file():
        raise ValueError("missing magi_mcp/server.py")
    proc = await asyncio.create_subprocess_exec(
        "/usr/bin/python3", "-IB", str(server), cwd=trusted, env={},
        stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.DEVNULL)
    try:
        async with asyncio.timeout(30):
            result = await exchange(proc, cuts, selection)
            proc.stdin.close()
            if await proc.wait():
                raise ValueError("MAGI server exited with an error")
            return result
    finally:
        if proc.returncode is None:
            proc.kill()
            await proc.wait()
