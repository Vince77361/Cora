"""Package saved UI observations; no network, browser, billing or AI calls.

Raw vendor screenshots/text stay in the private Drive evidence directory.
Only our summaries, metadata and verification results go into the Cora repo.
Run after the CUA capture session has saved 확보목록.json.
"""
import csv
import hashlib
import html
import json
import shutil
from collections import Counter
from datetime import datetime, timezone, timedelta
from pathlib import Path

CORA = Path(__file__).resolve().parents[2]
REPO = CORA.parent
ROOT = REPO.parents[1]
NAME = '레퍼런스_기능체크리스트_2026-10-09'
DOC = CORA / 'docs/Cora_팀협업' / NAME
OUT = ROOT / 'outputs/00_Cora_팀공유' / NAME
RAW = OUT / '로그인앱_통합확보_2026-10-09'
ORIGINAL = Path('/Users/boramlim/Brlim Dropbox/Boram Lim/창업프로그램/2026 사업준비/노이모스_클론_2026-10-09')
NOW = datetime.now(timezone(timedelta(hours=9))).isoformat(timespec='seconds')

# Fields: site, workflow, observed contract, evidence numbers, evidence level,
#         unverified boundary, Cora adoption/acceptance criterion.
FEATURES = [
 ('Noimos','Skills','이름·설명·지시문을 따로 입력','20 22','입력폼 관찰','Skill 저장/실행 대기','브랜드 규칙과 재사용 작업 지시를 분리하고 버전 저장'),
 ('Noimos','Agent 구성','이름·트리거·할 일·모델·연결·결과 목적지','28','입력폼 관찰','Agent 생성/활성화 안 함','실행 목적지와 실행 승인 상태를 계획에 포함'),
 ('Noimos','반복 트리거','Hourly/Daily/Weekly/Monthly·주기·시간대; Gmail/X/RSS/TrackingLink','28','입력폼 관찰','스케줄 실행/실연결 안 함','제작 주기·수량·예산 검수 후 별도 활성화'),
 ('Noimos','자산 결과함','Canvas/Agent/Image/Video/Audio/Slide/Page/All','32','화면 관찰','모든 형식 생성 품질 대기','유형별 결과·버전·출처와 후속 편집 진입'),
 ('Noimos','페이지 템플릿','SEO/GEO·전체 성과·콘텐츠·SNS·PR·인플루언서·리드','37 38','템플릿 미리보기','실제 연결 데이터 없음','직접 진단과 비교군 진단을 별개 템플릿으로 표시'),
 ('Noimos','페이지 블록','기본3·데이터7·분석3·기능5·Notion1 = 19종','42','합성 페이지 생성','전체 블록의 실행/저장 검수 아님','출처/결측 표기와 카드형 지표·콘텐츠 블록 조합'),
 ('Noimos','Post Editor','제목·게시계정·Save as Draft/Schedule/Post','43','블록 실제 추가','계정 없음; 게시/예약 안 함','초안 저장과 예약/게시 전이를 구분; 유비 편집 모듈과 계약'),
 ('Noimos','Metrics 블록','데이터 앱·기간·변화량·갱신 설정','57 60','블록 실제 추가','No connected accounts','연결 없이 수치 만들지 않기; 지표/기간/분모 명시'),
 ('Noimos','승인 모드','매 단계 확인/중요 결정 확인/자동 적용 3모드','62','화면 관찰','승인 완화 안 함','초안 자동 준비와 게시 승인을 독립 권한으로 분리'),
 ('Noimos','연결 카탈로그','내장 도구·Standard/Premium 분류·플랜 한도','16','화면 관찰','OAuth/서비스 호출 안 함','플랫폼 지원과 현재 연결 권한·실제 수집 상태 분리'),
 ('Noimos','대화→작업→콘텐츠','합성 브랜드 한국어3후보·각5장 문안/캡션/이유/사실 확인','68 69','실제 AI 텍스트 생성','내부 결과 문서 생성; 이미지 렌더/게시 안 함; 품질 채택 대기','응답·작업 단계·실제 결과·실패를 한 작업 이력에 연결'),
 ('Noimos','요청 형식 유지','텍스트만 요청 후 결과는5장; 추가 승인에서는6장 이미지 제안','69','실제 응답 불일치 관찰','추가 이미지 승인 답변 안 함','장수·형식·금지 동작을 작업/제작/승인 전 단계에 보존'),
 ('Mirr','자연어 운영 계획','합성 요청→소재/미디어/형식/주기/수량/목적지/비용','30 33','실제 AI 계획 생성','샘플 생성/활성화/게시 안 함','계획 먼저 표시하고 수정·승인 후 제작'),
 ('Mirr','반복 실행 확인','예약 금지 요청에도 매일09:00 계획 제안','30','실제 응답 결함 관찰','추천 계획이지 실행된 예약 아님','명시적 비반복 요청 보존; 반복 활성화는 별도 확인'),
 ('Mirr','소재와 에셋','인터넷 리서치/AI 원문과 AI 이미지 경로 분리','30 33','계획 옵션 관찰','자료 추출/이미지 품질 대기','사실 원문·생성 에셋·추정 주장 표시'),
 ('Mirr','비용 미리보기','105 credits/run·3150/month; 체험60credits 표시','30','표시 관찰','실청구/105credit 샘플 생성 안 함','실행별 예상 비용과 보유 한도를 생성 전 검수'),
 ('Mirr','규칙 적용 범위','운영별 추가 지시와 계정 전체 규칙3개 구분','34','입력폼 관찰','생성물 규칙 준수 대기','이번 수정·전체 브랜드 기억을 별도 저장'),
 ('Mirr','제작 옵션','자동/지정 장수·비율6종·언어10종','34','입력폼 관찰','모든 조합 생성 대기','유비 제작 계약에 장수/비율/언어 전달'),
 ('Mirr','Writing 옵션','기본 브랜드 말투·길이6종','61','입력폼 관찰','연결 계정 말투 학습 대기','브랜드 근거·말투 예시·분량 규칙 전달'),
 ('Predis','브랜드 지식','소개·가치·대상·CTA 등11개 pitch 필드와 스타일','41','입력폼 관찰','저장/적용 전 조합 품질 대기','브랜드 원문·색·타깃·금지 표현을 제작 모듈에 전달'),
 ('Predis','캘린더 상태','Published/Scheduled/Failed/Rejected/In Review/To be generated','52','화면 관찰','실예약/실게시 안 함','검토 상태와 제작/게시 실행 상태를 각각 표시'),
 ('Predis','한국어 제작과 반출','기존 한국어5장 카드·영상2클립·광고이미지1장','3 41','기존23번 실제 검수 참조','ZIP/MP4/이미지 반출 유료 차단; 한국어음성 없음','유비 결과를 동일 입력으로 비교; 제작 성공과 반출 성공 구분'),
 ('Jasper','브랜드 컨텍스트6종','Voice/Audience/Knowledge/Products/Style/Visual','15','화면 관찰','6종 전체 생성 적용 품질 대기','프로필·근거·브랜드 규칙을 별도 구조로 저장'),
 ('Jasper','Brand Voice 입력','최대8예시·합계최소1000자; 붙여넣기/URL/파일','23 26','입력폼 관찰','Voice 추출·저장 안 함','자료 충분성 검사; 예시 출처와 채택 상태 보존'),
 ('Jasper','Canvas','목표·언어·Voice/Audience·자료 컨텍스트·에셋','44','빈 Canvas 생성','생성물/협업 승인 검수 안 함','콘텐츠 기획과 버전 브리프 연결; 공유는 별도'),
 ('Jasper','Style Guide','Business 플랜에서 접근 가능','63','유료 제한 확인','실제 규칙 교정 검수 불가','접근 제한을 지원 불가/작동 성공으로 오해하지 않기'),
 ('Jasper','Knowledge Base 입력','텍스트/URL/파일·태그·개인/Workspace 범위·20만자','66','합성 입력 검수','URL/파일 추출과 생성 반영 대기','근거 입력·범위·원문·추출·저장·사용을 분리'),
 ('Jasper','Knowledge 저장','합성 사실1개 저장; Private to me 확인','67','실제 저장 성공','다른 사용자 격리·생성 반영 대기','사용자 자료를 기본 비공개; 수정/반출/복구 근거'),
 ('Hootsuite','연결 없는 진입','제작·게시 전 소셜 연결 필요; Wisdom 추천 질문','35','제한/입력 관찰','실계정/OwlyWriter 생성 안 함','미연결 상태에도 합성/업로드 자료로 브리프 가능'),
 ('Hootsuite','멀티네트워크 보고서','샘플14계정·10페이지·전기 비교·플랫폼별 위젯','55 56 59','데모 관찰','실계정 성과 수치 아님','데모 표시·비교기간·출처·계정 필터를 명시'),
 ('Hootsuite','지표 정의','평균 게시 참여율은 게시물별 참여율의 평균; 분모는 본 사람','64','정의 관찰','Cora의 참여율과 자동 동일시 금지','분모·집계·네트워크·관측/추정/결측을 지표에 저장'),
 ('Hootsuite','위젯 구성','Analytics/Ad analytics/Competitors·종류/포스트/비교 필터','64','데모 설정 관찰','데모 Add 비활성; 실제 보고서 추가 대기','실데이터 없으면 데모 설정을 완료 기능으로 집계 금지'),
 ('Hootsuite','Parliament','Employee advocacy 소개·Talk to sales','54','접근 제한 확인','팀 승인 UI 확보 안 됨','옛 명칭만으로 승인 UI 확보라고 주장하지 않기'),
 ('Metricool','계정 종류별 연결','Instagram professional·TikTok personal/business·YouTube','24','입력/연결 제한 관찰','OAuth 권한 추가 안 함','공통 지원표와 플랫폼별 수집 능력·권한 표시'),
 ('Metricool','Planner 진입','소셜 연결 없으면 빈 작업공간/연결 요청','24','제한 관찰','실계정 캘린더/분석 대기','신규 계정은 빈 진단을 목표 입력 경로로 안내'),
 ('Metricool','무료/유료 범위','현재 Free·1브랜드·월20게시; 승인/일부 분석은 상위 플랜','24','플랜 읽기','유료 승인 실행 검수 안 함','고객별 기능/한도와 비용을 사전에 표시'),
 ('Socialinsider','공개 프로필 입력','Canva Instagram URL을 프로젝트에 추가; OAuth 없음','19 27','실제 공개 프로필 수집','비공개 인사이트와 다른 데이터; 공급자 추정 포함 가능','내 인증 자료와 공개 비교 자료의 출처를 구분'),
 ('Socialinsider','동급 비교 필터','Technology & Software/Worldwide/>1M','29 36','실제 비교 UI 실행','비교군 약75프로필; 모집단/산식 독립 검증 안 함','업종·국가·티어·기간·비교표본과 결측/신뢰도를 표시'),
 ('Socialinsider','Executive Summary','게시물26·팔로워·참여·조회/도달·기간 변동','27','실제 공급자 결과 관찰','공급자 결과는 원천 API 확정값이 아님','집계/추정 여부와 기간을 진단 보고서에 명시'),
 ('Socialinsider','성장 추이','공개 팔로워 순증과 전기 대비','53','실제 공급자 결과 관찰','팔로워 개별 변화/인과 효과 아님','시계열 변화와 원인 가설을 분리'),
 ('Socialinsider','Content Pillars','주제별 성과 집계와 Top10 게시물 원문 링크','58','실제 결과 관찰','분류 정확도/추천 성과 대기','좋은 사례의 주제·규모·시점·선정 이유와 원문 연결'),
 ('Socialinsider','산식 불일치 경고','참여율0.1%와2.1% 등 서로 다른 집계 표기','27 36','비교 위험 관찰','같은 KPI인지 확정 불가','명칭만 같은 수치를 무조건 순위화하지 않기'),
 ('VCAT','제품 입력','URL 추천 템플릿 vs 직접 선택·이미지 입력','11 13','입력폼 관찰','실제 제품 추출 안 함','상품 사실·가격·혜택·이미지 추출 검토 후 제작'),
 ('VCAT','템플릿 탐색','업종/스타일/비율/이미지/색/길이/템포/로고 필터','40','화면 관찰','전 템플릿 사용 품질 대기','유비 템플릿 선택에 브랜드/소재 제약 전달'),
 ('VCAT','장면 편집 계약','선택 템플릿10초·5장면·이미지4·텍스트3·4비율','47','템플릿 실제 선택','Create Video/렌더/반출 안 함','템플릿 요구 슬롯과 누락 자료를 먼저 안내'),
 ('VCAT','에셋·음악','FreeStock/Pexels/Upload/Generated; 추천15곡·BPM/기분/장르','51','실제 기본 편집기 진입','업로드/AI 생성/최종 렌더 안 함','출처/권리·슬롯/음악과 장면 편집은 유비 영역'),
 ('OpusClip','클립 후보','기존 데모18개·점수99~75·길이/주제 표시','12 14','데모 관찰','점수 예측력·실제 한국어 자동클립 대기','추천 점수를 확정 성과로 표현하지 않기'),
 ('OpusClip','브랜드 템플릿','9:16 기본 템플릿 저장 완료','45 46','설정 저장 성공','원본 영상 처리/전체 옵션 저장 대기','브랜드 편집 기본값을 제작 버전과 연결'),
 ('OpusClip','자막 스타일','No Captions 포함22프리셋; 폰트/굵기/선/그림자','45 46','실제 편집 설정 관찰','한국어 정렬/오탈자/출력 품질 대기','유비에게 자막 옵션/출력 검수 근거 제공'),
 ('OpusClip','레이아웃·효과','분할/게임·자동위치/줄수/하이라이트·CTA/로고/음악','50','입력폼 관찰','AI B-roll/재구성/내보내기 대기','화면 옵션 지원과 렌더 품질을 별도 체크'),
 ('Blotato','브랜드 온보딩','한국어·합성 브랜드·대상/사실·이미지10MB/문서25MB','17','합성 입력','브랜드 전체 적용 품질 대기','필요 자료와 계정/브랜드 적용 범위를 명시'),
 ('Blotato','캐러셀 템플릿','Tweet Card:Prompt/Brandkit/Quotes/name/handle/photo/비율','21 25','입력폼 관찰','렌더/API 실행 안 함','공통 제작 계약을 유비 템플릿에 전달'),
 ('Blotato','초안 결과함','Blank Post→제목 New Title/본문 Post Text; Draft1','48','실제 초안 생성','카드/영상 생성 아님','초안·미디어 제작·게시 상태를 별도 단계로 유지'),
 ('Blotato','게시 커넥터','IG/FB/TikTok/YT/LinkedIn/X/Threads/Pinterest/Bluesky','31','연결 선택 화면','OAuth/실게시/지표 수집 안 함','지원 플랫폼·계정 유형·권한·연결·게시를 구분'),
 ('Blotato','계정별 예약','계정별 시각; 이미 예약된 계정 재전송 방지 안내','49','예약 UI 관찰','계정 없음; 예약 안 함','승인 버전·멱등키·플랫폼 결과 대조와 부분 실패'),
 ('Blotato','API/MCP 로그','타입/Processing/Failed/Success·request/platform/account 검색','39','로그 화면 관찰','로그0; 성공 결과 대조 안 됨','요청ID·실제 결과ID·실패/재시도와 이력 연결'),
 ('Blotato','첨부 미디어','jpeg/png/gif/webp/heic/mp4/quicktime·복수·500MB','65','입력폼 관찰','업로드/변환 안 함','파일형식/용량/업로드 상태와 복구 표시'),
 ('Blotato','n8n 계약','공식 노드/CREATE VIDEO·CREATE SOURCE·mediaUrls 안내','65','공식 UI 안내; 기존19번 정적 분석','이번 실제 n8n/API 실행 없음','기존 노드 계약과 승인/멱등/결과 대조 코드 우선'),
]

