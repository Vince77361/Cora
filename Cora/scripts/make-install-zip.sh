#!/bin/bash
# 작업 8 설치 ZIP: 커밋된 Cora 폴더만 묶는다(node_modules·작업 DB·비밀 값·만든 파일은 들어가지 않는다).
# 사용: bash Cora/scripts/make-install-zip.sh  → 저장소 바깥 ~/Desktop 대신 현재 폴더에 Cora_설치_날짜.zip
set -euo pipefail
root="$(git -C "$(dirname "$0")" rev-parse --show-toplevel)"
out="${1:-$PWD}/Cora_설치_$(date +%Y-%m-%d).zip"
git -C "$root" archive --format=zip --prefix=Cora/ HEAD:Cora -o "$out"
echo "만듦: $out ($(du -h "$out" | cut -f1)) · 커밋 $(git -C "$root" rev-parse --short HEAD)"
