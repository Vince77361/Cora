#!/usr/bin/env python3
# coding: utf-8
"""Capture public guide indexes and bodies, never authenticated app data.

One worker per origin; robots respected; 1.5-second spacing; no retries;
403/429 suspend that origin for the UTC date. Vendor bodies stay outside Git.
HTTP success and heuristic body extraction do not prove product functionality.
"""
import argparse
import concurrent.futures
import csv
import hashlib
import json
import re
import time
from collections import deque
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urljoin, urlparse
from urllib.robotparser import RobotFileParser

import requests
from bs4 import BeautifulSoup

SITES = {
    'OpusClip': 'https://help.opus.pro/llms.txt',
    'VCAT': 'https://guide.vcat.ai/ko/llms.txt',
    'Blotato': 'https://help.blotato.com/llms.txt',
    'Metricool': 'https://help.metricool.com/',
    'Socialinsider': 'https://howto.socialinsider.io/en/',
}
UA = 'CoraPublicGuideResearch/1.0'


def sha(data):
    return hashlib.sha256(data).hexdigest()


def stamp():
    return datetime.now(timezone.utc).isoformat(timespec='seconds')


def content(body, url):
    if not body.lstrip().startswith('<'):
        return body.strip(), [], 'markdown'
    soup = BeautifulSoup(body, 'html.parser')
    scope = soup.find('article') or soup.find('main') or soup
    links = [(a.get_text(' ', strip=True), urljoin(url, a['href']))
             for a in scope.select('a[href]')]
    for el in scope.select('script,style,nav,footer,header'):
        el.decompose()
    return scope.get_text('\n', strip=True), links, 'html'


