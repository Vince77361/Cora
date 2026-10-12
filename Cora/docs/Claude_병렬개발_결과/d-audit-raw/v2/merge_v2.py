"""Apply the v2 body-assertion re-audit to all 270 AUDIT.csv rows; rebuild GAP.csv and summary.json. Exit 1 on any structural problem.
Ledger 58 output is assembled from the 8 rows preserved before the session restart (out-58-preserved8.jsonl) and the 50 rows re-audited after it (out-58r.jsonl)."""
import csv, json, os, re, sys, collections, datetime

REPO = '/Users/boramlim/.local/state/cora/claude-work/cora-parallel-2026-10-12/Cora'
HERE = os.path.dirname(os.path.abspath(__file__))
_order = [json.loads(l)['original_id'] for l in open(os.path.join(HERE, 'in-58.jsonl'), encoding='utf-8') if l.strip()]
_parts = {}
for _f in ['out-58-preserved8.jsonl', 'out-58r.jsonl']:
    for _l in open(os.path.join(HERE, _f), encoding='utf-8'):
        if _l.strip():
            _r = json.loads(_l)
            if _r['original_id'] in _parts: sys.exit(f'duplicate 58 row {_r["original_id"]}')
            _parts[_r['original_id']] = _l.rstrip('\n')
with open(os.path.join(HERE, 'out-58.jsonl'), 'w', encoding='utf-8') as _f:
    _f.write(''.join(_parts[i] + '\n' for i in _order if i in _parts))
OUT = os.path.join(REPO, 'docs/Claude_병렬개발_결과')
COLS = ['ledger', 'original_id', 'feature', 'acceptance', 'scope', 'code_paths', 'behavior_checked', 'evidence_paths', 'evidence_kind', 'status', 'remaining_independent_work', 'external_input', 'owner', 'source_commit']
STATUSES = ['완료', '부분 구현', '미검증', '외부 입력 대기']
OWNERS = ['Claude(A정산/B진단·Rita/C OAuth)', 'Codex(파일·자료함·유비 제작편집·통합)', '외부']
KEEP = ['ledger', 'original_id', 'feature', 'acceptance', 'scope']
v1 = list(csv.DictReader(open(os.path.join(OUT, 'AUDIT.csv'), encoding='utf-8-sig')))
# Parent (Claude) check of every '완료' row after the agents: cited assert lines were opened and compared with the full original criterion.
RF049_SCOPE = '이 판정은 기준 커밋 b0e179a(문서 35e33a4) 범위다. 그 기준의 저장소 시험에는 6장×3초=18초 예제 단언이 없다. Codex 3cb4bf8에는 신규 6장 18초 시험과 152 문서가 있고 Codex가 관련 시험 19건·타입 오류 0을 검수했다고 알려 왔다. Claude는 3cb4bf8을 직접 읽거나 실행하지 않았다. 전체 품질·청취·최종 행 완료는 아니다.'
PARENT = {('93', 'RF069'): {'behavior_checked': 'tests/cora-publishing.test.ts:5는 승인 뒤 문구 수정과 검토 철회가 게시 준비를 needs_review로 바꿈을 단언하고, tests/cora-queue.test.ts:7은 수정·철회·취소·삭제 뒤 미시작 게시가 blocked가 됨을 단언한다. 같은 시험의 extra-0~50 라벨 51개는 게시 대상 계정 메모 문자열이다. components/cora/publications.tsx:19의 입력란 이름은 "게시 대상 계정 메모"이고 "계정 메모는 실제 SNS 계정 ID가 아닙니다"라고 안내하며, lib/cora/store.ts:247-251의 accountLabel은 앞뒤 공백을 지우고 소문자로 바꾼 메모다. 따라서 이 51개 라벨은 실제 인증 계정을 바꾼 오류의 재현이 아니다.', 'remaining_independent_work': '실제 게시 대상 인증 계정을 승인 snapshot에 연결하고, 승인 뒤 실제 게시 계정이 바뀌면 재승인을 요구하는 조건을 구현·단언한다.', 'evidence_paths': 'apps/trend-hub/tests/cora-publishing.test.ts;apps/trend-hub/tests/cora-queue.test.ts;apps/trend-hub/components/cora/publications.tsx;apps/trend-hub/lib/cora/store.ts;outputs/00_Cora_팀공유/Claude_병렬개발_2026-10-12/codex-review/rf069-account-memo-review.json', 'why': '계정 메모와 실제 인증 계정을 구분하도록 정정했다(Codex 독립 증거 codex-review/rf069-account-memo-review.json, Claude가 publications.tsx:19와 store.ts:247-251을 직접 읽어 확인).'},
          ('93', 'RF049'): {'remaining_independent_work': '기준 커밋 b0e179a 범위에서는 6장×3초=18초 순서·음악 검수 단언이 저장소에 없다. 이후 Codex 3cb4bf8의 신규 시험·문서를 통합 검수에서 이 행과 대조한다.', 'why': RF049_SCOPE},
          ('119', 'F049'): {'why': RF049_SCOPE},
          ('58', 'APP-031'): {'status': '부분 구현', 'why': '인용한 tests/cora-engagement-metrics.test.ts:10-13은 비율 평균 산식, 관측 0과 결측·도달 누락·도달 0의 구분, 공개 관찰 제한을 단언한다. 완료 기준의 추정값 구분과 네트워크 필드 저장을 단언하는 줄은 인용 범위에서 확인되지 않았다.', 'remaining_independent_work': '지표 정의에 네트워크와 관측/추정 구분을 저장하고 이를 단언하는 시험을 확인하거나 추가한다.'}}
