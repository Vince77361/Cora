"""Merge the five audit JSONL files into AUDIT.csv, GAP.csv and summary.json with structural checks.
Fails loudly (exit 1) on any missing/extra/duplicate row, unknown status or ID mismatch with the ledgers."""
import csv, json, os, sys, collections, datetime

REPO = '/Users/boramlim/.local/state/cora/claude-work/cora-parallel-2026-10-12/Cora'
HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(REPO, 'docs/Claude_병렬개발_결과')
LEDGERS = {
    '93': ('docs/Cora_팀협업/25_Cora_현재자료_전체개발체크리스트_2026-10-09.csv', '기능ID', ['out-93a.jsonl', 'out-93b.jsonl']),
    '119': ('docs/Cora_팀협업/레퍼런스_기능체크리스트_2026-10-09/03_원본119_보존참조.csv', 'id', ['out-119a.jsonl', 'out-119b.jsonl']),
    '58': ('docs/Cora_팀협업/레퍼런스_기능체크리스트_2026-10-09/41_로그인앱_세부채택과_남은검수.csv', 'ID', ['out-58.jsonl']),
}
COLS = ['ledger', 'original_id', 'feature', 'acceptance', 'scope', 'code_paths', 'behavior_checked', 'evidence_paths', 'evidence_kind', 'status', 'remaining_independent_work', 'external_input', 'owner', 'source_commit']
STATUSES = ['완료', '부분 구현', '미검증', '외부 입력 대기']
# Claude re-check of every '완료' row and requested corrections. Agent JSONL files stay unchanged; changes are applied here and listed in recheck.
UI_PAST = '완료 기준이 화면 입력→실행→결과→재접속 후 유지를 요구한다. 화면 증거는 과거 커밋의 브라우저 기록(proof JSON)뿐이고 현재 코드 화면은 재검수하지 않았다.'
OVERRIDES = {
 ('119', 'F002'): {'status': '부분 구현', 'why': '카드 대본 가져오기 저장 증거만 있다. 원본 범위인 영상·블로그 각 제작기의 직접 입력 경로 증거가 없고, 기본 focused 모드에서는 labs 전용 경로다. ' + UI_PAST,
                   'remaining_independent_work': '영상·블로그 제작기의 직접 입력 경로를 확인하고 현재 코드 화면에서 입력→저장→재접속 유지를 검수한다.'},
 ('119', 'E206'): {'status': '부분 구현', 'why': '사본·JSON 복원·반출 로직은 현재 시험이 단언한다. 사용자 경로와 실패 복구의 화면 증거는 과거 operations-proof 기록이다.', 'remaining_independent_work': '현재 코드 화면에서 사본·JSON 복원·반출과 실패 복구를 다시 검수한다.'},
 **{('119', i): {'status': '부분 구현', 'why': '편집 로직은 현재 시험이 단언한다. ' + UI_PAST, 'remaining_independent_work': '현재 코드 화면에서 입력→저장→재접속 유지를 다시 검수한다.'} for i in ['F022', 'F023', 'F026', 'F029', 'F032']},
 ('58', 'APP-004'): {'status': '부분 구현', 'why': '결과·파일 목록의 유형·버전 구분은 시험이 단언한다. 기준의 후속 편집 진입은 화면 경로이며 현재 코드 화면 증거가 없다.', 'remaining_independent_work': '결과함에서 후속 편집으로 들어가는 화면 경로를 검수한다.'},
 ('58', 'APP-013'): {'status': '부분 구현', 'why': '선택된 기획만 제작 대기열에 들어가는 순서는 시험이 단언한다. 기준의 계획 먼저 표시는 화면 요구이며 현재 코드 화면 증거가 없다.', 'remaining_independent_work': '계획 표시→수정·승인→제작 순서를 화면에서 검수한다.'},
 ('58', 'APP-052'): {'status': '부분 구현', 'why': '인계 묶음 계약(cora-editor-handoff-v1)과 카드 초안 원자 저장은 시험이 단언한다. 유비 템플릿이 이 계약을 소비하는지는 확인하지 않았다(Codex 영역).', 'remaining_independent_work': '유비 템플릿 쪽 소비와 렌더 결과를 Codex 통합 검수에서 확인한다.', 'owner': 'Codex(파일·자료함·유비 제작편집·통합)'},
 ('119', 'E208'): {'status': '외부 입력 대기', 'why': '원래 기준(사용자 경로→실제 저장/외부 결과→실패 복구까지 테스트)을 유지한다. 유경·유비의 GitHub write 권한은 이미 확인됐으므로(Cora/CLAUDE.md S25·S32, 팀55·62) 재초대·재인증·사용자명 재요구는 남은 입력이 아니다.',
                   'external_input': '학생 본인 Mac에서의 실행·시험·수신 확인이 미검증이다. 권한 확인과 학생 실제 실행은 별개이며, 권한은 확인 완료다.',
                   'evidence_paths': 'docs/Cora_팀협업/01_개발자_작업가이드.md;docs/Cora_실행과인계/00_먼저읽기.md;docs/Cora_팀협업/55_학생사용인계_S25_첫설치·권한·후속개발_2026-10-10.md;docs/Cora_팀협업/62_학생사용완결_S32_실행·기능소개·협업인계_2026-10-10.md;CLAUDE.md',
                   'evidence_kind': '실계정'},
}
KEPT = '[Claude 재대조] 인용 시험 파일이 존재하고, HEAD 9f3d5a9 코드의 전체 시험(test-full-c.log)에서 실패 0이다(전체 실패 4건은 모두 gateway 영수증 시험). 화면·운영 검수는 아니다.'
recheck = []
FULL_LOG = 'outputs/00_Cora_팀공유/Claude_병렬개발_2026-10-12/inbox/C-oauth/test-full-c.log'
errors, rows = [], []
for ledger, (path, key, files) in LEDGERS.items():
    expected = [r[key] for r in csv.DictReader(open(os.path.join(REPO, path), encoding='utf-8-sig'))]
    got = []
    for f in files:
        for n, line in enumerate(open(os.path.join(HERE, f), encoding='utf-8'), 1):
            if not line.strip():
                continue
            try:
                r = json.loads(line)
            except json.JSONDecodeError as e:
                errors.append(f'{f}:{n} JSON {e}'); continue
            missing = [c for c in COLS if c not in r]
            if missing: errors.append(f'{f}:{n} missing {missing}')
            if str(r.get('ledger')) != ledger: errors.append(f'{f}:{n} ledger {r.get("ledger")} != {ledger}')
            if r.get('status') not in STATUSES: errors.append(f'{f}:{n} status {r.get("status")}')
            r['ledger'] = ledger
            o = OVERRIDES.get((ledger, r.get('original_id')))
            if o:
                before = r['status']
                for k, v in o.items():
                    if k != 'why': r[k] = v
                r['behavior_checked'] = r['behavior_checked'] + ' [Claude 재대조] ' + o['why']
                recheck.append({'ledger': ledger, 'original_id': r['original_id'], 'from': before, 'to': r['status'], 'why': o['why']})
            elif r.get('status') == '완료':
                # A kept '완료' needs real evidence paths: the cited test files (checked to exist) and the full-suite log.
                import re
                tests = sorted({t for t in re.findall(r'(cora-[a-z0-9-]+\.test\.ts|cora\.test\.ts)', r['behavior_checked'] + ' ' + r['code_paths']) if os.path.exists(os.path.join(REPO, 'apps/trend-hub/tests', t))})
                if not tests:
                    r['status'] = '미검증'
                    why = '[Claude 재대조] 완료 판정에 붙일 수 있는 실제 증거 경로가 없어 미검증으로 내렸다.'
                    r['behavior_checked'] += ' ' + why
                    recheck.append({'ledger': ledger, 'original_id': r['original_id'], 'from': '완료', 'to': '미검증', 'why': why})
                else:
                    ev = [p for p in (r.get('evidence_paths') or '').split(';') if p] + ['apps/trend-hub/tests/' + t for t in tests] + [FULL_LOG]
                    r['evidence_paths'] = ';'.join(dict.fromkeys(ev))
                    r['behavior_checked'] = r['behavior_checked'] + ' ' + KEPT
                    recheck.append({'ledger': ledger, 'original_id': r['original_id'], 'from': '완료', 'to': '완료', 'why': KEPT, 'evidenceAdded': len(tests)})
            got.append(r)
    ids = [r['original_id'] for r in got]
    if ids != expected:
        dup = [i for i, c in collections.Counter(ids).items() if c > 1]
        errors.append(f'ledger {ledger}: {len(ids)} rows vs {len(expected)}; missing={sorted(set(expected)-set(ids))[:10]} extra={sorted(set(ids)-set(expected))[:10]} dup={dup[:10]} order_ok={sorted(ids)==sorted(expected)}')
    rows += got
