import json
import sys
import tempfile
import unittest
from pathlib import Path
from datetime import datetime, timezone
from urllib.error import HTTPError
sys.path.insert(0, str(Path(__file__).resolve().parent))
from account_list import profile, validate, xlsx_rows, validate_search_links
from youtube_collector import YouTubeClient, CollectionError, resolve, collect_account, CHANNEL_ID

CID = 'UC' + 'a'*22
OTHER = 'UC' + 'b'*22
START = datetime(2026, 1, 1, tzinfo=timezone.utc)
END = datetime(2026, 2, 1, tzinfo=timezone.utc)


class Fake:
    def __init__(self, responses):
        self.responses = iter(responses)
        self.calls = []
    def get(self, endpoint, **params):
        self.calls.append((endpoint, params))
        result = next(self.responses)
        if isinstance(result, Exception):
            raise result
        return result


def candidate(**changes):
    row = dict(collector='학생A', search_ids='S01', platform='youtube', theme='T01', subtheme='AI 사용법',
        account_url='https://youtube.com/@example', display_name='합성', language='한국어',
        account_type='개인', reported_format='영상', classification_reason='합성 분류',
        candidate_status='후보', evidence_url='https://youtube.com/watch?v=synthetic')
    row.update(changes)
    return row


def account():
    return dict(account_id=CID, uploads_playlist_id='UUsynthetic', scope_version='test-v1')


def video(video_id='one', published='2026-01-15T00:00:00Z', channel=CID, **stats):
    return dict(id=video_id, snippet=dict(channelId=channel, publishedAt=published,
        title='합성 영상', description='시험', thumbnails={}), contentDetails={'duration':'PT30S'}, statistics=stats)


class Lists(unittest.TestCase):
    def test_three_platform_profiles(self):
        self.assertEqual(profile('instagram','https://www.instagram.com/Example/?igsh=abc')[0], 'https://www.instagram.com/example/')
        self.assertEqual(profile('tiktok','https://www.tiktok.com/@Example')[2], 'example')
        self.assertEqual(profile('youtube','https://youtube.com/@한글')[1], 'forHandle')
    def test_wrong_post_host_and_credentials(self):
        for platform, url in [('youtube','https://youtu.be/abc'), ('instagram','https://instagram.com/p/xyz'),
                              ('youtube','https://youtube.com.evil.com/@a'), ('tiktok','https://u:p@tiktok.com/@a')]:
            with self.assertRaises(ValueError): profile(platform, url)
    def test_duplicate_and_status_evidence(self):
        rows, issues = validate([candidate(), candidate(account_url='https://www.youtube.com/@example?x=1'), candidate(account_url='https://youtube.com/@other',evidence_url='')])
        self.assertEqual(len(rows), 1)
        self.assertEqual([r['type'] for r in issues], ['duplicate_profile','candidate_requires_evidence'])
    def test_hold_requires_reason(self):
        rows, issues = validate([candidate(candidate_status='보류', exclusion_reason='접근문제')])
        self.assertEqual(len(rows), 1)
        self.assertFalse(issues)
        self.assertTrue(validate([candidate(candidate_status='제외')])[1])
    def test_search_references_detect_unknown_and_mismatch(self):
        rows,_=validate([candidate(search_ids='S01;S02')])
        log=dict(zip(['검색ID','담당자','플랫폼','테마','검색어','검색화면필터정렬','확인시각','로그인여부','확인범위','결과개수'],
                     ['S01','A','instagram','T01','AI','계정','2026-10-08T10:00:00+09:00','no','1-20','20']))
        issues=validate_search_links(rows,[log])
        self.assertEqual({x['type'] for x in issues},{'unknown_search_id','search_scope_mismatch'})
    def test_delivered_workbook_is_blank(self):
        path = Path(__file__).resolve().parents[2]/'docs/Cora_계정리스트_학생가이드_2026-10-08/01_계정후보_작성양식.xlsx'
        rows = xlsx_rows(path)
        self.assertEqual(validate(rows), ([], []))
        self.assertEqual(set(rows[0]), {'담당자','검색ID','플랫폼','주테마','하위주제','계정URL','계정명','사용언어','계정유형','주요형식','분류근거','근거게시물URL','후보판정','보류제외이유','팔로워표시','비고'})


