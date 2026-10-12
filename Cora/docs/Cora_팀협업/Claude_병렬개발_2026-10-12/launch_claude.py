#!/usr/bin/env python3
"""User-invoked Claude Code launcher; preparation does not start a model call."""
from pathlib import Path
import os, subprocess
CHECKOUT=Path("/Users/boramlim/.local/state/cora/claude-work/cora-parallel-2026-10-12")
EXCHANGE=Path("/Users/boramlim/Library/CloudStorage/GoogleDrive-brlim@hanyang.ac.kr/My Drive/비즈랩_2026Fall 에이전트웍스/Prof.Lim/Cora/outputs/00_Cora_팀공유/Claude_병렬개발_2026-10-12")
PROMPT=EXCHANGE/'00_클로드_실행프롬프트.md'
if not PROMPT.is_file(): raise SystemExit('실행 프롬프트 파일을 찾을 수 없습니다.')
branch=subprocess.check_output(['git','branch','--show-current'],cwd=CHECKOUT,text=True).strip()
if branch!='cora/claude-mvp-completion-2026-10-12': raise SystemExit('클로드 전용 브랜치를 먼저 확인하세요.')
os.chdir(CHECKOUT)
os.environ.update(CORA_DATA_DIR=str(CHECKOUT/'.claude-runtime/synthetic-data'),CORA_GATEWAY='offline',CORA_PRODUCT_MODE='focused',CORA_SCHEDULER='0',CORA_SCHEDULER_AI='0',CORA_PORT='3214')
os.execvp('claude',['claude','--model','claude-opus-5-5','--effort','medium','--add-dir',str(EXCHANGE),'다음 로컬 파일을 읽고 그 범위의 실제 구현과 검수를 시작해: '+str(PROMPT)])

