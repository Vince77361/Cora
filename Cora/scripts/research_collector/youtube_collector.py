"""Official YouTube metadata collector. Default CLI is a plan; execute explicitly.

No media downloads, browser login, retries or persistent API cache. A completed
uploads pagination is only the API-visible inventory at this observation time.
"""
import argparse
import csv
import json
import os
import re
from datetime import datetime, timezone
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import urlopen
from account_list import load_rows, profile, write_csv
import sys
sys.path.insert(0, str(Path(__file__).resolve().parent.parent / 'research_sampling'))
from sample_research import draw, utc_time

CHANNEL_ID = re.compile(r'UC[A-Za-z0-9_-]{22}')


class CollectionError(Exception):
    pass


class YouTubeClient:
    def __init__(self, key, max_requests=200, opener=urlopen):
        if not key or max_requests < 1:
            raise ValueError('A key and positive request cap are required')
        self.key, self.max_requests, self.opener = key, max_requests, opener
        self.requests = 0

    def get(self, endpoint, **params):
        if endpoint not in {'channels', 'playlistItems', 'videos'}:
            raise ValueError('Unsupported official endpoint')
        if self.requests >= self.max_requests:
            raise CollectionError('request_budget_exhausted')
        self.requests += 1
        url = 'https://www.googleapis.com/youtube/v3/' + endpoint + '?' + urlencode(dict(params, key=self.key))
        try:
            with self.opener(url, timeout=30) as response:
                payload = json.load(response)
        except HTTPError as error:
            # Do not serialize exceptions, response bodies or URLs containing the key.
            raise CollectionError(f'http_{error.code}') from None
        except (URLError, OSError):
            raise CollectionError('network_error') from None
        except (ValueError, TypeError):
            raise CollectionError('invalid_json') from None
        if not isinstance(payload, dict) or 'error' in payload:
            raise CollectionError('api_error')
        return payload


def observed_now():
    return datetime.now(timezone.utc).isoformat().replace('+00:00', 'Z')


def resolve(rows, client, frame_id, scope_version, observed_at):
    accounts, issues, seen = [], [], set()
    for row in rows:
        if row.get('candidate_status') != '후보':
            continue
        if row.get('platform') != 'youtube':
            issues.append({'account_url': row.get('account_url'), 'status': 'adapter_access_pending', 'platform': row.get('platform')})
            continue
        try:
            canonical, lookup, value = profile('youtube', row['account_url'])
            payload = client.get('channels', part='snippet,contentDetails,statistics', **{lookup: value})
            items = payload.get('items', [])
            if len(items) != 1:
                raise CollectionError('channel_not_uniquely_resolved')
            item = items[0]
            account_id = item.get('id', '')
            if not CHANNEL_ID.fullmatch(account_id):
                raise CollectionError('invalid_channel_id')
            if account_id in seen:
                issues.append({'account_url': canonical, 'status': 'resolved_duplicate', 'account_id': account_id})
                continue
            seen.add(account_id)
            stats = item.get('statistics', {})
            hidden = stats.get('hiddenSubscriberCount', False)
            uploads = item.get('contentDetails', {}).get('relatedPlaylists', {}).get('uploads', '')
            accounts.append(dict(row, frame_id=frame_id, scope_version=scope_version,
                platform='youtube', account_id=account_id, canonical_url='https://www.youtube.com/channel/'+account_id,
                uploads_playlist_id=uploads, api_display_name=item.get('snippet', {}).get('title', ''),
                account_created_at=item.get('snippet', {}).get('publishedAt', ''),
                observed_at=observed_at, subscriber_count='' if hidden else stats.get('subscriberCount', ''),
                subscriber_precision='hidden' if hidden else 'public_rounded',
                size_stratum='pending', eligible='pending',
                collection_access='uploads_available' if uploads else 'uploads_missing'))
        except CollectionError as error:
            issues.append({'account_url': row.get('account_url'), 'status': 'resolution_failed', 'reason': str(error)})
        except (ValueError, KeyError):
            issues.append({'account_url': row.get('account_url'), 'status': 'resolution_failed', 'reason': 'invalid_profile_or_response'})
    return accounts, issues