STATUS = {
 'Noimos':('페이지/PostEditor/Metrics 실제 추가; 합성 한국어3후보·5장문안/캡션 생성; Skills/Agent/승인 입력','이미지 승인 대기·연결 성과·반복 실행·제작 품질'),
 'Mirr':('합성 운영 계획 실제 생성; 비용/규칙/제작 옵션 관찰','샘플·반복 실행·실게시; 카드/영상은 유비'),
 'Predis':('기존87관찰/32시험 유지; 브랜드/캘린더 추가 관찰','유료 반출·한국어음성·실연결/게시'),
 'Jasper':('빈 Canvas 및 합성 Knowledge1개 실제 저장; Voice 입력; Style 유료 제한','브랜드 Voice 생성·자료 반영·규칙 교정·팀 승인'),
 'Hootsuite':('데모 보고서·지표 정의/설정; 제작 연결 제한 확인','실계정 분석·역할/승인; Parliament는 접근 제한'),
 'Metricool':('온보딩 완료·계정 종류/연결 경로·Free 플랜 관찰','실계정 Planner/Analytics/OAuth'),
 'Socialinsider':('공개 Canva 프로필 수집·동급 비교·주제/성장 결과 관찰','산식/비교군/추정값 검증·추천 효과·반출'),
 'VCAT':('템플릿 선택→기본 장면/에셋/음악 편집기 진입; Free','실제품 URL 추출·한국어 렌더·반출'),
 'OpusClip':('데모 클립·브랜드 템플릿 저장·자막22종/레이아웃','한국어 원본/클립/반출·점수; Home 브라우저 차단'),
 'Blotato':('합성 초안1개·9플랫폼 연결/예약/미디어/로그 UI','OAuth·API/n8n 실행·실제 게시 결과 대조'),
}

