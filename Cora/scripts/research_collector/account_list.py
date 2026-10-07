"""Validate student account lists. Reads XLSX/CSV offline; preserves rejection evidence."""
import argparse
import csv
import json
import posixpath
import re
import zipfile
from pathlib import Path
from urllib.parse import urlsplit, unquote, quote
import xml.etree.ElementTree as ET

HEADERS={'담당자':'collector','검색ID':'search_ids','플랫폼':'platform','주테마':'theme',
         '하위주제':'subtheme','계정URL':'account_url','계정명':'display_name',
         '사용언어':'language','계정유형':'account_type','주요형식':'reported_format',
         '분류근거':'classification_reason','근거게시물URL':'evidence_url',
         '후보판정':'candidate_status','보류제외이유':'exclusion_reason',
         '팔로워표시':'size_display','비고':'notes'}
NS={'s':'http://schemas.openxmlformats.org/spreadsheetml/2006/main',
    'r':'http://schemas.openxmlformats.org/officeDocument/2006/relationships'}


def profile(platform, value):
    url=urlsplit(value.strip())
    if url.scheme not in {'http','https'} or url.username or url.password:
        raise ValueError('A public http/https profile URL is required')
    if url.port not in {None,80,443}:
        raise ValueError('Nonstandard port')
    host=(url.hostname or '').lower().removeprefix('www.').removeprefix('m.')
    path=unquote(url.path).strip('/')
    if platform=='youtube' and host=='youtube.com':
        if re.fullmatch(r'channel/UC[A-Za-z0-9_-]{22}',path):
            return 'https://www.youtube.com/'+path, 'id', path.split('/')[1]
        if path.startswith('@') and '/' not in path and len(path)>1 and not any(c.isspace() for c in path):
            return 'https://www.youtube.com/'+quote(path,safe='@._-'), 'forHandle', path
        if re.fullmatch(r'user/[A-Za-z0-9_.-]+',path):
            return 'https://www.youtube.com/'+path, 'forUsername', path.split('/')[1]
        raise ValueError('Use /@handle or /channel/ID; /c/ URLs need a verified canonical channel URL')
    if platform=='instagram' and host=='instagram.com':
        if re.fullmatch(r'[A-Za-z0-9_.]{1,30}',path) and path.lower() not in {'p','reel','reels','accounts','explore','direct','about'}:
            return 'https://www.instagram.com/'+path.lower()+'/', 'handle', path.lower()
    if platform=='tiktok' and host=='tiktok.com' and re.fullmatch(r'@[A-Za-z0-9_.]+',path):
        return 'https://www.tiktok.com/'+path.lower(), 'handle', path[1:].lower()
    raise ValueError('Platform and profile URL do not match, or URL points to a post')


def xlsx_rows(path, sheet_name='후보계정'):
    # Standard flat-table XLSX reader. No formulas are evaluated and no macros execute.
    with zipfile.ZipFile(path) as book:
        if sum(info.file_size for info in book.infolist())>50_000_000:
            raise ValueError('Workbook is too large for this list reader')
        workbook=ET.fromstring(book.read('xl/workbook.xml'))
        sheet=next((s for s in workbook.findall('s:sheets/s:sheet',NS) if s.attrib['name']==sheet_name),None)
        if sheet is None:raise ValueError(f'Missing sheet: {sheet_name}')
        rels=ET.fromstring(book.read('xl/_rels/workbook.xml.rels'))
        relation=next(r for r in rels if r.attrib['Id']==sheet.attrib['{'+NS['r']+'}id'])
        target=relation.attrib['Target']
        target=target.lstrip('/') if target.startswith('/') else posixpath.normpath('xl/'+target)
        strings=[]
        if 'xl/sharedStrings.xml' in book.namelist():
            shared=ET.fromstring(book.read('xl/sharedStrings.xml'))
            strings=[''.join(x.itertext()) for x in shared.findall('s:si',NS)]
        table=ET.fromstring(book.read(target))
        records=[]
        for row in table.findall('s:sheetData/s:row',NS):
            cells={}
            for cell in row.findall('s:c',NS):
                if cell.find('s:f',NS) is not None:
                    raise ValueError('Candidate list must contain literal observations, not formulas')
                letters=re.match('[A-Z]+',cell.attrib['r']).group()
                index=0
                for char in letters:index=index*26+ord(char)-64
                if cell.attrib.get('t')=='inlineStr':
                    value=''.join(cell.find('s:is',NS).itertext())
                else:
                    value=cell.findtext('s:v','',NS)
                    if cell.attrib.get('t')=='s':value=strings[int(value)]
                cells[index-1]=value
            records.append(cells)
        header=records[0] if records else {}
        if not header:raise ValueError('Empty header')
        if len(set(header.values()))!=len(header):raise ValueError('Duplicate header')
        return [{name:row.get(column,'') for column,name in header.items()} for row in records[1:]]


