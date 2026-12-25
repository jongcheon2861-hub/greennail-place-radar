# 플레이스 레이더 (`greennail-place-radar`) — 전 업종·전 업체 지원 배포 패키지

**모든 업종·모든 매장**의 네이버 플레이스 상위노출을 점검하는 비공식 참고용 진단 도구입니다. 기본 매장은 **그린네일 금천점(네이버 플레이스 1918544219)**이고, 상단 **매장 전환**에서 매장명을 검색하거나 네이버 플레이스 URL·ID를 입력하면 다른 업체로 바로 전환합니다.

- 프론트엔드: `public/` 정적 파일(HTML · CSS · 바닐라 JS, 다크 모드 대응)
- 백엔드: `api/index.py` (Flask, Vercel 서버리스 / 로컬 gunicorn 겸용)
- 데이터 원본: 네이버 지도 모바일 웹(`m.map.naver.com`) 공개 검색 결과 + 네이버 플레이스 공개 페이지(`pcmap.place.naver.com/place/<id>/home`, `/feed`)의 SSR 데이터(JSON)
- 원칙: 유료 API · 로그인 · 캡차 우회 없음. 한 번의 API 호출에 네이버 요청 1건, 약 1.4초 간격, SQLite 캐시. 네이버가 제한(429 등)하면 `blocked: true`로 솔직하게 응답하고 임의 값으로 채우지 않습니다.

---

## 1. 폴더 구조

```
deploy/greennail-place-radar/
├─ api/
│  └─ index.py            # Flask API (/api/health, /api/config, /api/search, /api/place, /api/feeds, /api/rank) + 정적 서빙
├─ public/
│  ├─ index.html          # 대시보드 (매장 전환 · 6개 탭: 대시보드 · 경쟁 비교 · SEO 진단 · 실행 도우미 · 광고 최적화 · 가이드)
│  ├─ app.js              # 전체 로직(매장 프로필·키워드 자동 생성, 순위 점검, 히스토리, 진단, 완성 문구 7종, 복사 도우미, 광고 시뮬레이터, SVG 차트)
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
- 캐시는 기본적으로 프로젝트 폴더의 `place_radar.db`, `DATA_DIR` 환경 변수로 위치 변경, 서버리스(Vercel)에서는 `/tmp/place_radar.db`를 사용합니다.
- `RATE_LIMIT_DISABLED=1`로 로컬 테스트 중 IP 속도 제한을 끌 수 있습니다.

---

## 3. 전 업종 지원 — 매장 전환 · 동적 생성

### 3-1. 매장 전환 UI
- **매장명 검색**: 상단 검색창 → `/api/search?q=...`(네이버 지도 모바일 검색 결과 상위 15곳) → 결과 목록에서 매장을 누르면 전환.
- **URL · ID 직접 입력**: `https://pcmap.place.naver.com/place/1918544219/home`, `https://m.place.naver.com/restaurant/1044588978/home`, `https://map.naver.com/p/entry/place/1460080199?...`, `place/1918544219`, 숫자 ID 모두 지원. 서버의 `/api/place?url=...`, `/api/feeds?url=...`, `/api/rank?...&url=...`도 같은 규칙으로 ID를 뽑습니다.
- **기본값 복귀**: `기본값(그린네일 금천점)으로` 버튼 → `1918544219`.
- 현재 매장은 주소의 `?id=<플레이스ID>`로 유지됩니다(기본 매장은 파라미터 없음). 새로고침해도 같은 매장이 열립니다.