TRIALS = [
 ('Predis','체험','12 Oct 2026 10:50','시간대 미표시; 기존23번 실제 검수','자동 갱신/가격은 기존 경고 참조','기존 알림 유지; 지금 취소 안 함'),
 ('Noimos','Pro Trial Monthly','2026-10-16','Billing 화면 읽기','월 $99 표시; 새 결제 없음','지금 취소 안 함'),
 ('Jasper','Trialing','2026-10-16','Billing 화면 읽기','$69 플랜 표시; 청구액 확정으로 단정 안 함','지금 취소 안 함'),
 ('Blotato','New Starter Trialing','2026-10-16','Billing portal 읽기','$29 due Oct16 표시; 새 결제 없음','지금 취소 안 함'),
 ('Hootsuite','Social OS Professional trial','2026-10-23','Add billing details 안내: You won’t be charged until Oct23','결제 수단 추가 안 함; 실제 갱신 조건 추가 확인','지금 취소 안 함'),
 ('Mirr','체험','7 days left','정확한 종료일/시간 미확인','60credits;105/run 계획을 활성화 안 함','날짜 계산으로 확정하지 않음'),
 ('Socialinsider','FREE TRIAL','13 days left','No active subscription yet; 정확한 날짜 미확인','유료 구독 시작 안 함','날짜 계산으로 확정하지 않음'),
 ('Metricool','Free','해당 없음','플랜 Free·1브랜드·20게시/월','결제 이력 없음; 유료 플랜 시작 안 함','체험 취소 대상이라고 단정 안 함'),
 ('VCAT','Free','11/9/2026 credits expire','UI 날짜 그대로; 형식 불명확; 청구일 아님','70/70 AI credits; 유료 플랜 시작 안 함','크레딧 만료와 체험 청구일 구분'),
 ('OpusClip','무료 credits 표시','미확인','90credits; 체험/청구 종료일 미확인','Home ERR_BLOCKED_BY_CLIENT; 우회 안 함','체험/청구 조건 추후 확인'),
]

