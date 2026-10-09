# coding: utf-8
import importlib.util
import json
import tempfile
import unittest
from pathlib import Path
from urllib.robotparser import RobotFileParser

spec=importlib.util.spec_from_file_location('public_guides',Path(__file__).with_name('public_guides.py'))
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
class Response:
 status_code=403
 is_redirect=False
 content=b''
 headers={}
class CaptureGuards(unittest.TestCase):
 def setUp(self):
  self.tmp=tempfile.TemporaryDirectory();self.root=Path(self.tmp.name)
  self.c=m.OriginCapture('Example','https://example.com/llms.txt',self.root,{})
  self.c.robots.parse(['User-agent: *','Disallow: /private']);self.c.robots_ready=True
 def tearDown(self):self.tmp.cleanup()
 def test_robots_denial_never_requests(self):
  self.c.request=lambda url:self.fail('robots-blocked path requested')
  body,row=self.c.fetch('https://example.com/private/a.md');self.assertEqual(row['status'],'robots_disallowed');self.assertEqual(body,'')
 def test_access_refusal_stops_all_following_requests(self):
  called=[];self.c.request=lambda url:called.append(url) or Response()
  self.c.fetch('https://example.com/one.md');self.c.fetch('https://example.com/two.md')
  self.assertEqual(len(called),1);self.assertTrue(self.c.blocked)
  self.assertIn('403',json.loads(self.c.block_file.read_text())['reason'])
 def test_other_origin_never_requests(self):
  self.c.request=lambda url:self.fail('unapproved origin requested')
  _,row=self.c.fetch('https://other.example.com/public.md');self.assertEqual(row['status'],'other_origin_not_requested')
 def test_saved_failure_is_not_automatically_retried(self):
  self.c.request=lambda url:Response();self.c.fetch('https://example.com/fail.md')
  self.c.blocked=None;self.c.request=lambda url:self.fail('failed request retried')
  _,row=self.c.fetch('https://example.com/fail.md');self.assertEqual(row['http'],403)
 def test_cached_source_preserves_bytes_and_hash(self):
  p=self.root/'prior.txt';p.write_text('Public guide about account identity and metric definitions. '*8)
  self.c.cache['https://example.com/cached.md']=p;self.c.request=lambda url:self.fail('cached guide requested')
  _,row=self.c.fetch('https://example.com/cached.md')
  self.assertEqual(row['sha256'],m.sha(p.read_bytes()));self.assertTrue(row['body_candidate'])
 def test_article_excludes_navigation_and_executable_content(self):
  text,_,_=m.content('<nav>Unrelated</nav><article><h1>Metric</h1><p>Definition</p><script>wrong()</script></article>','https://example.com/')
  self.assertEqual(text,'Metric\nDefinition')
if __name__=='__main__':unittest.main()