### 3-2. 동적 프로필 (`buildPlaceProfile`)
네일 고정 단어(`REGION_WORDS`, `SERVICE_WORDS`, `NICHE_SERVICES`, 기본 키워드)를 모두 제거하고, 조회된 플레이스 실측값에서 뽑습니다.
- **지역**: `address`의 시·구·동 + `description`·`roadText`·`parkingText`의 역 이름(`~역`)과 인근 동·구 + `keywordList` 앞부분.
- **업종·서비스**: `category`(예: `네일아트,네일샵` → `네일`, `소고기구이` → `소고기`, `미용실`), `keywordList`의 지역을 뗀 서비스 부분, `menus`(미용 `beautyMenus` + 일반 음식점 `placeMenus`), `themes`·`facilities`, `description` 낱말(조사 꼬리 제거).
- **운영 정보**: 메뉴 가격대, `conveniences`, 주말 영업 여부, 예약 여부, 주차(`parkingText`·`parkingFree`·`hasBasicParking`·`nearbyParking`), 사진 수(`stylesTotal`이 있으면 스타일 사진, 없으면 `photoTotal`), 고객 평가 키워드(`votedKeywords`).
- **기본 추적 키워드 4개**: `[동네, 구, 역, 인근 동] × 대표 서비스` (예: 그린네일 → `독산동 네일` · `금천구 네일` · `독산역 네일` · `시흥동 네일`).
- **목표(롱테일) 키워드 6개**: 다른 서비스 조합·인접 지역·운영 특징 연결 (예: `독산동 젤네일` · `금천구 젤네일` · `가산동 네일` · `금천구 웨딩네일` · `독산역 젤네일` · `독산동 속눈썹 연장`).
- **SEO 100점**도 같은 프로필로 업종·지역 맞춤 채점합니다(대표 키워드의 `지역+서비스` 여부, 소개글 지역/서비스 키워드 수, 지역+서비스 결합 표현, 밀도, 오시는 길·주차 안내, 메뉴·가격·사진, 리뷰).
- **localStorage는 `place_id`별로 분리**: `gnpr_*_v1:<placeId>` 키에 저장합니다. 기본 매장(그린네일)은 이전 버전의 접두사 없는 키(`gnpr_*_v1`)도 함께 읽어 그대로 이어 씁니다.

---

## 4. API 요약

| 메서드 | 경로 | 설명 |
| --- | --- | --- |
| GET | `/api/health` | 상태 확인 |
| GET | `/api/config` | 기본 매장 ID·이름 · 조회 한계(`scanLimit` 75 · `scanLimitNote`) · 링크 모음 (업종 고정 키워드는 없음) |
| GET | `/api/search?q=독산동%20미용실` | 네이버 지도 모바일 검색 상위 15곳 목록(`id`·`name`·`category`·`roadAddress`·`tel`·`isDefault`). 10분 캐시 |
| GET | `/api/place?id=1918544219` 또는 `?url=<네이버 플레이스 URL>` | 플레이스 공개 페이지 파싱. `&force=1`로 캐시 무시. 기본 매장 30분, 다른 업체 6시간 캐시 |
| GET | `/api/feeds?id=1918544219` | 플레이스 소식(feed) 탭 파싱: 최신 소식 날짜 · 최근 7일/30일 소식 수 · 누적 · 목록. 30분 캐시 |
| GET | `/api/rank?keyword=독산동%20네일&id=1918544219` | 네이버 지도 모바일 검색 1페이지 상위 75곳에서 **해당 매장**의 순서(`rank`), 전체 수(`totalCount`), 상위 12곳(`top`), 경쟁 상위 5곳(`competitors`), 상태 문구(`rankLabel`·`outReason`). `id`(또는 `url`) 생략 시 기본 매장. 10분 캐시(`rank:<placeId>:<keyword>`) |

### `/api/place` 응답에 추가된 범용 필드 (2026-12-25)
- `menus`: 미용 `beautyMenus` 외에 일반 음식점·카페의 `placeMenus`도 파싱(가격은 `displayText` 문자열).
- `themes`: 플레이스 테마·특징 목록.
- `parkingText`: 플레이스 '주차 위치 등 상세 안내' 원문. `parkingFree`, `hasBasicParking`, `nearbyParking`, `petAllowed`.
- `photoTotal`: 상단 사진 총수(`topPhotos.total`), `reviewPhotoTotal`: 방문자 사진 리뷰 총수(`visitorReviewMediasTotal`).

### 응답 형태 (핵심)