if errors:
    print('\n'.join(errors)); sys.exit(1)

with open(os.path.join(OUT, 'AUDIT.csv'), 'w', encoding='utf-8-sig', newline='') as f:
    w = csv.DictWriter(f, fieldnames=COLS, extrasaction='ignore'); w.writeheader(); w.writerows(rows)

gap_cols = ['ledger', 'original_id', 'feature', 'owner', 'status', 'gap', 'code_paths', 'proposed_next', 'note']
gaps = []
for r in rows:
    rem = (r.get('remaining_independent_work') or '').strip()
    if r['status'] in ('완료', '외부 입력 대기') or not rem:
        continue
    gaps.append({'ledger': r['ledger'], 'original_id': r['original_id'], 'feature': r['feature'], 'owner': r['owner'], 'status': r['status'],
                 'gap': '코드 경로 미발견' if '코드 경로 미발견' in rem else '기준 일부 미검수', 'code_paths': r['code_paths'], 'proposed_next': rem,
                 'note': '사전 감사 결과이며 Codex 화면·통합 영역은 병렬 수정하지 않음' if 'Codex' in r['owner'] else ''})
with open(os.path.join(OUT, 'GAP.csv'), 'w', encoding='utf-8-sig', newline='') as f:
    w = csv.DictWriter(f, fieldnames=gap_cols); w.writeheader(); w.writerows(gaps)

