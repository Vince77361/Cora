#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/apps/trend-hub"
if ! command -v node >/dev/null || ! command -v npm >/dev/null; then
  echo 'Node.js 22.13 이상과 npm을 먼저 설치해줘: https://nodejs.org/en/download'
  exit 1
fi
node -e 'const [a,b]=process.versions.node.split(".").map(Number);if(a<22||(a===22&&b<13)){console.error("Node.js 22.13 이상이 필요해.");process.exit(1)}'
if [ ! -f node_modules/next/dist/bin/next ]; then
  npm ci --ignore-scripts --no-audit --no-fund
fi
echo '자기 컴퓨터의 Cora를 실행한다. 아래 주소를 브라우저에서 열어줘. 종료: Control+C'
npm run review