```jsonc
// GET /api/rank?keyword=독산동 네일&id=1918544219
{
  "ok": true, "cached": false, "fetched_at": "2026-12-25T11:30:00+09:00",
  "data": {
    "keyword": "독산동 네일", "placeId": "1918544219", "found": true, "rank": 9, "rankLabel": "9위",
    "totalCount": 320, "scanned": 75, "scanLimit": 75,
    "scope": "네이버 지도 모바일 검색 1페이지 상위 75곳 기준 (검색 결과 전체 320곳)",
    "top": [{ "rank": 1, "id": "...", "name": "포쉬네일 …", "coupon": false, "reservation": true, "hasMenu": true }],
    "competitors": [ /* 상위 5곳(우리 매장 제외) */ ]
  }
}

// GET /api/search?q=독산동 미용실
{ "ok": true, "data": { "query": "독산동 미용실", "totalCount": 1271,
  "items": [{ "id": "1460080199", "name": "이철헤어커커 금천1호점", "category": "미용실", "roadAddress": "…", "isDefault": false }] } }

// 조회 제한 시 (429 / 502)
{ "ok": false, "blocked": true, "code": "rate_limited",
  "error": "네이버가 요청을 잠시 제한했어요(HTTP 429). 40~60초 뒤에 다시 시도해 주세요.",
  "checked_at": "...", "previous": { "fetched_at": "...", "data": { /* 이전 기록(참고용) */ } } }
```

### 순위 상태 문구

- 찾음: `9위`
- 검색 결과 전체(75곳 이하)를 다 확인했는데 없음: `전체 67곳에 없음`
- 전체가 75곳보다 많은데 1페이지에 없음: `상위 75곳 밖`
- 검색 결과 0곳: `검색 결과 없음`
- **1페이지 75곳 한계 실측**: `m.map.naver.com/search2/search.naver`에 `page=2`·`start=76`·`pageNo=2`를 붙여도 같은 1페이지 75곳만 반환(겹침 75/75)해 공개 페이지만으로는 75곳 밖 순위를 확인할 수 없다. 지도 PC API(`map.naver.com/v5/api/search`)는 HTML로 응답해 파싱 불가. 그래서 `rankLabel`·`outReason`으로 상태를 구분하고, 75곳 밖 키워드는 기본 점검에서 ‘목표(롱테일) 키워드’로 분리해 안내한다.

### SEO 100점 구성

- 대표 키워드 5개 적합도 (25): 지역+서비스 조합 5점 · 지역만 3점 · 일반명(지역 없음) 2점 · 기타 1점. 일반명은 교체 추천 문구를 함께 보여 준다.
- 소개글 · 오시는 길 키워드 밀도 (20): 분량 4 · 지역 키워드 4 · 서비스 키워드 3 · 지역+서비스 결합 표현 2 · 키워드 밀도(회/100자, 권장 1~5) 2 · 오시는 길 지역·랜드마크 3 · 주차 안내 2
- 소식 · 쿠폰 최신성 (20): 최신 발행일(7일 이내 권장) 7 · 최근 7일 소식 수 3 · 최근 30일 소식 수(월 4건+ 목표) 5 · 누적 2 · 쿠폰 3
- 메뉴 · 가격표 · 사진 (20): 메뉴 수(5개+ 권장) 4 · 가격 표기 3 · 메뉴 사진(플레이스 missingInfo 반영) 3 · 사진 수(스타일 사진이 있는 업종은 50장+, 그 외는 사진 70장+ 만점) 4 · 최근 사진 업로드 3 · 업체·리뷰 사진 표본 3
- 리뷰 기반 (15): 방문자 리뷰(300+ 만점) 5 · 평점(4.9+ 만점) 3 · 블로그 리뷰(30+ 만점) 4 · 사진 리뷰·작성자 3
- 각 항목에 `effort`(5분·10분·주 1회·꾸준히)와 `where`(스마트플레이스 경로)를 붙인다.

- 속도 제한: `/api/place` 40회/분, `/api/feeds` 30회/분, `/api/rank` 40회/분, `/api/search` 20회/분 (IP 기준).

---

## 5. 스마트플레이스 완성 문구 7종 (2026-12-25 — 실제 입력 항목 1:1)

SEO 진단 탭의 **스마트플레이스 완성 문구 — 바로 복사** 카드가 실측 플레이스 정보로 7개 문구를 자동 생성합니다. 항목명·글자 수 제한은 실제 스마트플레이스 화면과 1:1입니다.

