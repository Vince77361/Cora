# Cora 데모 서버 이미지(Render). 영상 렌더에 FFmpeg, 글자 이미지에 Python Pillow, DB에 node:sqlite(Node 22.13+)가 필요하다.
FROM node:22-bookworm-slim

# FFmpeg·Pillow·fontconfig: 영상·자막 렌더와 번들 글꼴 지정에 쓴다. 시스템 한글 글꼴은 넣지 않는다(번들 글꼴만 쓰는 D143).
RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg python3 python3-pil fontconfig ca-certificates \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1

COPY package.json package-lock.json ./
RUN npm ci

COPY . .
RUN npm run build && npm prune --omit=dev

# Render가 PORT를 넣는다. 데이터는 붙인 디스크(CORA_DATA_DIR)에 쓴다.
# 처음 시작할 때 옛 DB면 lib/db/boot.ts가 새 구조로 옮긴다(디스크에 backup-* 폴더가 있어야 하고, 없으면 시작하지 않는다). 마이그레이션 SQL(lib/db/migrations)은 이미지에 그대로 들어 있다.
# 512MB 데모 서버(10/31): glibc가 스레드마다 메모리 영역을 따로 잡아 sharp(libvips) 사용 뒤 RSS가 크게 남는다. 영역 수를 줄인다.
ENV NODE_ENV=production CORA_PYTHON=python3 MALLOC_ARENA_MAX=2
EXPOSE 10000
CMD ["sh", "-c", "mkdir -p \"${CORA_DATA_DIR:-/app/data/cora}\" && exec ./node_modules/.bin/next start -H 0.0.0.0 -p \"${PORT:-10000}\""]
