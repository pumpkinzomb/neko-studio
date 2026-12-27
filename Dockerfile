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
RUN ./node_modules/.bin/tsc --noEmit && npm run build:release && node server-modules.mjs /server/node_modules

FROM rust:1.85-slim-bookworm AS rendercore
WORKDIR /build/render-core
COPY render-core/ ./
RUN cargo test --offline --locked && cargo build --release --offline --locked

FROM python:3.12-slim-bookworm AS runtime
COPY --from=frontend /usr/local/bin/node /usr/local/bin/node
# FFmpeg's screen output pulls in 3D drivers and their compiler. Nothing here has a screen, and the check that follows
# proves that FFmpeg and everything it is linked to still load without them.
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg fonts-noto-cjk libstdc++6 libgomp1 ca-certificates && rm -rf /var/lib/apt/lists/* && \
    dpkg --purge --force-depends $(dpkg-query -W -f '${Package}:${Architecture}\n' | grep -E '^(libllvm[0-9]+|libgl1-mesa-dri|mesa-[a-z-]+|libz3-4):') && \
    ! ldd /usr/bin/ffmpeg /usr/bin/ffprobe | grep 'not found' && ffmpeg -v error -f lavfi -i testsrc=d=0.1 -c:v libx264 -f null -
# Public reference research uses a video-only stream and the bundled Node runtime.
RUN printf '%s\n' 'yt-dlp==2026.11.23 --hash=sha256:e9188e0c559905f7ee05acc1ba0b6fb3f310e7565bf6dea5f62b5300e0775e35' \
    'yt-dlp-ejs==0.8.0 --hash=sha256:79300e5fca7f937a1eeede11f0456862c1b41107ce1d726871e0207424f4bdb4' | \
    python -m pip install --no-cache-dir --no-deps --require-hashes -r /dev/stdin && yt-dlp --version
WORKDIR /app
ENV VIMAX_PYTHON_CMD=/app/.venv/bin/python3 NEKO_ACCOUNT_HOME=/data NEKO_ACCOUNT_PORT=4174 NEKO_CONTAINER=1 IMAGEIO_FFMPEG_EXE=/usr/bin/ffmpeg PYTHONDONTWRITEBYTECODE=1 UV_PYTHON_DOWNLOADS=never
COPY pyproject.toml uv.lock ./
# uv only builds this environment. Left out of it: faiss, which only the novel-to-film planner of the local agent uses
# (account mode refuses that agent), and imageio's own copy of FFmpeg, since the system one is here.
RUN --mount=from=ghcr.io/astral-sh/uv:0.9.18,source=/uv,target=/usr/local/bin/uv \
    uv sync --frozen --no-dev --no-install-project --no-install-package faiss-cpu --no-cache --python /usr/local/bin/python3 && \
    rm -f .venv/lib/python3.12/site-packages/imageio_ffmpeg/binaries/ffmpeg-*
COPY . .
COPY --from=rendercore /build/render-core/target/release/libneko_render_core.so ./render-core/target/release/
RUN .venv/bin/python -B -c "from agent_runtime.frame_engine import _native, _library; from agent_runtime.native_schedule import _scheduler, _piece_builder; assert all(_native()) and _scheduler() and _piece_builder() and _library().neko_cache_v1 and _library().neko_motion_v1 and _library().neko_review_v1" && \
    sha256sum agent_runtime/cut_render.py agent_runtime/peak_mix.py agent_runtime/piece_cache.py agent_runtime/frame_engine.py agent_runtime/native_schedule.py agent_runtime/edit_layers.py render-core/src/*.rs web/src/editor.css | sha256sum | cut -c1-16 > /app/web/render-build.txt
COPY --from=pictures /pictures/ ./web/
COPY --from=frontend /build/web/dist ./web/dist
COPY --from=frontend /server/node_modules ./web/node_modules
RUN groupadd -g 10001 studio && useradd -u 10001 -g studio -m studio && install -d -m 0700 -o studio -g studio /data
USER 10001:10001
RUN node --check web/accounts.mjs
RUN cd web && node --input-type=module -e "import 'node:sqlite'; import 'yaml'; import 'pg'; import 'jose'; await import('pdfjs-dist/legacy/build/pdf.mjs')"
RUN .venv/bin/python -c "import cv2; from agent_runtime.cut_render import _font; _font(32); from agent_runtime import studio_board, export_review; import agents.camera_image_generator, pipelines.script2video_pipeline; from utils.video import imageio_ffmpeg; assert imageio_ffmpeg.get_ffmpeg_version()"
ARG STUDIO_REVISION=""
ENV NEKO_BUILD_REVISION=${STUDIO_REVISION}
EXPOSE 4174
CMD ["node","web/accounts.mjs"]