| # | 항목명 (`title`) | 제한 (`min`~`max`) | 데이터 원천 | SEO 점수 반영 |
| --- | --- | --- | --- | --- |
| 1 | **대표 키워드** (`keywords`) | 5개, 한 줄씩 | `keywordList` + 프로필 지역·서비스 조합 | O (`keywordList`) |
| 2 | **홍보문구** (`promo`) | 최소 7자 ~ 최대 50자 | 지역+서비스, 특징, 주차·평점 | X (채점 항목 밖) |
| 3 | **상세설명** (`detail`) | 최소 20자 ~ 최대 2000자 | 소개(지역+업종), 대표 메뉴·가격, 고객 평가·리뷰 수, 운영·편의, 위치·주차, 영업·예약 | O (`description`) |
| 4 | **더 자세히 소개하고 싶다면? 제목** (`detailTitle`) | 최소 3자 ~ 최대 40자 | 지역 + 서비스 + 상호 | X |
| 5 | **더 자세히 소개하고 싶다면? 설명** (`detailDesc`) | 최소 4자 ~ 최대 600자 | 위 데이터를 600자 안으로 압축 | X |
| 6 | **찾아오는 길 설명이 필요하신가요?** (`road`) | 최대 400자 | 도로명·지번 주소, 랜드마크, 역·도보 시간, 방향 안내, 인근 지역 | O (`roadText`) |
| 7 | **주차 위치 등 상세 안내** (`parking`) | 최대 400자 | 주차 가능/무료 여부, 전용 주차장 유무, 주변 공영주차장·도보 시간 | O (`parkingText`) |

- **자동 검증**: 스마트플레이스 허용 문자(한글 · 영문 · 한자 · 일본어 · 숫자 · 로마 숫자 · 공백/줄바꿈과 `-_():&![],.%+~@*^'/?²℃※<>`)만 통과시키는 `isAllowedSmartPlaceChar` / `findDisallowedChars` / `sanitizeSmartPlaceText`를 모든 복사 문구에 적용. 가운뎃점(`·`)·화살표(`→`)·엠대시(`—`)·곡선 따옴표 등은 허용 문자로 자동 치환하거나 제거합니다.
- **배지**: 항목별 `현재 N점 → 적용 후 M점 (±K점)`(SEO 채점 함수 재계산), `글자 수/최대 · 최소~최대 ✓`, `허용문자 OK`, 자동 검증 줄(비허용 문자 N건 · 글자수 최소~최대 제한 위반 N건 · 플레이스 ID·개인정보 노출 N건). 최소 미달·최대 초과면 `b-bad`로 표시합니다.
- **개인정보 가드**: 복사 문구에 9자리 이상 숫자(플레이스 ID 등)·이메일·개인 실명(`김종천`)이 들어가면 `플레이스 ID·개인정보 포함` 배지로 잡아냅니다. 문구는 모두 통과합니다.
- **원클릭 복사**: `바로 복사` → 성공 시 버튼 `✓ 복사됨` + 토스트 `복사했어요 · 붙여넣기(Ctrl+V)로 사용하세요`.
- 문구는 조회된 플레이스 데이터가 바뀌면 자동으로 다시 만들어집니다(네일 전용 고정 문구 없음).

---

## 6. 프론트엔드 기능

| 탭 | 내용 |
| --- | --- |
| (상단) 매장 전환 | 매장명 검색 결과 목록, 네이버 플레이스 URL·ID 입력, 기본값(그린네일 금천점) 복귀. 매장(place_id)별 키워드·히스토리·광고 기록 분리 |
| 대시보드 | 매장 핵심 지표(KPI) 카드 4개, 동적 핵심 추적 키워드 4개 + 직접 추가 키워드(최대 20개) + 목표(롱테일) 키워드 칩, 순위 순차 점검(1.5초 간격 · 진행률), `상위 75곳 밖`/`전체 N곳에 없음` 상태 구분, 키워드별 순위 히스토리(localStorage, SVG 그래프), 동적 빠른 이동 링크 |
| 경쟁 비교 | 키워드 상위 5곳과 현재 매장 비교 표(순위 · 방문자 리뷰 · 블로그 리뷰 · 평점 · 대표 키워드 · 쿠폰 · 소식 · 메뉴 · 사진 · 거리 · 주소), 경쟁 매장 상세 1.5초 간격 조회, **상위 5곳 대비 숫자 격차** 카드 |
| SEO 진단 | 자체 추정 100점(업종·지역 맞춤 채점), 항목별 상세, 보완 포인트 TOP 5, **스마트플레이스 완성 문구 7종 — 바로 복사**, 우선순위 보완 체크, 실행 체크리스트(10항목), 미답글 리뷰 관리(6항목), 방문자·블로그 리뷰 추이 기록 |
| 실행 도우미 | 지금 먼저 할 일(진단 결과 맞춤) · 매장 강점 요약 · 소식 글감 예시 · 대표 키워드 조합 · 리뷰 답글 예시 각각 원클릭 복사. 모두 현재 매장의 프로필에서 동적 생성 |
| 광고 최적화 | 집행 기록 입력·검증 → CTR · CPC · 예상 클릭수·노출수 · 월 예상 광고비 등 계산, 입찰가·예산 시나리오 표·차트, 기록별 추이 차트, 광고 최적화 진단 100점, 한 줄 소구점 예시(동적) |
| 가이드 | 동작 방식, 75곳 조회 한계, 안전한 조회 원칙, SEO 100점 구성, 완성 문구 7종, 저장 위치 |

