# TubeDesk Cloud: the hosted server, with ffmpeg and whisper.cpp for Shorts, captions and thumbnails.
# Railway builds this file (see railway.json). Local build:  docker build -t tubedesk-cloud .
#
# What must be supplied at run time is listed in .env.example. Customer data lives in /data: attach a volume there
# (on Railway: add a Volume to the service with mount path /data; the Dockerfile VOLUME keyword is not allowed there).

ARG BASE_IMAGE=node:22-bookworm-slim

# ---------- stage 1: whisper.cpp, built from a pinned release ----------
FROM ${BASE_IMAGE} AS whisper
ARG WHISPER_TAG=v1.9.6
# The speech model baked into the image. base.en is about 148 MB and handles clear English speech on a small server.
ARG WHISPER_MODEL=base.en
ARG WHISPER_MODEL_URL=https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-${WHISPER_MODEL}.bin
# Optional: the SHA-1 that whisper.cpp publishes for the model (models/README.md). Checked when set.
ARG WHISPER_MODEL_SHA1=
# 1 = transcribe the sample that ships with whisper.cpp during the build and fail the build if the words are wrong.
ARG WHISPER_SMOKE=1
RUN apt-get update \
 && apt-get install -y --no-install-recommends build-essential cmake git ca-certificates curl \
 && rm -rf /var/lib/apt/lists/*
RUN git clone --depth 1 --branch "${WHISPER_TAG}" https://github.com/ggml-org/whisper.cpp /whisper
WORKDIR /whisper
# GGML_NATIVE=OFF: the binary must run on whatever CPU the container lands on, not only on the build machine's.
# -j2 keeps the build inside a small builder's memory and CPU.
RUN cmake -B build -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=OFF -DGGML_NATIVE=OFF \
      -DWHISPER_BUILD_TESTS=OFF -DWHISPER_BUILD_SERVER=OFF -DWHISPER_SDL2=OFF \
 && cmake --build build -j2 --target whisper-cli \
 && strip build/bin/whisper-cli \
 && ./build/bin/whisper-cli --help >/dev/null 2>&1
RUN mkdir -p /models \
 && curl -fL --retry 3 -o "/models/ggml-${WHISPER_MODEL}.bin" "${WHISPER_MODEL_URL}" \
 && if [ -n "${WHISPER_MODEL_SHA1}" ]; then echo "${WHISPER_MODEL_SHA1}  /models/ggml-${WHISPER_MODEL}.bin" | sha1sum -c -; fi \
 && if [ "${WHISPER_SMOKE}" = "1" ]; then \
      ./build/bin/whisper-cli -m "/models/ggml-${WHISPER_MODEL}.bin" -f samples/jfk.wav -l en -ml 1 -sow -osrt -of /tmp/smoke -t 2 >/dev/null 2>&1 \
      && grep -qi "country" /tmp/smoke.srt; \
    fi

# ---------- stage 2: production node_modules (better-sqlite3 is native) ----------
FROM ${BASE_IMAGE} AS deps
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 make g++ ca-certificates \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund \
 && node -e "const D=require('better-sqlite3'); const d=new D(':memory:'); d.exec('select 1'); d.close()"

# ---------- stage 3: the server ----------
FROM ${BASE_IMAGE} AS runtime
# ffmpeg cuts and renders; the fonts are what captions and thumbnail text are drawn with (src/services/render.js looks
# for Inter first and DejaVu after it); tini reaps finished ffmpeg/whisper processes and passes SIGTERM on.
RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg fonts-inter fonts-dejavu-core libgomp1 ca-certificates tini \
 && rm -rf /var/lib/apt/lists/* \
 && test -f /usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf \
 && ffmpeg -hide_banner -filters 2>/dev/null | grep -q drawtext

COPY --from=whisper /whisper/build/bin/whisper-cli /usr/local/bin/whisper-cli
COPY --from=whisper /models /opt/whisper/models

WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY package.json package-lock.json ./
COPY src ./src
COPY mcp ./mcp
COPY scripts ./scripts
RUN chmod 0755 scripts/docker-entrypoint.sh \
 && mkdir -p /data && chown node:node /data

ARG WHISPER_MODEL=base.en
ENV NODE_ENV=production \
    TUBEDESK_CLOUD=1 \
    TUBEDESK_DATA_DIR=/data \
    TUBEDESK_MEDIA=1 \
    TUBEDESK_TRUST_PROXY=1 \
    TUBEDESK_WHISPER_PATH=/usr/local/bin/whisper-cli \
    TUBEDESK_WHISPER_MODEL=/opt/whisper/models/ggml-${WHISPER_MODEL}.bin \
    TUBEDESK_LATE_JOINERS_FROM=2026-12-27T05:00:00Z \
    TUBEDESK_LATE_PAID_FROM=2027-01-02T05:00:00Z \
    TUBEDESK_EXTENSION_IDS=ojfhckbieeblidohphhmfdpmjcldgfbe \
    PORT=8080
# TUBEDESK_EXTENSION_IDS: only the published TubeDesk extension (Chrome Web Store, LLCreativity LLC) may use /api/ext/ from Cloud
EXPOSE 8080

# The entrypoint makes /data writable for the unprivileged "node" user (a freshly attached volume belongs to root),
# then drops to that user before the server starts. The server itself never runs as root.
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8080)+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["tini", "--", "/app/scripts/docker-entrypoint.sh"]
CMD ["node", "src/cloud/main.js"]
