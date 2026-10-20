#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/apps/trend-hub"
# Finder에서 두 번 눌러 열면 PATH가 짧아 Homebrew로 설치한 node·ffmpeg를 못 찾는다.
export PATH="$PATH:/opt/homebrew/bin:/usr/local/bin"
if ! command -v node >/dev/null || ! command -v npm >/dev/null; then
  echo 'Node.js 22.13 이상과 npm을 먼저 설치해줘: https://nodejs.org/en/download'
  exit 1
fi
node -e 'const [a,b]=process.versions.node.split(".").map(Number);if(a<22||(a===22&&b<13)){console.error("Node.js 22.13 이상이 필요해.");process.exit(1)}'
# 영상 만들기에는 FFmpeg가 필요하다(카드뉴스는 없어도 된다).
if ! command -v ffmpeg >/dev/null; then
  echo '알림: FFmpeg가 없어 영상(MP4) 만들기가 안 돼. 카드뉴스는 그대로 쓸 수 있어.'
  echo '      설치: 터미널에서  brew install ffmpeg   (Homebrew가 없으면 https://brew.sh 먼저)'
fi
if [ ! -f node_modules/next/dist/bin/next ]; then
  npm ci --ignore-scripts --no-audit --no-fund
fi
echo '자기 컴퓨터의 Cora를 실행한다. 아래 주소를 브라우저에서 열어줘. 종료: Control+C'
npm run review
