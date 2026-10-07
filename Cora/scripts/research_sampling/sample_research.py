"""Offline, frame-conditional sampling. No collection, API or outcome access."""
import argparse
import csv
import hashlib
import math
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path


def required(row, names):
    for name in names:
        if not row.get(name, '').strip():
            raise ValueError(f'Missing {name}')


def utc_time(value):
    stamp = datetime.fromisoformat(value.replace('Z', '+00:00'))
    if stamp.tzinfo is None:
        raise ValueError('published_at requires an explicit timezone')
    return stamp.astimezone(timezone.utc)


def score(seed, mode, group, identity):
    # Length prefixes prevent ambiguous concatenations; SHA provides stable rank.
    parts = [str(x) for x in (seed, mode, *group, *identity)]
    payload = ''.join(f'{len(x)}:{x}' for x in parts)
    return hashlib.sha256(payload.encode()).hexdigest()


def draw(rows, mode, seed, per_cell=2, fraction=0.6):
    if mode not in {'accounts', 'posts'} or not seed:
        raise ValueError('A valid mode and nonempty seed are required')
    if isinstance(per_cell, bool) or not isinstance(per_cell, int) or per_cell < 1:
        raise ValueError('per_cell must be a positive integer')
    if not math.isfinite(fraction) or not 0 < fraction <= 1:
        raise ValueError('fraction must be in (0, 1]')
    groups, seen, cleaned = defaultdict(list), set(), []
    for original in rows:
        row = dict(original)
        names = ['platform', 'account_id', 'eligible', 'scope_version']
        names += ['frame_id', 'theme', 'size_stratum'] if mode == 'accounts' else [
            'post_id', 'period', 'format', 'published_at']
        required(row, names)
        if row['eligible'] not in {'yes', 'no', 'pending'}:
            raise ValueError('eligible must be yes, no or pending')
        identity = (row['platform'], row['account_id'])
        if mode == 'posts':
            identity += (row['post_id'],)
            stamp = utc_time(row['published_at'])
            if row['period'] != stamp.strftime('%Y-%m'):
                raise ValueError('period must match the UTC publication month')
        if identity in seen:
            raise ValueError(f'Duplicate identity: {identity}')
        seen.add(identity)
        row.update(sample_role='ineligible' if row['eligible'] == 'no' else 'pending',
                   random_rank='', cell_n='', draw_n='',
                   planned_probability='', within_cell_design_weight='',
                   sample_seed=seed, full_index_order='')
        cleaned.append(row)
        if row['eligible'] == 'yes':
            group = (row['platform'], row['theme'], row['size_stratum']) if mode == 'accounts' else (
                row['platform'], row['account_id'], row['period'], row['format'])
            groups[group].append((identity, row))
    scope_versions = {r['scope_version'] for r in cleaned}
    if len(scope_versions) > 1:
        raise ValueError('Freeze one scope_version per input file')
    if mode == 'accounts' and len({r['frame_id'] for r in cleaned}) > 1:
        raise ValueError('Freeze one frame_id per input file')
    for group, members in sorted(groups.items()):
        ordered = sorted(members, key=lambda item: (score(seed, mode, group, item[0]), item[0]))
        count = len(ordered)
        n = min(per_cell, count) if mode == 'accounts' else math.ceil(fraction * count)
        probability = n / count
        for rank, (_, row) in enumerate(ordered, 1):
            selected = rank <= n
            row.update(random_rank=rank, cell_n=count, draw_n=n,
                       sample_role=('primary' if selected else 'reserve') if mode == 'accounts'
                       else ('deep' if selected else 'index_only'),
                       # Probability pertains to primary/deep draw in this frozen frame,
                       # never the platform population or nonresponse replacements.
                       planned_probability=probability,
                       within_cell_design_weight=1 / probability if selected else '')
    if mode == 'posts':
        timelines = defaultdict(list)
        for row in cleaned:
            timelines[(row['platform'], row['account_id'])].append(row)
        for members in timelines.values():
            ordered = sorted(members, key=lambda r: (utc_time(r['published_at']), r['post_id']))
            for order, row in enumerate(ordered, 1):
                row['full_index_order'] = order
        cleaned.sort(key=lambda r: (r['platform'], r['account_id'], int(r['full_index_order'])))
    else:
        cleaned.sort(key=lambda r: (r['platform'], r['theme'], r['size_stratum'],
                                   int(r['random_rank']) if r['random_rank'] != '' else math.inf,
                                   r['account_id']))
    return cleaned


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('mode', choices=['accounts', 'posts'])
    parser.add_argument('--input', required=True, type=Path)
    parser.add_argument('--output', required=True, type=Path)
    parser.add_argument('--seed', required=True)
    parser.add_argument('--per-cell', default=2, type=int)
    parser.add_argument('--fraction', default=0.6, type=float)
    args = parser.parse_args()
    with args.input.open(encoding='utf-8-sig', newline='') as source:
        reader = csv.DictReader(source)
        columns = reader.fieldnames or []
        if len(set(columns)) != len(columns):
            raise ValueError('Duplicate CSV header')
        rows = list(reader)
    if not rows:
        raise ValueError('Input is empty: templates are not collected data')
    derived = ['sample_role', 'random_rank', 'cell_n', 'draw_n', 'planned_probability',
               'within_cell_design_weight', 'sample_seed', 'full_index_order']
    if set(derived) & set(columns):
        raise ValueError('Use the original index/frame, not an earlier draw output')
    result = draw(rows, args.mode, args.seed, args.per_cell, args.fraction)
    # Exclusive creation intentionally prevents accidental overwrite or in-place sampling.
    with args.output.open('x', encoding='utf-8-sig', newline='') as destination:
        writer = csv.DictWriter(destination, fieldnames=columns + derived)
        writer.writeheader()
        writer.writerows(result)
    selected = sum(r['sample_role'] in {'primary', 'deep'} for r in result)
    print(f'{len(result)} rows preserved, {selected} selected; frame-conditional design only')


if __name__ == '__main__':
    main()