def collect_account(account, client, start, end, observed_at):
    """Read the whole visible uploads inventory before applying the date window."""
    coverage = {'platform': 'youtube', 'account_id': account['account_id'],
                'observed_at': observed_at, 'pages': 0, 'pagination_complete': False,
                'inventory_ids': 0, 'in_window_posts': 0, 'unavailable_ids': [], 'errors': []}
    posts, metrics, ids, seen, tokens = [], [], [], set(), set()
    playlist = account.get('uploads_playlist_id')
    if not playlist:
        coverage['errors'].append('uploads_missing')
        return posts, metrics, coverage
    token = ''
    try:
        while True:
            params = dict(part='contentDetails', playlistId=playlist, maxResults=50)
            if token:
                params['pageToken'] = token
            page = client.get('playlistItems', **params)
            coverage['pages'] += 1
            for item in page.get('items', []):
                video_id = item.get('contentDetails', {}).get('videoId')
                if video_id and video_id not in seen:
                    seen.add(video_id)
                    ids.append(video_id)
            next_token = page.get('nextPageToken')
            if not next_token:
                coverage['pagination_complete'] = True
                break
            if next_token in tokens:
                raise CollectionError('pagination_cursor_loop')
            tokens.add(next_token)
            token = next_token
    except CollectionError as error:
        coverage['errors'].append(str(error))
    coverage['inventory_ids'] = len(ids)
    for offset in range(0, len(ids), 50):
        batch = ids[offset:offset+50]
        try:
            payload = client.get('videos', part='snippet,contentDetails,statistics', id=','.join(batch), maxResults=50)
        except CollectionError as error:
            coverage['errors'].append(str(error))
            break
        returned = set()
        for video in payload.get('items', []):
            video_id = video.get('id')
            if video_id not in batch or video_id in returned:
                continue
            returned.add(video_id)
            snippet = video.get('snippet', {})
            if snippet.get('channelId') != account['account_id']:
                coverage['errors'].append('video_channel_mismatch:'+video_id)
                continue
            try:
                published = utc_time(snippet.get('publishedAt', ''))
            except ValueError:
                coverage['errors'].append('publication_time_missing:'+video_id)
                continue
            if not start <= published < end:
                continue
            thumbnails = snippet.get('thumbnails', {})
            image = next((thumbnails[k].get('url', '') for k in ['maxres','standard','high','medium','default'] if k in thumbnails), '')
            posts.append({'scope_version': account['scope_version'], 'platform': 'youtube',
                'account_id': account['account_id'], 'post_id': video_id, 'eligible': 'yes',
                'period': published.strftime('%Y-%m'), 'format': 'video_unspecified',
                'published_at': published.isoformat(), 'post_url': 'https://www.youtube.com/watch?v='+video_id,
                'title': snippet.get('title', ''), 'description': snippet.get('description', ''),
                'thumbnail_url': image, 'duration_iso': video.get('contentDetails', {}).get('duration', ''),
                'observed_at': observed_at})
            stats = video.get('statistics', {})
            metrics.append({'platform': 'youtube', 'account_id': account['account_id'],
                'post_id': video_id, 'observed_at': observed_at, 'source': 'youtube_data_api',
                'views': stats.get('viewCount', ''), 'likes': stats.get('likeCount', ''),
                'comments': stats.get('commentCount', ''), 'saves': '', 'shares': '', 'reach': '',
                'measurement_window': 'cumulative_at_observation'})
        coverage['unavailable_ids'].extend(x for x in batch if x not in returned)
    coverage['in_window_posts'] = len(posts)
    coverage['metadata_complete'] = not coverage['errors'] and not coverage['unavailable_ids']
    coverage['api_visible_inventory_complete'] = coverage['pagination_complete'] and coverage['metadata_complete']
    return posts, metrics, coverage


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('mode', choices=['resolve', 'collect'])
    parser.add_argument('--input', required=True, type=Path)
    parser.add_argument('--output', type=Path)
    parser.add_argument('--frame-id')
    parser.add_argument('--scope-version')
    parser.add_argument('--start', help='Inclusive ISO timestamp with timezone')
    parser.add_argument('--end', help='Exclusive ISO timestamp with timezone')
    parser.add_argument('--seed')
    parser.add_argument('--fraction', type=float, default=0.6)
    parser.add_argument('--max-requests', type=int, default=200)
    parser.add_argument('--execute', action='store_true')
    args = parser.parse_args()
    rows = load_rows(args.input)
    if not rows:
        parser.error('Input is empty; a blank template is not collected data')
    if args.max_requests < 1 or not 0 < args.fraction <= 1:
        parser.error('Invalid request cap or fraction')
    if args.mode == 'resolve' and (not args.frame_id or not args.scope_version):
        parser.error('Resolve requires frame-id and scope-version')
    if args.mode == 'collect':
        if not args.start or not args.end or not args.seed:
            parser.error('Collect requires explicit start, end and seed')
        start, end = utc_time(args.start), utc_time(args.end)
        if start >= end:
            parser.error('Start must precede end')
        if len({r.get('scope_version') for r in rows}) != 1 or not rows[0].get('scope_version'):
            parser.error('Use one frozen scope version')
        selected = [r for r in rows if r.get('platform') == 'youtube' and r.get('sample_role') == 'primary' and r.get('eligible') == 'yes']
        if not selected:
            parser.error('Collect requires primary YouTube accounts from the account draw')
        if len({r['account_id'] for r in selected}) != len(selected) or any(not CHANNEL_ID.fullmatch(r.get('account_id','')) for r in selected):
            parser.error('Selected channel IDs must be canonical and unique')
    else:
        selected = [r for r in rows if r.get('platform') == 'youtube' and r.get('candidate_status') == '후보']
    if not args.execute:
        print(json.dumps({'mode': args.mode, 'selected_youtube_accounts': len(selected),
            'external_requests': 0, 'max_requests': args.max_requests,
            'deep_fraction': args.fraction, 'note': 'Plan only; access/use review and --execute are required'}))
        return
    key = os.environ.get('YOUTUBE_API_KEY')
    if not key or not args.output:
        parser.error('Execute requires YOUTUBE_API_KEY in environment and a new output directory')
    args.output.mkdir(parents=True, exist_ok=False)
    client = YouTubeClient(key, args.max_requests)
    observed_at = observed_now()
    if args.mode == 'resolve':
        accounts, issues = resolve(rows, client, args.frame_id, args.scope_version, observed_at)
        write_csv(args.output/'accounts_frame_pending.csv', accounts,
                  list(dict.fromkeys(list(rows[0]) + ['frame_id','scope_version','account_id','canonical_url','uploads_playlist_id','api_display_name','account_created_at','observed_at','subscriber_count','subscriber_precision','size_stratum','eligible','collection_access'])))
        report = {'issues': issues, 'resolved_accounts': len(accounts), 'sampling_requires_review': True}
    else:
        posts, metrics, coverage = [], [], []
        for account in selected:
            p, m, c = collect_account(account, client, start, end, observed_at)
            posts.extend(p); metrics.extend(m); coverage.append(c)
        post_fields = ['scope_version','platform','account_id','post_id','eligible','period','format','published_at','post_url','title','description','thumbnail_url','duration_iso','observed_at']
        write_csv(args.output/'posts_index.csv', posts, post_fields)
        write_csv(args.output/'metric_snapshots.csv', metrics, ['platform','account_id','post_id','observed_at','source','views','likes','comments','saves','shares','reach','measurement_window'])
        sampled = draw(posts, 'posts', args.seed, fraction=args.fraction) if posts else []
        write_csv(args.output/'posts_draw.csv', sampled, post_fields + ['sample_role','random_rank','cell_n','draw_n','planned_probability','within_cell_design_weight','sample_seed','full_index_order'])
        report = {'coverage': coverage, 'posts': len(posts), 'deep_selected': sum(r['sample_role']=='deep' for r in sampled),
            'start_inclusive': args.start, 'end_exclusive': args.end, 'fraction': args.fraction, 'seed': args.seed}
    report.update(observed_at=observed_at, requests=client.requests, retry_count=0,
                  media_downloads=0, commercial_training_authorized=False)
    (args.output/'collection_manifest.json').write_text(json.dumps(report, ensure_ascii=False, indent=2)+'\n')
    print(json.dumps({'output': str(args.output), 'requests': client.requests}))


if __name__ == '__main__':
    main()
