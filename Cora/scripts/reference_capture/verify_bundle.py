# coding: utf-8
"""Read-only reference bundle verification, with explicit historical baseline."""
from pathlib import Path
import argparse,csv,json,re,hashlib,subprocess,io
from openpyxl import load_workbook

def main():
 parser=argparse.ArgumentParser();parser.add_argument('--baseline',required=True);args=parser.parse_args()
 repo=Path(__file__).resolve().parents[3];rel=Path('Cora/docs/Cora_팀협업/레퍼런스_기능체크리스트_2026-10-09');b=repo/rel
 root=repo.parent.parent;d=root/'outputs/00_Cora_팀공유'/b.name
 original=Path(json.loads((root/'work/predis_original_folder.json').read_text())['path'])/'11_Cora_레퍼런스체크리스트'
 def rows(name):return list(csv.DictReader((b/name).open(encoding='utf-8-sig',newline='')))
 def digest(data):return hashlib.sha256(data).hexdigest()
 def oldfile(name):return subprocess.check_output(['git','show',args.baseline+':'+str(rel/name)],cwd=repo)
 protected=['01_가져올기능_체크리스트.csv','03_원본119_보존참조.csv','04_Mirr_영상세부35_참조.csv','28_Predis_세부기능_채택표.csv','29_Predis_세부기능_검색체크리스트.html']
 preserved={name:digest((b/name).read_bytes())==digest(oldfile(name)) for name in protected};assert all(preserved.values())
 sources=rows('31_다중사이트_공식자료_확보목록.csv');detail=rows('33_다중사이트_세부기능_채택표.csv');videos=rows('36_다중사이트_영상참조와_대본대기.csv')
 assert len(detail)==40 and len(set(r['기능ID'] for r in detail))==40
 assert len(set(r['자료ID'] for r in sources))==len(sources)
 rawchecked=0
 for r in sources:
  if not r['Drive 원문 파일']:continue
  file=d/r['Drive 원문 파일'];assert file.exists(),str(file)
  assert digest(file.read_bytes())==r['원문 SHA256'],r['공식 URL'];rawchecked+=1
  assert digest((original/r['Drive 원문 파일']).read_bytes())==r['원문 SHA256'],r['공식 URL']
 ids={r['자료ID'] for r in sources};rf={r['기능ID'] for r in rows('01_가져올기능_체크리스트.csv')}
 for r in detail:
  assert r['근거 자료'] in ids,(r['기능ID'],r['기능'])
  assert set(r['연결 RF'].split(';'))<=rf
  assert all(r[k]=='미검수' for k in ['기능 검수 상태','생성 품질 상태','외부 실연결 상태'])
 html=(b/'34_다중사이트_세부기능_검색체크리스트.html').read_text()
 assert json.loads(re.search(r'const DATA=(\[.*?\]);const STORE=',html,re.S).group(1))==detail
 assert 'cora-multisite-detail-20261009-v1' in html
 assert 'cora-predis-detail-20261009-v1' not in html
 wb=load_workbook(b/'Cora_레퍼런스_기능체크리스트.xlsx',read_only=True,data_only=False)
 oldwb=load_workbook(io.BytesIO(oldfile('Cora_레퍼런스_기능체크리스트.xlsx')),read_only=True,data_only=False)
 sheet_preserved=[]
 for title in oldwb.sheetnames:
  if oldwb[title].cell(1,1).value=='확인ID':continue
  assert list(oldwb[title].values)==list(wb[title].values),title;sheet_preserved.append(title)
 for title,table in [('다중공식자료',sources),('사이트확보상태',rows('32_사이트별_확보와_실검수_상태.csv')),('다중세부채택',detail),('다중영상대기',videos)]:
  values=list(wb[title].values);assert len(values)==len(table)+1
  for vals,row in zip(values[1:],table):assert [str(x) if x is not None else '' for x in vals]==list(row.values()),title
 mirror_names=[p.name for p in b.iterdir() if p.is_file() and (p.name.startswith(('31_','32_','33_','34_','35_','36_')) or p.name in ['00_읽는순서.md','11_추가확인과_연결대기.csv','Cora_레퍼런스_기능체크리스트.xlsx'])]
 for name in mirror_names:
  assert digest((b/name).read_bytes())==digest((d/name).read_bytes())==digest((original/name).read_bytes()),name
 assert not list(b.rglob('*.raw'))
 result={'passed':True,'baseline':args.baseline,'source_rows':len(sources),'raw_hashes_checked':rawchecked,'features':len(detail),'video_refs':len(videos),'html_csv_match':True,'original_ledgers_preserved':preserved,'original_excel_sheets_preserved':sheet_preserved,'excel_sheets':len(wb.sheetnames),'mirrored_files':mirror_names,'cora_app_implementation_changed':False,'live_platform_validation':False}
 print(json.dumps(result,ensure_ascii=False,indent=2))
if __name__=='__main__':main()
