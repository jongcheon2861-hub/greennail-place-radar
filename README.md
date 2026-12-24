# 그린네일 플레이스 레이더 — 배포 패키지

**그린네일 금천점(네이버 플레이스 1918544219)**의 네이버 플레이스 상위노출을 점검하는 비공식 참고용 진단 도구입니다.

- 프론트엔드: `public/` 정적 파일(HTML · CSS · 바닐라 JS, 다크 모드 대응)
- 백엔드: `api/index.py` (Flask, Vercel 서버리스 / 로컬 gunicorn 겸용)
- 데이터 원본: 네이버 지도 모바일 웹(`m.map.naver.com`) 공개 검색 결과 + 네이버 플레이스 공개 페이지(`pcmap.place.naver.com/place/<id>/home`, `/feed`)의 SSR 데이터(JSON)
- 원칙: 유료 API · 로그인 · 캡차 우회 없음. 한 번의 API 호출에 네이버 요청 1건, 약 1.4초 간격, SQLite 캐시. 네이버가 제한(429 등)하면 `blocked: true`로 솔직하게 응답하고 임의 값으로 채우지 않습니다.

---

## 1. 폴더 구조

```
deploy/greennail-place-radar/
├─ api/
│  └─ index.py            # Flask API (/api/health, /api/config, /api/place, /api/feeds, /api/rank) + 정적 서빙
├─ public/
│  ├─ index.html          # 대시보드 (6개 탭: 대시보드 · 경쟁 비교 · SEO 진단 · 실행 도우미 · 광고 최적화 · 가이드)
│  ├─ app.js              # 전체 로직(순위 점검, 히스토리, 진단, 복사 도우미, 광고 시뮬레이터, SVG 차트)
│  ├─ about.html · privacy.html · terms.html · pages.css
│  ├─ robots.txt · sitemap.xml · favicon.svg · og-cover.svg
├─ requirements.txt       # Flask>=3.0, requests>=2.31, gunicorn>=21.2
├─ vercel.json            # /api/* → api/index.py, 나머지 → public/
├─ .gitignore
└─ README.md
```

---

## 2. 로컬에서 실행해 보기

```bash
cd deploy/greennail-place-radar
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
python api/index.py        # http://127.0.0.1:5000
```

- `GET /api/health` → `{"ok": true, "service": "greennail-place-radar", "placeId": "1918544219", ...}`
- 캐시는 기본적으로 프로젝트 폴더의 `place_radar.db`, `DATA_DIR` 환경 변수로 위치 변경, 서버리스(Vercel)에서는 `/tmp/place_radar.db` 를 사용합니다.
- `RATE_LIMIT_DISABLED=1` 로 로컬 테스트 중 IP 속도 제한을 끌 수 있습니다.

---

## 3. API 요약

| 메서드 | 경로 | 설명 |
| --- | --- | --- |
| GET | `/api/health` | 상태 확인 |
| GET | `/api/config` | 매장 ID · 기본 키워드 7개 · 링크 모음 |
| GET | `/api/place?id=1918544219` | 플레이스 공개 페이지 파싱: 방문자 리뷰 수 · 평점 · 블로그 리뷰 · 대표 키워드(keywordList) · 소개글 · 오시는 길 · 메뉴 · 쿠폰 수 · 소식 유무 · 스타일 사진 수 · 사진 표본 · 영업시간 · 예약 URL. `&force=1` 로 캐시 무시. 그린네일(1918544219)은 30분, 다른 업체(경쟁 샵)는 6시간 캐시 |
| GET | `/api/feeds?id=1918544219` | 플레이스 소식(feed) 탭 파싱: 최신 소식 날짜 · 최근 30일 소식 수 · 누적 소식 수 · 목록. 30분 캐시 |
| GET | `/api/rank?keyword=독산동%20네일` | 네이버 지도 모바일 검색 상위 75곳에서 그린네일 금천점의 순서(`rank`), 전체 업체 수(`totalCount`), 상위 12곳(`top`), 경쟁 상위 5곳(`competitors`). 10분 캐시 |

### 응답 형태 (핵심)

```jsonc
// GET /api/rank?keyword=독산동 네일
{
  "ok": true, "cached": false, "fetched_at": "2026-12-24T15:10:00+09:00",
  "data": {
    "keyword": "독산동 네일", "found": true, "rank": 9, "rankLabel": "9위",
    "totalCount": 320, "scanned": 75, "scope": "네이버 지도 모바일 검색 결과 상위 75곳 기준",
    "top": [{ "rank": 1, "id": "...", "name": "포쉬네일 …", "coupon": false, "reservation": true, "hasMenu": true }],
    "competitors": [ /* 상위 5곳(우리 제외) */ ]
  }
}

// 조회 제한 시 (429 / 502)
{ "ok": false, "blocked": true, "code": "rate_limited",
  "error": "네이버가 요청을 잠시 제한했어요(HTTP 429). 40~60초 뒤에 다시 시도해 주세요.",
  "checked_at": "...", "previous": { "fetched_at": "...", "data": { /* 이전 기록(참고용) */ } } }
```

- 속도 제한: `/api/place` 40회/분, `/api/feeds` 30회/분, `/api/rank` 40회/분 (IP 기준).
- 429 를 받으면 서버가 45초간 네이버 호출을 멈추고(회로 차단기) 곧바로 `blocked` 응답을 돌려줍니다.

---

## 4. 프론트엔드 기능