class OriginCapture:
    def __init__(self, site, seed, output, cache):
        self.site, self.seed, self.output, self.cache = site, seed, output, cache
        self.origin = urlparse(seed).netloc
        self.directory = output / site
        self.directory.mkdir(parents=True, exist_ok=True)
        self.log = self.directory / 'index.json'
        self.rows = json.loads(self.log.read_text()) if self.log.exists() else []
        self.prior = {row['url']: row for row in self.rows}
        self.last = 0
        self.blocked = None
        self.robots = RobotFileParser()
        self.robots_ready = False
        self.block_file = self.directory / 'host_stop.json'
        if self.block_file.exists():
            state = json.loads(self.block_file.read_text())
            if state['utc_date'] == stamp()[:10]:
                self.blocked = state['reason']

    def persist(self):
        self.log.write_text(json.dumps(self.rows, ensure_ascii=False, indent=2))

    def stop(self, reason):
        self.blocked = reason
        self.block_file.write_text(json.dumps({'utc_date': stamp()[:10], 'reason': reason}))

    def request(self, url):
        pause = 1.5 - (time.monotonic() - self.last)
        if pause > 0:
            time.sleep(pause)
        self.last = time.monotonic()
        # Never follow redirects across hosts without that host's robots/spacing.
        return requests.get(url, headers={'User-Agent': UA}, timeout=15, allow_redirects=False)

    def prepare_robots(self):
        if self.blocked:
            return
        u = f'https://{self.origin}/robots.txt'
        try:
            response = self.request(u)
            for _ in range(3):
                target = urljoin(u, response.headers.get('Location', ''))
                if not response.is_redirect or urlparse(target).netloc != self.origin:
                    break
                u = target
                response = self.request(u)
            (self.directory / 'robots.txt').write_bytes(response.content)
            (self.directory / 'robots_meta.json').write_text(json.dumps({
                'url': u, 'http': response.status_code, 'captured_utc': stamp(),
                'sha256': sha(response.content)}))
            if response.status_code in (403, 429):
                self.stop(f'robots HTTP {response.status_code}')
            elif response.status_code == 200:
                self.robots.parse(response.text.splitlines())
                self.robots_ready = True
            elif response.status_code in (404, 410):
                self.robots.parse([])
                self.robots_ready = True
            else:
                self.stop(f'robots not resolved: HTTP {response.status_code}')
        except requests.RequestException as exc:
            self.stop(f'robots unavailable: {type(exc).__name__}')

    def fetch(self, url, title='', kind='article', discovered_from=''):
        if url in self.prior:
            row = self.prior[url]
            if row.get('raw_file') and (self.directory / row['raw_file']).exists():
                return (self.directory / row['raw_file']).read_text(errors='replace'), row
            return '', row  # No automatic retry of failures.
        row = {'site': self.site, 'url': url, 'title': title, 'kind': kind,
               'discovered_from': discovered_from, 'captured_utc': stamp(),
               'http': '', 'status': '', 'raw_file': '', 'text_file': '',
               'sha256': '', 'text_sha256': '', 'text_chars': 0}
        cached = self.cache.get(url)
        if cached and cached.exists():
            data = cached.read_bytes()
            row.update(http=200, status='cached_public_source')
        elif self.blocked or not self.robots_ready:
            row['status'] = f'host_stopped: {self.blocked}'
            data = None
        elif urlparse(url).netloc != self.origin:
            row['status'], data = 'other_origin_not_requested', None
        elif not self.robots.can_fetch(UA, url):
            row['status'], data = 'robots_disallowed', None
        else:
            try:
                response = self.request(url)
                row['http'] = response.status_code
                if response.status_code in (403, 429):
                    self.stop(f'article HTTP {response.status_code}')
                if response.status_code == 200:
                    data, row['status'] = response.content, 'public_response_captured'
                else:
                    data, row['status'] = None, f'http_{response.status_code}'
                    if response.is_redirect:
                        row['redirect'] = urljoin(url, response.headers.get('Location', ''))
            except requests.RequestException as exc:
                data, row['status'] = None, f'network_error: {type(exc).__name__}'
        body = ''
        if data is not None:
            key = sha(url.encode())[:16]
            raw = self.directory / f'{key}.raw'
            txt = self.directory / f'{key}.txt'
            raw.write_bytes(data)
            body = data.decode('utf-8', errors='replace')
            extracted, _, fmt = content(body, url)
            txt.write_text(extracted)
            row.update(raw_file=raw.name, text_file=txt.name, sha256=sha(data),
                       text_sha256=sha(txt.read_bytes()), text_chars=len(extracted), format=fmt)
            # This flags plausible body presence, not a manual content review.
            row['body_candidate'] = len(extracted) >= 180 and not any(
                word in extracted[:400].lower() for word in ['access denied', 'just a moment', 'unauthorized'])
        self.rows.append(row)
        self.prior[url] = row
        self.persist()
        return body, row

    def run(self):
        self.prepare_robots()
        body, _ = self.fetch(self.seed, kind='index')
        queue = deque()
        if self.seed.endswith('llms.txt'):
            for title, url in re.findall(r'\[([^\]]+)\]\((https://[^)]+)\)', body):
                if url.endswith('.md') and urlparse(url).netloc == self.origin:
                    queue.append((url, title, 'article', self.seed, 0))
        else:
            queue.append((self.seed, '', 'collection', self.seed, 0))
        seen = set()
        while queue:
            url, title, kind, parent, depth = queue.popleft()
            if url in seen:
                continue
            seen.add(url)
            body, row = self.fetch(url, title, kind, parent)
            if not body:
                if row.get('redirect') and urlparse(row['redirect']).netloc == self.origin:
                    queue.append((row['redirect'], title, kind, url, depth))
                continue
            if self.seed.endswith('llms.txt') or kind == 'article' or (self.site == 'Metricool' and BeautifulSoup(body, 'html.parser').find('article')):
                continue
            _, links, _ = content(body, url)
            for label, target in links:
                target = target.split('#')[0]
                p = urlparse(target)
                if p.netloc != self.origin or p.query:
                    continue
                if self.site == 'Socialinsider':
                    allowed = p.path.startswith('/en/collections/') or p.path.startswith('/en/articles/')
                    nextkind = 'article' if '/articles/' in p.path else 'collection'
                else:
                    allowed = bool(re.match(r'^/[a-z0-9][a-z0-9-]+$', p.path))
                    nextkind = 'collection'  # New Metricool help uses flat article/category routes.
                if allowed and (nextkind == 'article' or depth < 3):
                    queue.append((target, label, nextkind, url, depth + 1))
        print(json.dumps({'site': self.site, 'records': len(self.rows),
                          'captured': sum(bool(r['raw_file']) for r in self.rows),
                          'stopped': self.blocked}, ensure_ascii=False), flush=True)
        return self.rows


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--prior-csv', type=Path, required=True)
    parser.add_argument('--prior-root', type=Path, required=True)
    args = parser.parse_args()
    args.output = args.output.resolve()
    args.prior_root = args.prior_root.resolve()
    repo = Path(__file__).resolve().parents[3]
    if repo == args.output or repo in args.output.parents:
        parser.error('Vendor bodies must be stored outside the Git checkout.')
    canonical_output = repo.parent.parent / 'outputs'
    if canonical_output != args.output and canonical_output not in args.output.parents:
        parser.error('Use the existing canonical Cora/outputs directory.')
    cache = {}
    with args.prior_csv.open(encoding='utf-8-sig') as f:
        for row in csv.DictReader(f):
            p = args.prior_root / row['Drive 파일']
            if row['확보 상태'] == '원문 확보' and p.exists():
                cache[row['URL']] = p
    captures = [OriginCapture(site, seed, args.output, cache) for site, seed in SITES.items()]
    with concurrent.futures.ThreadPoolExecutor(max_workers=len(captures)) as pool:
        result = list(pool.map(lambda c: c.run(), captures))
    (args.output / 'all_records.json').write_text(json.dumps(
        [row for group in result for row in group], ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
