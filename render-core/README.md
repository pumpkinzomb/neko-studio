# Local render core

Build from the Studio root with the host Rust toolchain:

    cargo build --offline --locked --release --manifest-path render-core/Cargo.toml
    cargo test --offline --locked --manifest-path render-core/Cargo.toml
    NEKO_FRAME_ENGINE=rust .venv/bin/python -m pytest tests/test_frame_engine.py tests/test_cut_render.py tests/test_local_render.py tests/test_layer_parity.py

Restart the local renderer after building. Auto mode loads the host library from
render-core/target/release once per Python process. If unavailable it uses Python.
NEKO_FRAME_ENGINE=python explicitly selects the reference implementation.
NEKO_FRAME_ENGINE=rust requires a compatible library. Rebuild when changing the
ABI or target machine. Never distribute target/ as source.

Rust plans shot boundaries, transition overlaps and caption timing. On macOS
and Linux it also launches FFmpeg and FFprobe directly, without a shell, in
the renderer process group. The host retains the output files and stderr
tail; native timeouts kill and reap the child. Windows uses the Python
process runner. Auto mode only falls back before launch, never after failure.

The native graph builder covers zoom/crop/fit/pad, color presets and the
four video transitions with sample-aligned audio crossfades. It also builds
static title, picture and video filters, normal-speed audio and bell/pop mixes. Rust paints
antialiased masks into RGBA caption tiles. FreeType/Pillow still shapes and
rasterizes glyph masks. Python handles layout, animated layers, masks, variable-speed mix
graphs, image encoding, and file management.

Local recipes can prepare two shots concurrently with the native process
runner, at least four logical CPUs and at most 1920x1080 pixels. Output is
assembled in timeline order. Set NEKO_RENDER_WORKERS=1 to force serial work.
Server renders and Python-only installs remain serial. Repeated captions use
the same PNG only within a single render, keyed by content and style.
Local native renders also reuse identical shot bodies within one render.
Source range, framing, color, speed and gain must match. Shots participating
in blends always encode separately; captions are applied after assembly.

FFmpeg still decodes, composites and encodes.

## Local pipeline

The PC renderer stores content-addressed body intermediates under its private
media cache (pieces-v1, 2 GiB after pruning). Restore verifies the file digest.
Changing the source, framing, speed, color, gain, output profile or encoder
identity invalidates reuse. Bump the cache namespace when changing intermediate
semantics. Captions and audio layers are always recomposited. Set
NEKO_RENDER_CACHE=0 on the PC renderer to disable persistent caching.
Standalone Python callers opt in with NEKO_PIECE_CACHE=<private directory>.
Preview shots up to a third of a second can share one FFmpeg invocation in
groups of up to four; NEKO_RENDER_BATCH=0 disables grouping.
NEKO_PREVIEW_ENCODER=videotoolbox opts in on macOS for preview only; this is a
lossy alternative, not bit-identical to x264. Final exports stay on x264.
The server image tests and builds the native library for its own architecture.

## Native scheduling and range export

The scheduler groups independent shots and places barriers at transitions.
The host keeps file validation, the bounded executor and ordered publication.
For a plain local range without transitions, overlays, captions, music, pans,
padding, fades or whole-program normalization, only intersecting shots need
encoding. Keep whole boundary shots and trim their composed video/PCM in
frame/sample units. Other ranges use absolute timeline composition.

The pieces ABI builds audio tempo/gain, exact-length silence, and the video
and audio transition splits. Cache retention ranks only validated metadata;
the host alone opens files. A missing ABI in auto mode retains the reference
path. Rebuild the library before running the native parity suite:

    .venv/bin/python -m pytest tests/test_native_schedule.py tests/test_render_pipeline.py
