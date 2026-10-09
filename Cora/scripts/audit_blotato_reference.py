#!/usr/bin/env python3
"""Read a downloaded reference JSON; never import, activate or execute its nodes."""
import argparse
import csv
import hashlib
import json
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo


def write_csv(path, rows, fields):
    with path.open('w', encoding='utf-8-sig', newline='') as f:
        writer = csv.DictWriter(f, fieldnames=fields)
        writer.writeheader()
        writer.writerows(rows)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--source', type=Path, required=True)
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--overwrite-own-report', action='store_true')
    args = parser.parse_args()
    prefixes = ('16_Blotato_n8n_노드목록.csv', '17_Blotato_n8n_연결목록.csv',
                '18_Blotato_n8n_정적검수.json')
    if not args.overwrite_own_report and any((args.output / x).exists() for x in prefixes):
        parser.error('Report exists; explicit --overwrite-own-report is required.')
    raw = args.source.read_bytes()
    data = json.loads(raw)
    nodes = data['nodes']
    by_name = {n['name']: n for n in nodes}
    assert len(by_name) == len(nodes), 'Duplicate node names'
    edges = []
    for source, kinds in data.get('connections', {}).items():
        assert source in by_name
        for kind, outputs in kinds.items():
            for branch, targets in enumerate(outputs):
                for target in targets:
                    assert target['node'] in by_name
                    edges.append({'출발 노드': source, '연결 종류': kind,
                                  '출력 분기': branch, '도착 노드': target['node'],
                                  '도착 입력': target['index']})
    records = []
    for n in nodes:
        records.append({'노드명': n['name'], '종류': n['type'],
                        '유형 버전': n.get('typeVersion', ''),
                        '역할': '주석' if n['type'].endswith('stickyNote') else '실행 정의',
                        '매개변수 필드': ', '.join(n.get('parameters', {})),
                        '인증 참조 존재': bool(n.get('credentials')),
                        '오류 방식': n.get('onError', '미지정'),
                        '재시도 활성': n.get('retryOnFail', '미지정'),
                        '최대 시도 설정': n.get('maxTries', '미지정'),
                        '재시도 대기 설정': n.get('waitBetweenTries', '미지정'),
                        '주 연결 도착': '; '.join(e['도착 노드'] for e in edges
                                                   if e['출발 노드'] == n['name'] and e['연결 종류'] == 'main')})
    guard = by_name['If quotes ready']['parameters']['conditions']['conditions'][0]['leftValue']
    assert "'id' in o" in guard, 'Reference guard changed; re-review before probes.'
    probes = []
    for label, text in [('없음', '{}'), ('빈 문자열', '{"id":""}'),
                        ('null', '{"id":null}'), ('공백', '{"id":" "}'),
                        ('음수', '{"id":-1}'), ('불리언', '{"id":true}'),
                        ('작업 문자열', '{"id":"sample-job"}'),
                        ('양의 숫자', '{"id":1234}'), ('잘못된 JSON', 'not-json')]:
        try:
            obj = json.loads(text)
        except json.JSONDecodeError:
            obj = None
        original = isinstance(obj, dict) and 'id' in obj
        value = obj.get('id') if isinstance(obj, dict) else None
        proposed = (isinstance(value, str) and bool(value.strip())) or (
            type(value) is int and value > 0)
        probes.append({'입력': label, '원본 조건과 동등한 결과': original,
                       'Cora 제안 조건': proposed})
    system = by_name['AI Agent Carousel Maker']['parameters']['options']['systemMessage']
    example = system[system.rfind('{'):system.rfind('}') + 1]
    try:
        json.loads(example)
        example_valid = True
    except json.JSONDecodeError:
        example_valid = False
    exec_nodes = [n for n in nodes if not n['type'].endswith('stickyNote')]
    post_nodes = [e['도착 노드'] for e in edges if e['출발 노드'] == 'If carousel ready'
                  and e['출력 분기'] == 0 and e['연결 종류'] == 'main']
    report = {
        'recorded_kst': datetime.now(ZoneInfo('Asia/Seoul')).isoformat(timespec='seconds'),
        'source_sha256': hashlib.sha256(raw).hexdigest(), 'source_bytes': len(raw),
        'raw_nodes': len(nodes), 'execution_definitions': len(exec_nodes),
        'sticky_notes': len(nodes) - len(exec_nodes), 'edges': len(edges),
        'reference_active': data.get('active'),
        'credential_reference_count': sum(bool(n.get('credentials')) for n in nodes),
        'reference_model': by_name['ChatGPT']['parameters']['model']['value'],
        'workflow_settings': data.get('settings', {}),
        'poll_wait_parameters': by_name['Wait']['parameters'],
        'post_node_names': post_nodes,
        'post_retry_settings': {name: {k: by_name[name][k] for k in
                                     ('onError', 'retryOnFail', 'maxTries', 'waitBetweenTries')
                                     if k in by_name[name]} for name in post_nodes},
        'all_post_outputs_are_terminal_or_error_merge': all(
            e['도착 노드'] == 'Error Report' for e in edges if e['출발 노드'] in post_nodes),
        'prompt_example_is_valid_json': example_valid,
        'id_guard_structural_probes': probes,
        'scope': 'JSON/graph inspection and own equivalent-condition probes; not an n8n runtime test',
        'source_code_executed': False, 'workflow_imported_or_activated': False,
        'external_api_calls': 0, 'public_posts': 0,
    }
    args.output.mkdir(parents=True, exist_ok=True)
    write_csv(args.output / prefixes[0], records, list(records[0]))
    write_csv(args.output / prefixes[1], edges, list(edges[0]))
    (args.output / prefixes[2]).write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n')
    print(json.dumps({'nodes': len(nodes), 'execution_definitions': len(exec_nodes),
                      'probes': len(probes), 'graph_references_valid': True,
                      'source_executed': False, 'external_calls': 0}, ensure_ascii=False))


if __name__ == '__main__':
    main()