summary = {'kind': 'claude-d-preaudit-v1', 'createdAt': datetime.datetime.now().astimezone().isoformat(timespec='seconds'), 'sourceCommit': sorted({r['source_commit'] for r in rows}),
           'note': '사전 독립 대조. 원장 원래 체크·상태를 덮어쓰지 않으며 통합 후 최종 전수 검수나 운영 검수가 아니다.',
           'rows': len(rows), 'byLedger': {l: len([r for r in rows if r['ledger'] == l]) for l in LEDGERS},
           'byStatus': {l: dict(collections.Counter(r['status'] for r in rows if r['ledger'] == l)) for l in LEDGERS},
           'total': dict(collections.Counter(r['status'] for r in rows)),
           'codePathNotFound': len([r for r in rows if '코드 경로 미발견' in (r.get('remaining_independent_work') or '')]),
           'gapRows': len(gaps), 'gapByOwner': dict(collections.Counter(g['owner'] for g in gaps)),
           'agentStatusBeforeRecheck': {'93': {'완료': 7, '부분 구현': 59, '미검증': 24, '외부 입력 대기': 3}, '119': {'완료': 7, '부분 구현': 82, '미검증': 25, '외부 입력 대기': 5}, '58': {'완료': 23, '부분 구현': 31, '미검증': 2, '외부 입력 대기': 2}},
           'claudeRecheck': recheck,
           'method': '읽기 전용 감사 agent 5개가 원장 행마다 코드·시험·증거 경로를 대조하고(시험 실행 없음), Claude가 완료 판정 37행 전부를 원래 완료 기준과 증거 범위로 다시 대조했다. 완료 이외 행은 표본 재대조하지 않았다.'}
json.dump(summary, open(os.path.join(OUT, 'summary.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=2)
print(json.dumps(summary, ensure_ascii=False, indent=1))