### localStorage 키 (place_id별 분리)

이전 키 이름 뒤에 `:<placeId>`가 붙습니다 (예: `gnpr_keywords_v1:1918544219`). 기본 매장(1918544219)은 접두사 없는 이전 키도 함께 읽습니다.

| 키 | 내용 |
| --- | --- |
| `gnpr_keywords_v1:<placeId>` | 점검 키워드 목록 |
| `gnpr_rank_history_v1:<placeId>` | 키워드별 순위 히스토리(최대 40개) |
| `gnpr_last_rank_v1:<placeId>` | 키워드별 마지막 성공 조회 |
| `gnpr_review_history_v1:<placeId>` | 방문자·블로그 리뷰 수·평점 추이(최대 60개) |
| `gnpr_seo_checklist_v1:<placeId>` / `gnpr_reply_checklist_v1:<placeId>` / `gnpr_ads_checklist_v1:<placeId>` | 체크리스트 상태 |
| `gnpr_ads_records_v1:<placeId>` | 광고 집행 기록(최대 200건) |
| `gnpr_place_last_v1:<placeId>` / `gnpr_feeds_last_v1:<placeId>` | 마지막으로 불러온 플레이스/소식 정보 |

---

## 7. 정직성 규칙 (요약)

1. 순위를 못 찾으면 전체 결과를 다 봤는지에 따라 `전체 N곳에 없음` 또는 `상위 75곳 밖`으로 표시하고 0위·추정 순위를 쓰지 않습니다.
2. 조회가 막히면 `조회 제한/실패`로 표시하며, 이전 히스토리·이전 기록이 있으면 “이전 기록(날짜)”으로 분리해 보여 줍니다.
3. 광고 입찰가·순위 수치는 지어내지 않으며, 직접 입력한 기록과 그 계산값만 표시합니다.
4. SEO 점수는 자체 추정치임을 화면 곳곳에 명시합니다. 완성 문구는 플레이스 실측 데이터만 재료로 씁니다.

---

## 8. 배포 (GitHub → Vercel 무료)

1. GitHub `@jongcheon2861-hub/greennail-place-radar`(`main`)에 이 폴더 파일 업로드
2. Vercel 자동 재배포 → `https://greennail-place-radar.vercel.app`
3. `vercel.json`이 `/api/(.*)` → `api/index.py`, 그 외 → `public/`로 라우팅
4. 배포 후 `/api/health`, `/`, `/api/search?q=그린네일%20금천점`, `/api/place?id=1918544219` 확인

### 주의 사항

- 네이버는 같은 IP에서 짧은 간격의 연속 요청에 429(요청 제한)를 돌려줍니다. `api/index.py`의 `_MIN_GAP_S`(1.4초) · 쿨다운(45초) · 캐시를 유지하세요. 프론트엔드도 키워드·경쟁 매장을 1.5초 간격으로 순차 조회합니다.
- 네이버 페이지 구조가 바뀌면 `_parse_place_html` · `_parse_feed_html` · `_parse_rank_payload`를 조정해야 합니다.
- 이 도구는 네이버와 무관한 비공식 참고용 도구이며, 공개 정보만 조회합니다.
- 문의: jongcheon2861@gmail.com