def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()

def csv_bytes(headers, rows):
    import io
    f = io.StringIO(newline='')
    w = csv.writer(f, lineterminator='\n')
    w.writerow(headers)
    w.writerows(rows)
    return ('\ufeff' + f.getvalue()).encode('utf-8')

def save(name, data):
    if isinstance(data, str):
        data = data.encode('utf-8')
    (DOC / name).write_bytes(data)
    (OUT / name).write_bytes(data)

def prepend(path, content):
    before = path.read_text()
    if content.splitlines()[0] in before:
        return
    backup = RAW / '갱신전_백업'
    backup.mkdir(exist_ok=True)
    backup_name = path.name + '.' + sha(path)[:10] + '.bak'
    (backup / backup_name).write_bytes(path.read_bytes())
    path.write_text(content + '\n\n' + before)

def main():
    assert ORIGINAL.is_dir(), 'Claude original directory missing'
    DOC.mkdir(parents=True, exist_ok=True)
    OUT.mkdir(parents=True, exist_ok=True)
    records = json.loads((RAW / '확보목록.json').read_text())
    counts = Counter(r['site'] for r in records)
    assert set(counts) == set(STATUS), counts
    before = {name: sha(DOC / name) for name in (
        '01_가져올기능_체크리스트.csv','03_원본119_보존참조.csv',
        '28_Predis_세부기능_채택표.csv','33_다중사이트_세부기능_채택표.csv') if (DOC/name).exists()}
    if len(before) < 3:
        # Names can vary; preserve all original numbered ledgers in either case.
        before.update({p.name: sha(p) for p in DOC.glob('33_*.csv')})
    manifest = []
    for n, r in enumerate(records, 1):
        for field in ('textFile','imageFile'):
            p = RAW / r[field]
            assert p.is_file() and p.stat().st_size > 0, p
            manifest.append([n,r['site'],field,r[field],p.stat().st_size,sha(p)])
    save('40_로그인앱_관찰색인.csv', csv_bytes(
        ['번호','사이트','화면','URL_query제거','관찰시각UTC','원문파일_Drive','PNG파일_Drive','원문글자수'],
        [[i,r['site'],r['label'],r['url'],r['observedAt'],r['textFile'],r['imageFile'],r['textChars']] for i,r in enumerate(records,1)]))
    save('41_로그인앱_세부채택과_남은검수.csv', csv_bytes(
        ['ID','사이트','기능','관찰한입력과작동','근거번호40표','증거수준','실제검증대기','Cora채택과완료조건','담당','구현상태'],
        [[f'APP-{i:03}',s,f,c,e,v,p,a,'유비 제작편집; 교수AI 연동' if s in ('Predis','VCAT','OpusClip') or (s=='Mirr' and f in ('제작 옵션','Writing 옵션')) else '교수AI', '요구/관찰; Cora 완료 집계 안 함'] for i,(s,f,c,e,v,p,a) in enumerate(FEATURES,1)]))
    save('43_체험과청구_확인표_취소미실행.csv', csv_bytes(
        ['사이트','현재표시','종료또는안내일','근거와불확실성','금액한도관련표시','현재조치','취소실행'],
        [list(r)+['0; 사용자 지금 취소 금지'] for r in TRIALS]))
    save('45_원문PNG_해시목록.csv', csv_bytes(
        ['관찰번호','사이트','유형','Drive파일','bytes','SHA256'],manifest))
    text = f'''# 로그인 레퍼런스 확보와 다음 구현

저장 KST: {NOW} · 원문 시각은40표 UTC · 담당 Codex

**사용자 최신 지시: 지금 체험을 취소하지 않는다. 곧 취소할 예정이므로 로그인 뒤 기능 확보를 우선 마무리한다. 이번 취소0·새 유료 구독/결제0·OAuth 권한 추가0·실제 SNS게시/이메일 전송0.** 기존 “취소해야 한다” 기록은 향후 청구 전 관리 필요를 뜻하며 즉시 취소 실행 허락이 아니다.

이번 확보는10개 로그인 앱의 {len(records)}개 화면 기록(각 PNG와 보이는 DOM 원문), 세부 채택 {len(FEATURES)}행이다. 화면 수가 독립 기능 수나 전체 전수 검증 비율은 아니다. 원본119·조합93·Predis48·다중사이트40 요구는 보존한다. 기존Predis87관찰/32시험·Noimos26관찰과 합산해 고유 기능 수를 만들지 않는다.

## 사이트별 실제 도달 수준

| 사이트 | 이번 화면 | 실제 확보 | 남은 검수 |
|---|---:|---|---|
'''
    for site,(done,pending) in STATUS.items():
        text += f'| {site} | {counts[site]} | {done} | {pending} |\n'
    text += '''
## 확보 결과를 Cora에 사용하는 순서

1. Noimos 작업 대화·실행 이력, Jasper 자료/브랜드 근거, Mirr 수정 가능한 계획을 Cora의 계정 진단→목표/컨셉→검토 브리프→제작 요청으로 연결한다. 확정하지 않은 AI 제안을 브랜드 사실로 자동 저장하지 않는다. 텍스트만 요청했어도 Noimos가 이미지 승인과6장 제작을 제안했다. 결과 문안은5장이므로 추가 제작은 승인하지 않았고 Cora에서는 형식/장수/금지 동작을 전달하고 검사한다.
2. Socialinsider의 업종/국가/티어 필터와 원문 사례, Hootsuite의 기간 비교와 지표 정의를 진단/레퍼런스 계약에 넣는다. 공개 공급자 결과·추정·인증 지표·결측·데모를 구별한다. 다른 분모/집계의 참여율을 한 순위에 넣지 않는다.
3. Mirr의 계획 비용/주기/수량을 제작 전 검토한다. 이번 “예약 금지” 요청에도 매일09:00 계획이 제안됐다. 실행한 예약은 아니지만 Cora는 비반복 요청을 보존하고 자동 활성화를 별도 승인으로 둔다.
4. Blotato의 계정별 목적지·중복 전송 방지 안내·API 로그를 기존 Sabrina n8n 계약과 대조한다. 현재 계정/로그0이므로 실게시·결과 대조 성공이라고 주장하지 않는다.
5. Predis/VCAT/Opus의 편집 옵션은 유비에게 근거와 제작 계약을 제공한다. 교수AI가 유비의 원본 편집 영역을 동시에 덮어쓰지 않는다. 새 후보와 자료가 편집 모듈까지 전달되는 연결은 교수AI가 한다.

## 즉시 유효한 근거와 제한

- Mirr: 실제 합성 운영 계획 생성1건. 소재·에셋·형식·계정/운영 규칙·장수/비율/언어·말투/길이·105credits/run/3150monthly 표시 확보. 샘플/반복 활성화 안 함.
- Noimos: 합성 페이지1개, PostEditor/Metrics블록2개 실제 추가. 블록19종, 템플릿7종, Skills/Agent입력, 연결/승인 모드 확보.68 작업 흐름과69 최종 결과에 실제 한국어3후보·각5장문안·캡션·이유·사실 확인 항목이 있다. 내부 결과 문서도 자동 생성됐다. 텍스트 요청 이후6장 이미지 추가 승인 질문은 답변하지 않았다. 이미지/영상 품질 검수 아님.
- Jasper: 빈 Canvas1개·합성 Knowledge1개 저장. Private to me 확인. Voice는 입력만, Style Guides는 Business 제한이다. 자료가 생성물에 반영되는지 검수는 남았다.
- Socialinsider: 공개 Canva IG프로필→기간26게시물→업종/국가/>1M 비교·성장·주제·사례 관찰. 수치/추정/비교군 구성은 공급자 결과이며 원천 데이터 독립 검증이 아니다.
- Hootsuite: 데모14계정/10페이지·위젯/전기 비교·지표 분모와 집계 확보. 데모 수치는 실제 고객 성과가 아니다. 보고서 Add는 비활성이다.
- Blotato: 합성 텍스트 초안1개. 9플랫폼 연결 화면·계정별 예약·미디어·로그 관찰. 자동 카드/영상·API·게시 성공은 아니다.
- OpusClip: 기본 브랜드 템플릿 저장과 자막22종·레이아웃/효과 확인. 데모18클립의 점수는 예측력이 검증된 실제 결과가 아니다. Home이 브라우저 차단되어 우회하지 않았다.
- VCAT: 템플릿→기본 장면/에셋/음악 편집기 도달. 렌더/CreateVideo/반출은 실행 안 했다.
- Metricool: 현재 Free, 연결 없으면 Planner/Analytics 빈 상태. 계정 종류별 연결과 한도 확인. 실제 수집은 대기다.

## 읽기와 검수

-44 HTML에서 사이트/기능별로 검색하고 PNG/원문을 열 수 있다. 상태 기록은 localStorage이며 JSON 반출 후 팀 폴더에 제출한다. 이 기록이93/119 공식 완료 상태를 바꾸지 않는다.
-40 관찰색인,41 세부 채택/완료조건,43 체험/청구 표시,45 파일 해시를 함께 사용한다. 보이는 앱 원문은 Drive에만 보관한다. Git에는 자체 요약/메타데이터만 넣는다.
-체험 종료일은43표의 확인 수준 그대로 읽는다. 기간만 표시된 사이트의 정확한 청구일을 계산해서 확정하지 않는다. 취소는 사용자 후속 지시로 진행한다. 기존Predis알림을 유지한다.
-완전 복제/전체 기능 완료/99%품질 달성은 검증되지 않았다. 로그인 확보는 Cora 구현이나 출시 검수 통과와 별개다.
'''
    save('42_로그인확보_결과와_Cora적용.md',text)
    # Self-contained searchable viewer; no external JavaScript or vendor runtime.
    cards = []
    for i,r in enumerate(records,1):
        s = html.escape(r['site']); label = html.escape(r['label'])
        prefix='로그인앱_통합확보_2026-10-09/'
        image=html.escape(prefix+r['imageFile'],quote=True)
        source=html.escape(prefix+r['textFile'],quote=True)
        cards.append(f'<article data-site="{s}"><h3>{i:03} · {s}</h3><p>{label}</p><a href="{image}" target="_blank"><img loading="lazy" src="{image}" alt="{s} {label}"></a><p><a href="{source}" target="_blank">화면 원문</a> · <a href="{image}" target="_blank">PNG 확대</a></p><small>{html.escape(r["observedAt"])}</small></article>')
    feature_html=''.join(f'<tr data-id="APP-{i:03}"><td>APP-{i:03}<br>{html.escape(s)}</td><td>{html.escape(f)}<br>{html.escape(c)}</td><td>{html.escape(v)}<br>근거 {e}<br>{html.escape(p)}</td><td>{html.escape(a)}</td><td><select aria-label="APP-{i:03} 검토"><option>미검토</option><option>채택</option><option>변형 채택</option><option>보류</option><option>제외</option></select><textarea aria-label="APP-{i:03} 의견" placeholder="근거·변경 이유·완료 시험"></textarea></td></tr>' for i,(s,f,c,e,v,p,a) in enumerate(FEATURES,1))
    viewer='''<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Cora 로그인 기능 확보</title><style>body{font-family:system-ui;margin:0;background:#f5f7fa;color:#182436}header,main{max-width:1250px;margin:auto;padding:24px}header{background:#e9f4f2}input,select,button,textarea{font:inherit;padding:8px;border:1px solid #abb5c3;border-radius:6px}input{width:min(90%,460px)}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(270px,1fr));gap:16px}article{background:white;padding:16px;border:1px solid #ddd;border-radius:12px}img{width:100%;max-height:240px;object-fit:contain}table{border-collapse:collapse;width:100%}th,td{border:1px solid #ccd2dc;padding:10px;vertical-align:top;background:white}textarea{display:block;box-sizing:border-box;width:100%;min-width:160px;margin-top:8px}.scroll{overflow:auto}a{color:#087263}small{overflow-wrap:anywhere}.notice{background:#fff6d9;padding:12px}button{cursor:pointer} [hidden]{display:none!important}</style><header><h1>로그인 기능 확보 · Cora</h1><p>COUNT개 화면 · FEATURES개 세부 채택 항목 · 저장 NOW</p><p class="notice">지금 체험 취소 안 함. 화면 관찰·실제 생성·데모·유료 제한을 구별한다. 전체 기능/99% 품질 검수 완료가 아니다. 아래 검토 기록은 브라우저 안에 저장되며 JSON으로 제출한다.</p><label>검색 <input id="q" aria-label="검색" placeholder="사이트, 기능, 옵션 검색"></label> <label>사이트 <select id="site" aria-label="사이트"><option value="">전체</option>SITEOPTIONS</select></label><p><a href="42_로그인확보_결과와_Cora적용.md">결과/남은 검수</a> · <a href="43_체험과청구_확인표_취소미실행.csv">체험/청구 확인표</a> · <button id="export">검토 JSON 저장</button> <label>JSON 불러오기 <input id="import" type="file" accept="application/json" style="width:220px"></label><span id="status" role="status"></span></p></header><main><h2>기능별 채택·남은 검수</h2><div class="scroll"><table><thead><tr><th>ID/사이트</th><th>기능과 작동</th><th>관찰/검증 경계</th><th>Cora 완료조건</th><th>검토 기록</th></tr></thead><tbody>FEATUREHTML</tbody></table></div><h2>원문·스크린샷</h2><div class="grid">CARDS</div></main><script>
const key='cora-login-audit-20261009-v1',rows=[...document.querySelectorAll('tbody tr')],cards=[...document.querySelectorAll('article')],status=document.querySelector('#status');
function valid(d){return d&&d.schema===key&&d.feedback&&typeof d.feedback==='object'&&!Array.isArray(d.feedback)}
function collect(){const feedback={};rows.forEach(r=>feedback[r.dataset.id]={decision:r.querySelector('select').value,note:r.querySelector('textarea').value});return {schema:key,savedAt:new Date().toISOString(),feedback}}
function apply(d){if(!valid(d))throw Error('Cora 검토 JSON 형식이 아닙니다');rows.forEach(r=>{const f=d.feedback[r.dataset.id];if(!f)return;const sel=r.querySelector('select');if([...sel.options].some(o=>o.value===f.decision))sel.value=f.decision;r.querySelector('textarea').value=typeof f.note==='string'?f.note:''})}
function persist(){try{localStorage.setItem(key,JSON.stringify(collect()));status.textContent=' 브라우저 저장됨'}catch(e){status.textContent=' 저장 실패: JSON으로 반출하세요'}}
try{const old=localStorage.getItem(key);if(old)apply(JSON.parse(old))}catch(e){status.textContent=' 이전 기록 복원 실패; 원문 파일은 변경하지 않음'}
rows.forEach(r=>r.addEventListener('change',persist));rows.forEach(r=>r.querySelector('textarea').addEventListener('input',persist));
function filter(){const q=document.querySelector('#q').value.toLowerCase(),s=document.querySelector('#site').value;cards.forEach(c=>c.hidden=!!(s&&c.dataset.site!==s)||!c.textContent.toLowerCase().includes(q));rows.forEach(r=>r.hidden=!!(s&&!r.cells[0].textContent.includes(s))||!r.textContent.toLowerCase().includes(q))}
document.querySelector('#q').addEventListener('input',filter);document.querySelector('#site').addEventListener('change',filter);
document.querySelector('#export').onclick=()=>{const u=URL.createObjectURL(new Blob([JSON.stringify(collect(),null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=u;a.download='Cora_로그인기능_검토.json';a.click();URL.revokeObjectURL(u)};
document.querySelector('#import').onchange=async e=>{try{const file=e.target.files[0];if(!file)return;if(file.size>2000000)throw Error('파일이 너무 큽니다');apply(JSON.parse(await file.text()));persist()}catch(err){status.textContent=' 불러오기 실패: '+err.message}};
</script></html>'''
    for a,b in [('COUNT',str(len(records))),('FEATURES',str(len(FEATURES))),('NOW',html.escape(NOW)),('SITEOPTIONS',''.join('<option>'+s+'</option>' for s in STATUS)),('FEATUREHTML',feature_html),('CARDS',''.join(cards))]:
        viewer=viewer.replace(a,b)
    save('44_로그인기능_검색과_증거보기.html',viewer)
    with (DOC/'32_사이트별_확보와_실검수_상태.csv').open(encoding='utf-8-sig',newline='') as f:
        reader=csv.DictReader(f);headers=reader.fieldnames;old=list(reader)
    for r in old:
        if r['사이트'] in STATUS:
            site=r['사이트'];done,pending=STATUS[site]
            r['앱 검수']=done+f'; 이번{counts[site]}화면;40~45참조'
            r['다음 검수']=pending
            r['사용자 입력']='PC 로그인 확인; 추가 OAuth/원본 자료는 필요 시 요청. 지금 체험 취소 금지'
    save('32_사이트별_확보와_실검수_상태.csv',csv_bytes(headers,[[r[h] for h in headers] for r in old]))
    checkpoint=f'''## 로그인 확보와 취소 지시 정정 · {NOW}

사용자 최신 지시: 지금 취소하지 않는다. 체험 만료 전 기능 확보를 우선 마무리한다. 취소0/새 결제0/실SNS게시0/OAuth추가0. 레퍼런스40색인·41세부채택·42결과·43체험·44검색HTML·45해시를 읽는다.10사이트 {len(records)}화면/{len(FEATURES)}세부 항목. 합성 테스트·데모·입력폼·유료 제한·실제 저장/생성을 분리했다. 원문PNG는Drive 로그인앱_통합확보_2026-10-09에만 보존. Claude원본09/11/README/작업장부도 보완하며 정적클론과 기존자료는 보존한다.119/93완료·전체앱재현·99%품질 주장 금지. 교수AI 계정/진단/브리프/작업연결·유비 제작편집 분담 유지. 현재앱S3검수/다음독립구현은 이전체크포인트 그대로이며 이번은레퍼런스확보다. Predis기존알림 유지; 향후취소는후속지시로 한다.
'''
    for p in [CORA/'AGENTS.md',CORA/'CLAUDE.md',CORA/'docs/Cora_공동작업/00_시작과_현재상태.md',DOC/'00_읽는순서.md']:
        prepend(p,checkpoint)
    shutil.copy2(DOC/'00_읽는순서.md',OUT/'00_읽는순서.md')
    shared=ROOT/'outputs/00_Cora_팀공유'
    shutil.copy2(CORA/'docs/Cora_공동작업/00_시작과_현재상태.md',shared/'00_시작과_현재상태.md')
    original_docs=next(p for p in ORIGINAL.iterdir() if p.name.startswith('11_Cora_'))
    for p in DOC.glob('4[0-5]_*'):
        shutil.copy2(p,original_docs/p.name)
    shutil.copy2(DOC/'32_사이트별_확보와_실검수_상태.csv',original_docs/'32_사이트별_확보와_실검수_상태.csv')
    shutil.copy2(DOC/'00_읽는순서.md',original_docs/'00_읽는순서.md')
    original_raw=next(p for p in ORIGINAL.iterdir() if p.name.startswith('09_'))/'Cora_로그인확보_2026-10-09'
    original_raw.mkdir(exist_ok=True)
    selected=[r for r in records if r['site']=='Noimos']
    for r in selected:
        for field in ('textFile','imageFile'):
            shutil.copy2(RAW/r[field],original_raw/r[field])
    (original_raw/'확보목록.json').write_text(json.dumps(selected,ensure_ascii=False,indent=2)+'\n')
    # Original README connects to the whole private evidence viewer without copying all
    # other vendors' raw material into this Noimos-only directory.
    original_note=checkpoint+f'\n전체10사이트 증거 HTML: {OUT / "44_로그인기능_검색과_증거보기.html"}\nNoimos원문 {len(selected)}쌍:09_앱화면_app/Cora_로그인확보_2026-10-09.11표의다른사이트원문은Cora Drive정본에 있다.262쪽정적HTML의재현과로그인앱실행은별도다.\n'
    prepend(ORIGINAL/'README.md',original_note)
    journal=ORIGINAL/'작업장부.md'
    before_journal=journal.read_text()
    backup=RAW/'갱신전_백업';backup.mkdir(exist_ok=True)
    (backup/(journal.name+'.'+sha(journal)[:10]+'.bak')).write_bytes(journal.read_bytes())
    journal.write_text(before_journal+f'\n| {NOW} | Codex:10사이트 로그인 앱 확인·Noimos 원본 보완 | {len(records)}관찰/{len(FEATURES)}채택,Noimos{len(selected)}원문PNG쌍·40~45표·README 갱신 | 실연결/반출/일부 생성 품질 대기; 취소0 |42결과/43체험을 읽고 확보 근거를 독립 Cora 모듈로 구현 |\n')
    assert all(sha(DOC/name)==value for name,value in before.items()), 'Original ledger changed'
    mirrored=[p.name for p in DOC.glob('4[0-5]_*')]
    assert all(sha(DOC/name)==sha(OUT/name)==sha(original_docs/name) for name in mirrored)
    result={'savedAtKST':NOW,'sites':dict(counts),'observations':len(records),'featureRows':len(FEATURES),'rawFilePairs':len(records),'noimosOriginalPairs':len(selected),'originalLedgerHashes':before,'mirrorsVerified':mirrored,'cancelled':0,'paidSubscriptionsStarted':0,'socialPosts':0,'oauthAdded':0,'coraImplementationChanges':0,'coraLLMCalls':0,'quality99PercentVerified':False,'notes':'Raw screenshots contain visible account UI; private Drive only. No billing screenshots or auth/secret pages.'}
    save('46_로그인확보_저장검수.json',json.dumps(result,ensure_ascii=False,indent=2)+'\n')
    shutil.copy2(DOC/'46_로그인확보_저장검수.json',original_docs/'46_로그인확보_저장검수.json')
    print(json.dumps(result,ensure_ascii=False,indent=2))

if __name__=='__main__':
    main()