class Collector(unittest.TestCase):
    def test_resolve_aliases_and_preserve_other_platform_pending(self):
        response = {'items':[dict(id=CID, snippet={'title':'합성'}, statistics={'hiddenSubscriberCount':True,'subscriberCount':'500'}, contentDetails={'relatedPlaylists':{'uploads':'UUtest'}})]}
        fake = Fake([response, response])
        rows, issues = resolve([candidate(),candidate(account_url='https://youtube.com/channel/'+CID),candidate(platform='tiktok', account_url='https://tiktok.com/@test')], fake, 'frame1','scope1','now')
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]['subscriber_count'], '')
        self.assertEqual(rows[0]['eligible'], 'pending')
        self.assertEqual({i['status'] for i in issues}, {'resolved_duplicate','adapter_access_pending'})
        self.assertIn('forHandle', fake.calls[0][1])
    def test_inventory_then_date_filter_and_zero_vs_missing(self):
        fake = Fake([{'items':[{'contentDetails':{'videoId':'one'}}],'nextPageToken':'p2'},
                     {'items':[{'contentDetails':{'videoId':'two'}},{'contentDetails':{'videoId':'one'}}]},
                     {'items':[video('one', viewCount='0'), video('two','2026-02-01T00:00:00Z')]}])
        posts, metrics, coverage = collect_account(account(),fake,START,END,'observed')
        self.assertEqual(len(posts),1)
        self.assertEqual(metrics[0]['views'],'0')
        self.assertEqual(metrics[0]['likes'],'')
        self.assertEqual(posts[0]['format'],'video_unspecified')
        self.assertTrue(coverage['api_visible_inventory_complete'])
        self.assertEqual(coverage['inventory_ids'],2)
        self.assertEqual(fake.calls[1][1]['pageToken'],'p2')
    def test_unavailable_id_not_zero(self):
        fake=Fake([{'items':[{'contentDetails':{'videoId':'private'}}]}, {'items':[]}])
        posts, metrics, coverage=collect_account(account(),fake,START,END,'observed')
        self.assertEqual((posts,metrics),([],[]))
        self.assertEqual(coverage['unavailable_ids'],['private'])
        self.assertFalse(coverage['api_visible_inventory_complete'])
    def test_missing_time_and_other_channel_not_fabricated(self):
        fake=Fake([{'items':[{'contentDetails':{'videoId':'one'}},{'contentDetails':{'videoId':'two'}}]},
                   {'items':[video('one',''),video('two',channel=OTHER)]}])
        posts, metrics, coverage=collect_account(account(),fake,START,END,'observed')
        self.assertFalse(posts)
        self.assertEqual(len(coverage['errors']),2)
    def test_cursor_loop_is_incomplete(self):
        fake=Fake([{'items':[],'nextPageToken':'repeat'},{'items':[],'nextPageToken':'repeat'}])
        _,_,coverage=collect_account(account(),fake,START,END,'observed')
        self.assertFalse(coverage['pagination_complete'])
        self.assertEqual(coverage['errors'],['pagination_cursor_loop'])
    def test_mid_collection_failure_preserves_coverage(self):
        fake=Fake([{'items':[{'contentDetails':{'videoId':'one'}}],'nextPageToken':'p2'},
                   CollectionError('request_budget_exhausted'),CollectionError('request_budget_exhausted')])
        _,_,coverage=collect_account(account(),fake,START,END,'observed')
        self.assertFalse(coverage['api_visible_inventory_complete'])
        self.assertEqual(coverage['inventory_ids'],1)
    def test_key_error_redaction_and_no_retry(self):
        def fail(url, **kwargs): raise HTTPError(url,403,'secret-key',None,None)
        client=YouTubeClient('secret-key',1,fail)
        with self.assertRaises(CollectionError) as context:client.get('channels',id=CID)
        self.assertEqual(str(context.exception),'http_403')
        with self.assertRaises(CollectionError):client.get('channels',id=CID)
        self.assertEqual(client.requests,1)


if __name__=='__main__': unittest.main()