| 탭 | 내용 |
| --- | --- |
| 대시보드 | 매장 핵심 지표(KPI) 카드 4개(방문자 리뷰 · 블로그 리뷰 · 평점 · 확인된 대표 순위), 키워드 추가/삭제, 7개+α 키워드 순위 순차 점검(1.5초 간격 · 진행률), 키워드별 순위 히스토리(localStorage, 순위 변화 SVG 그래프), 빠른 이동 링크 |
| 경쟁 비교 | 키워드 상위 5곳과 그린네일을 나란히 비교하는 표(모바일 가로 스크롤): 순위 · 방문자 리뷰 · 블로그 리뷰 · 평점 · 대표 키워드 · 쿠폰 · 소식 · 메뉴 · 시술 스타일 사진 · 거리 · 주소. 경쟁 샵 상세는 한 곳씩 1.5초 간격으로 조회, 막히면 `조회 제한` 표시 |
| SEO 진단 | 자체 추정 100점(대표 키워드 5개 적합도 25 · 소개글·오시는 길 키워드 배치 20 · 소식·쿠폰 최신성 20 · 메뉴·가격표·사진 구성 20 · 리뷰 기반 15), 항목별 상세, 보완 포인트 TOP 5, 실행 체크리스트(10항목 · localStorage), 미답글 리뷰 관리 체크리스트(6항목 · localStorage), 방문자·블로그 리뷰 추이 기록(localStorage + 막대 그래프) |
| 실행 도우미 | 부족한 항목에 맞춘 소식 글감 예시 · 대표 키워드 조합 추천 · 리뷰 답글 예시 각각 원클릭 복사(+ 전체 복사) |
| 광고 최적화 | 상단에 “실시간 예상 입찰가는 네이버 공식 API 미제공” 안내. 집행 기록 입력(일자·예산·입찰가·노출·클릭·지출·평균 노출 순위·메모) → CTR · CPC · 예상 클릭수 · 예상 노출수 · 월 예상 광고비 · 1,000회 노출 비용 · CPC/입찰가 계수 · 평균 순위 자동 계산. 입찰가 시뮬레이션 차트, 기록별 평균 순위 · CTR · CPC 차트, 입찰가 vs 평균 순위 산점도(모두 자체 SVG, 외부 CDN 없음). 광고 최적화 진단 100점(CTR 25 · 대표 사진·소재 20 · 쿠폰·예약 연동 15 · 키워드 적합도 20 · 입찰·기록 관리 20) + 체크리스트 + 입찰가 조정·소재 개선 가이드 + 한 줄 소구점 원클릭 복사 |
| 가이드 | 동작 방식, 안전한 조회 원칙, 저장 위치 안내, 링크, 면책 |

### localStorage 키

| 키 | 내용 |
| --- | --- |
| `gnpr_keywords_v1` | 점검 키워드 목록 |
| `gnpr_rank_history_v1` | 키워드별 순위 히스토리(최대 40개) |
| `gnpr_last_rank_v1` | 키워드별 마지막 성공 조회(조회 제한 시 “이전 기록” 표시용) |
| `gnpr_review_history_v1` | 방문자·블로그 리뷰 수·평점 추이(최대 60개) |
| `gnpr_seo_checklist_v1` / `gnpr_reply_checklist_v1` / `gnpr_ads_checklist_v1` | 체크리스트 상태 |
| `gnpr_ads_records_v1` | 광고 집행 기록(최대 200건) |
| `gnpr_place_last_v1` / `gnpr_feeds_last_v1` | 마지막으로 불러온 플레이스/소식 정보 |

---

## 5. 정직성 규칙 (요약)

1. 순위를 못 찾으면 `상위 75곳 밖`으로 표시하고 0위·추정 순위를 쓰지 않습니다.
2. 조회가 막히면 `조회 제한/실패`로 표시하며, 이전 히스토리·이전 기록이 있으면 “이전 기록(날짜)”으로 분리해 보여 줍니다.
3. 광고 입찰가·순위 수치는 지어내지 않으며, 직접 입력한 기록과 그 계산값만 표시합니다(실시간 예상 입찰가 API 미제공 안내 고정).
4. SEO 점수는 자체 추정치임을 화면 곳곳에 명시합니다.

---

## 6. 배포 (GitHub → Vercel 무료)

1. GitHub `@jongcheon2861-hub` 에 새 저장소 `greennail-place-radar` 생성 후 이 폴더 파일 업로드
2. Vercel **Add New → Project** → 저장소 선택 → Framework Preset **Other** → Deploy
3. `vercel.json` 이 `/api/(.*)` → `api/index.py`, 그 외 → `public/` 로 라우팅
4. 배포 후 `https://<프로젝트>.vercel.app/api/health`, `/`, `/api/rank?keyword=독산동%20네일` 확인
5. 실제 배포 도메인이 `https://greennail-place-radar.vercel.app` 과 다르면 `public/index.html` · `about.html` · `privacy.html` · `terms.html` · `robots.txt` · `sitemap.xml` 의 도메인을 치환합니다.

### 주의 사항

- 네이버는 같은 IP에서 짧은 간격의 연속 요청에 429(요청 제한)를 돌려줍니다. `api/index.py` 의 `_MIN_GAP_S`(1.4초) · 쿨다운(45초) · 캐시를 유지하세요. 프론트엔드도 키워드·경쟁 샵을 1.5초 간격으로 순차 조회합니다.
- 네이버 페이지 구조가 바뀌면 `_parse_place_html` · `_parse_feed_html` · `_parse_rank_payload` 를 조정해야 합니다.
- 이 도구는 네이버와 무관한 비공식 참고용 도구이며, 공개 정보만 조회합니다.
- 문의: jongcheon2861@gmail.com