def load_rows(path):
    path=Path(path)
    if path.suffix.lower()=='.xlsx':return xlsx_rows(path)
    with path.open(encoding='utf-8-sig',newline='') as stream:
        reader=csv.DictReader(stream)
        if len(reader.fieldnames or [])!=len(set(reader.fieldnames or [])):
            raise ValueError('Duplicate header')
        return list(reader)


def validate(rows):
    normalized, issues, seen=[], [], {}
    for number, raw in enumerate(rows,2):
        row={HEADERS.get(k,k):str(v or '').strip() for k,v in raw.items() if k is not None}
        if not any(row.values()):continue
        missing=[k for k in ['collector','search_ids','platform','theme','subtheme','account_url','display_name',
                            'language','account_type','reported_format','classification_reason','candidate_status'] if not row.get(k)]
        if missing:
            issues.append({'row':number,'type':'missing_fields','fields':missing});continue
        if row['candidate_status'] not in {'후보','보류','제외'}:
            issues.append({'row':number,'type':'invalid_status'});continue
        if row['candidate_status']=='후보' and not row.get('evidence_url'):
            issues.append({'row':number,'type':'candidate_requires_evidence'});continue
        if row['candidate_status'] in {'보류','제외'} and not row.get('exclusion_reason'):
            issues.append({'row':number,'type':'status_requires_reason'});continue
        try:canonical,lookup,value=profile(row['platform'],row['account_url'])
        except ValueError as error:
            issues.append({'row':number,'type':'invalid_profile','reason':str(error)});continue
        if canonical in seen:
            issues.append({'row':number,'type':'duplicate_profile','first_row':seen[canonical]});continue
        seen[canonical]=number
        row.update(source_row=number,account_url=canonical,lookup=lookup,lookup_value=value)
        normalized.append(row)
    return normalized,issues


def validate_search_links(rows, logs):
    """Check discovery references without pretending to verify the observation."""
    issues, indexed = [], {}
    required = ['검색ID','담당자','플랫폼','테마','검색어','검색화면필터정렬','확인시각','로그인여부','확인범위','결과개수']
    for number, log in enumerate(logs,2):
        if not any(str(v or '').strip() for v in log.values()):continue
        missing=[k for k in required if not str(log.get(k,'')).strip()]
        sid=str(log.get('검색ID','')).strip()
        if missing:issues.append({'search_row':number,'type':'search_missing_fields','fields':missing})
        if sid in indexed:issues.append({'search_row':number,'type':'duplicate_search_id','search_id':sid})
        indexed[sid]=log
    for row in rows:
        for sid in row['search_ids'].split(';'):
            sid=sid.strip()
            log=indexed.get(sid)
            if log is None:
                issues.append({'row':row['source_row'],'type':'unknown_search_id','search_id':sid})
            elif str(log.get('플랫폼','')).strip()!=row['platform'] or str(log.get('테마','')).strip()!=row['theme']:
                issues.append({'row':row['source_row'],'type':'search_scope_mismatch','search_id':sid})
    return issues


def write_csv(path,rows,fields=None):
    fields=fields or list(dict.fromkeys(k for r in rows for k in r))
    with Path(path).open('x',encoding='utf-8-sig',newline='') as stream:
        writer=csv.DictWriter(stream,fieldnames=fields,lineterminator='\n',extrasaction='ignore')
        writer.writeheader();writer.writerows(rows)


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--input',required=True,type=Path)
    parser.add_argument('--output',required=True,type=Path)
    args=parser.parse_args()
    rows,issues=validate(load_rows(args.input))
    search_checked=args.input.suffix.lower()=='.xlsx'
    if search_checked:issues.extend(validate_search_links(rows,xlsx_rows(args.input,'검색기록')))
    args.output.mkdir(parents=True,exist_ok=False)
    write_csv(args.output/'valid_candidates.csv',rows,list(HEADERS.values())+['source_row','lookup','lookup_value'])
    report={'input':args.input.name,'valid_rows':len(rows),'issues':issues,'requires_review':bool(issues),
            'search_links_checked':search_checked,
            'limitations':['Factual classification and search timestamp accuracy not verified; CSV-only input lacks search logs','Validation is not collection permission or population representativeness']}
    (args.output/'validation.json').write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n')
    print(json.dumps({'valid_rows':len(rows),'issues':len(issues),'external_requests':0}))


if __name__=='__main__':main()