errors, changes, revised = [], [], {}
for chunk in ['93a', '93b', '93done', '119a', '119b', '58']:
    ins = [json.loads(l) for l in open(os.path.join(HERE, f'in-{chunk}.jsonl'), encoding='utf-8') if l.strip()]
    outs = [json.loads(l) for l in open(os.path.join(HERE, f'out-{chunk}.jsonl'), encoding='utf-8') if l.strip()]
    if [r['original_id'] for r in ins] != [r.get('original_id') for r in outs]:
        errors.append(f'{chunk}: id/order mismatch ({len(ins)} in, {len(outs)} out)'); continue
    for a, b in zip(ins, outs):
        key = (a['ledger'], a['original_id'])
        for k in KEEP:
            if str(b.get(k)) != str(a[k]): errors.append(f'{key} changed preserved field {k}')
        if b.get('status') not in STATUSES: errors.append(f'{key} status {b.get("status")}')
        if b.get('owner') not in OWNERS: errors.append(f'{key} owner {b.get("owner")}')
        rem, ext = (b.get('remaining_independent_work') or '').strip(), (b.get('external_input') or '').strip()
        if b.get('status') == '외부 입력 대기' and (rem or not ext): errors.append(f'{key} external-wait needs empty independent work and an external input')
        if b.get('status') in ('부분 구현', '미검증') and not rem: errors.append(f'{key} {b.get("status")} needs remaining_independent_work')
        if b.get('status') == '완료' and (rem or ext or not (b.get('evidence_paths') or '').strip()): errors.append(f'{key} 완료 with remaining work or no evidence')
        bc = b.get('behavior_checked', '')
        if not re.search(r'tests/[^\s:;]+:\d+', bc) and not re.search(r'찾지 못|단언[^.]{0,20}없', bc):
            errors.append(f'{key} behavior_checked cites no assert line')
        # Scope wording: the row must name the searched scope ("검색 범위", "읽은 범위", or "범위(파일·키워드) 안에서").
        if re.search(r'코드 경로 미발견', rem + bc) and not re.search(r'검색 범위|읽은 범위|연 범위|범위\([^)]*\)\s*안에서|\)\s*안에서', rem + bc):
            errors.append(f'{key} "코드 경로 미발견" without 검색 범위 wording')
        row = {c: b.get(c, '') for c in COLS}; row['source_commit'] = '35e33a4'
        po = PARENT.get(key)
        if po:
            row.update({k: v for k, v in po.items() if k != 'why'}); row['behavior_checked'] += ' [Claude 상위 확인] ' + po['why']
            b = dict(b, recheck_note=(b.get('recheck_note', '') + ' / Claude 상위 확인: ' + po['why']))
        revised[key] = row
        changes.append({'ledger': key[0], 'original_id': key[1], 'from': a['status'], 'to': row['status'], 'note': b.get('recheck_note', '')})
if errors:
    print('\n'.join(errors)); sys.exit(1)

rows = [revised.get((r['ledger'], r['original_id']), r) for r in v1]
with open(os.path.join(OUT, 'AUDIT.csv'), 'w', encoding='utf-8-sig', newline='') as f:
    w = csv.DictWriter(f, fieldnames=COLS, extrasaction='ignore'); w.writeheader(); w.writerows(rows)

gap_cols = ['ledger', 'original_id', 'feature', 'owner', 'status', 'gap', 'code_paths', 'proposed_next', 'external_input', 'note']
gaps = []
for r in rows:
    rem = (r.get('remaining_independent_work') or '').strip()
    if not rem: continue
    gaps.append({'ledger': r['ledger'], 'original_id': r['original_id'], 'feature': r['feature'], 'owner': r['owner'], 'status': r['status'],
                 'gap': '실제로 연 파일·키워드 범위 안에서 코드 경로 미발견' if '코드 경로 미발견' in rem + r['behavior_checked'] else '기준 일부 미검수', 'code_paths': r['code_paths'], 'proposed_next': rem,
                 'external_input': r.get('external_input', ''), 'note': '사전 감사. Codex 화면·통합 영역은 Claude가 병렬 수정하지 않음' if r['owner'].startswith('Codex') else ''})
with open(os.path.join(OUT, 'GAP.csv'), 'w', encoding='utf-8-sig', newline='') as f:
    w = csv.DictWriter(f, fieldnames=gap_cols); w.writeheader(); w.writerows(gaps)

