# coding: utf-8
"""Read-only verification of CSV, HTML, Excel, and sanitized app text."""
from pathlib import Path
import csv,json,re,hashlib
from openpyxl import load_workbook
B=Path(__file__).resolve().parent
def rows(name):
 with (B/name).open(encoding='utf-8-sig',newline='') as f:return list(csv.DictReader(f))
def digest(p):return hashlib.sha256(p.read_bytes()).hexdigest()
master=rows('01_가져올기능_체크리스트.csv');detail=rows('28_Predis_세부기능_채택표.csv')
obs=rows('21_Predis_체험앱_관찰.csv');tests=rows('22_Predis_실제제작_검수표.csv');docs=rows('25_Predis_공식도움말_확보목록.csv')
assert len(master)==93 and len(set(x['기능ID'] for x in master))==93
assert len(detail)==48 and len(set(x['세부ID'] for x in detail))==48
assert len(obs)==87 and len(set(x['관찰ID'] for x in obs))==87
assert len(tests)==32 and len(docs)==173
assert all(x['본문 상태']=='본문 확보' and x['공식 URL'].startswith('https://help.predis.ai/') for x in docs)
for name,count in [('09_검색과검토_체크리스트.html',93),('29_Predis_세부기능_검색체크리스트.html',48)]:
 text=(B/name).read_text();embedded=json.loads(re.search(r'const DATA=(\[.*?\]);const STORE=',text,re.S).group(1))
 assert len(embedded)==count
 if count==93:assert embedded==master
 assert 'localStorage' in text and '내 기록 JSON 저장' in text
wb=load_workbook(B/'Cora_레퍼런스_기능체크리스트.xlsx',read_only=True,data_only=True)
for title,table in [('Predis체험관찰',obs),('Predis실제검수',tests),('Predis공식도움말',docs),('Predis영상전사',rows('26_Predis_공식영상_참조목록.csv')),('Predis세부채택',detail)]:
 values=list(wb[title].values);assert len(values)==len(table)+1
 for vals,row in zip(values[1:],table):assert [str(x) if x is not None else '' for x in vals]==[str(x) for x in row.values()],title
for o in obs:
 if int(o['관찰ID'][2:])>=20:
  p=B/o['텍스트'];assert p.exists() and digest(p)==o['텍스트 SHA256']
  assert not re.search(r'\b(?:sk-[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|AIza[A-Za-z0-9_-]{25,})\b',p.read_text())
assert not list(B.rglob('38*.png'))
assert not list(B.rglob('DOC_*.txt')), 'Do not distribute full vendor articles in Git bundle'
result={'passed':True,'referenceRows':93,'detailRows':48,'observations':87,'testRows':32,'officialArticleOccurrences':173,'uniqueTitles':len(set(x['문서 제목'] for x in docs)),'excelSheetCount':len(wb.sheetnames),'htmlDataMatch':True,'newAppTextHashMatch':True,'credentialScreenshotExcluded':True}
print(json.dumps(result,ensure_ascii=False,indent=2))