prev = json.load(open(os.path.join(OUT, 'summary.json'), encoding='utf-8'))
summary = {'kind': 'claude-d-preaudit-v2', 'createdAt': datetime.datetime.now().astimezone().isoformat(timespec='seconds'), 'sourceCommit': '35e33a4 (앱 코드는 b0e179a와 같음). 기준 커밋 사전 감사이며 Codex 이후 커밋(예: 3cb4bf8)의 상태를 판정하지 않는다.',
           'note': '사전 독립 대조. 원장 원래 체크·상태·완료 기준을 덮어쓰지 않으며 통합 후 최종 전수 검수·운영 검수가 아니다. "검색 범위 안 코드 경로 미발견"은 제품 전체 미구현 단정이 아니다.',
           'rows': len(rows), 'byLedger': {l: len([r for r in rows if r['ledger'] == l]) for l in ['93', '119', '58']},
           'byStatus': {l: dict(collections.Counter(r['status'] for r in rows if r['ledger'] == l)) for l in ['93', '119', '58']},
           'total': dict(collections.Counter(r['status'] for r in rows)),
           'externalOnly': len([r for r in rows if r['status'] == '외부 입력 대기']),
           'independentWorkRemaining': len(gaps),
           'codePathNotFoundInReadScope': len([g for g in gaps if g['gap'].startswith('실제로 연')]),
           'gapByOwner': dict(collections.Counter(g['owner'] for g in gaps)),
           'v2Recheck': {'rows': len(changes), 'transitions': {f'{a}→{b}': n for (a, b), n in collections.Counter((c['from'], c['to']) for c in changes).items()}, 'changes': [c for c in changes if c['from'] != c['to']]},
           'v1': {'total': prev.get('total'), 'claudeRecheck': prev.get('claudeRecheck'), 'agentStatusBeforeRecheck': prev.get('agentStatusBeforeRecheck')},
           'sideFindings': [
               {'ledgerRow': '93/RF069', 'finding': 'v2 재대조 agent는 같은 승인으로 계정 라벨만 다른 게시 준비 51건(extra-0~50)이 재승인 없이 만들어진다고 보고했다. 정정: 이 라벨은 게시 대상 계정 메모 문자열이다(publications.tsx:19 "게시 대상 계정 메모", "계정 메모는 실제 SNS 계정 ID가 아닙니다"; store.ts:247-251 정규화한 메모). 따라서 실제 인증 계정 변경 오류의 재현이 아니다. 기준 커밋에서 남은 범위는 실제 게시 대상 인증 계정과 승인 snapshot의 연결, 그리고 계정 변경 시 재승인 조건이다.', 'evidence': 'apps/trend-hub/tests/cora-publishing.test.ts:5; apps/trend-hub/components/cora/publications.tsx:19; apps/trend-hub/lib/cora/store.ts:247-251; codex-review/rf069-account-memo-review.json', 'handling': 'Codex가 기존 기준과 코드로 독립 판단한다. Claude는 D 읽기 전용 범위를 유지하고 제품 코드를 수정하지 않았다.'},
               {'ledgerRow': '58 재대조 범위 밖', 'finding': 'tests/cora-production-results.test.ts:107-109는 영상 기획이 카드 제출 경로로 결과를 저장하지 못한다고 단언하고, 영상 장면은 별도 submit-scenes 경로가 받는다. 결과함이 영상 결과를 어떻게 표시하는지는 이번 재대조에서 확인하지 않았다.', 'evidence': 'apps/trend-hub/tests/cora-production-results.test.ts:107-109', 'handling': '미확인 사항으로 기록만 했다. 원장 행의 기준·상태는 바꾸지 않았다.'}],
           'searchLimit': 'v2 재대조 agent는 Grep·Glob 없이 Read만 썼다. 코드 경로 미발견은 각 행에 적은 실제로 연 파일·키워드 범위 안의 판단이다.',
           'method': 'v1: 감사 agent 5개 대조 후 Claude가 완료 37행 재대조. v2: 비완료 233행 전부와 58 원장 58행 전부(완료 20행 포함)를 시험 본문 assert 줄과 구현 코드를 읽어 다시 판정(시험·서버 실행 없음). 93 원장 완료 7행도 같은 기준으로 다시 판정했다. 세션 재개 전 저장된 15행(93 원장 완료 7행, 58 원장 8행)은 형식 검사를 거쳐 보존했고, 나머지 255행은 manual로 재개한 세션에서 다시 대조했다.'}
json.dump(summary, open(os.path.join(OUT, 'summary.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=2)
print(json.dumps({k: summary[k] for k in ['rows', 'byStatus', 'total', 'externalOnly', 'independentWorkRemaining', 'codePathNotFoundInReadScope', 'gapByOwner']}, ensure_ascii=False, indent=1))
print(json.dumps(summary['v2Recheck']['transitions'], ensure_ascii=False))
