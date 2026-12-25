"""플레이스 레이더 API (Flask) — 전 업종 · 전 업체 지원.

네이버 지도 · 네이버 플레이스의 **공개 웹 페이지**만 읽어서
- 매장명 검색(네이버 지도 모바일 검색 결과 목록)
- 플레이스 공개 정보(방문자 리뷰 · 블로그 리뷰 · 평점 · 메뉴 · 사진 · 소식 · 주차 안내 등)
- 키워드별 네이버 지도 검색 노출 순위(상위 75곳 기준) — 매장(place id)별로 조회
- 키워드 상위 업체(경쟁 매장) 정보
을 돌려줍니다. 기본값은 그린네일 금천점(플레이스 ID 1918544219)이고, 다른 업체는
`id=` 또는 `url=`(네이버 플레이스 URL)로 지정할 수 있습니다.

원칙
- 유료 API · 로그인 · 캡차 우회 없음. 공개 페이지만 조회합니다.
- 한 번의 API 호출에 네이버 요청은 1건만, 결과는 SQLite 캐시에 저장합니다.
- 네이버가 429(요청 제한) 등을 돌려주면 지어내지 않고 blocked=true 로 솔직하게 알립니다.

- Vercel: vercel.json 이 /api/(.*) 요청을 이 파일(api/index.py)의 Flask app 으로 보냅니다.
- Render / 로컬: gunicorn api.index:app 으로 실행하면 public/ 정적 파일도 함께 서빙합니다.
"""

from __future__ import annotations

import datetime as dt
import json
import os
import re
import sqlite3
import threading
import time
import urllib.parse

import requests
from flask import Flask, jsonify, request, send_from_directory

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PUBLIC_DIR = os.path.join(BASE_DIR, "public")

app = Flask(__name__, static_folder=None)
app.config["MAX_CONTENT_LENGTH"] = 16 * 1024
app.json.ensure_ascii = False

OUR_PLACE_ID = "1918544219"
OUR_PLACE_NAME = "그린네일 금천점"

KST = dt.timezone(dt.timedelta(hours=9))

UA_DESKTOP = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
)
UA_MOBILE = (
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) "
    "AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1"
)

# 기본 매장(그린네일 금천점)만 백엔드에 남긴다. 기본 추적 키워드·목표 키워드는
# 업종 고정 단어 없이 프론트엔드가 조회된 매장의 주소·업종·메뉴·대표 키워드에서
# 동적으로 만든다(전 업종 지원).

# 네이버 지도 모바일 검색 결과는 1페이지에 상위 75곳만 공개된다.
# 2026-12-24 실측: m.map.naver.com/search2/search.naver 에 page=2 · start=76 · pageNo=2 를
# 붙여도 같은 1페이지(75곳)만 반환했다(겹침 75/75). 지도 PC API(v5)는 HTML 로 응답해 파싱 불가.
# 따라서 공개 페이지만으로는 75곳 밖 순위를 확인할 수 없다.
SCAN_LIMIT = 75
SCAN_LIMIT_NOTE = (
    "네이버 지도 모바일 검색은 1페이지에 상위 75곳까지만 공개돼요. 다음 페이지를 요청해도"
    " 같은 1페이지가 돌아와서 75곳 밖 순위는 확인할 수 없어요(2026-12-24 실측)."
)

# 네이버 요청 간 최소 간격(초) — 같은 인스턴스에서 연속 호출을 완화
_MIN_GAP_S = 1.4
_GAP_LOCK = threading.Lock()
_LAST_CALL = [0.0]
# 429 를 받으면 잠시 네이버 호출을 멈추는 회로 차단기
_COOLDOWN = {"until": 0.0, "reason": ""}
_COOLDOWN_LOCK = threading.Lock()

PLACE_TTL_OURS = 30 * 60
PLACE_TTL_OTHER = 6 * 60 * 60
FEED_TTL = 30 * 60
RANK_TTL = 10 * 60


# ---------------------------------------------------------------------------
# 캐시 저장소 (SQLite) — 서버리스에서는 /tmp, 그 외에는 DATA_DIR 또는 프로젝트 폴더
# ---------------------------------------------------------------------------

_DB_FILE: str | None = None
_DB_LOCK = threading.Lock()


def _db_path() -> str:
    global _DB_FILE
    if _DB_FILE:
        return _DB_FILE
    with _DB_LOCK:
        if _DB_FILE:
            return _DB_FILE
        env_dir = (os.environ.get("DATA_DIR") or "").strip()
        candidates: list[str] = []
        if env_dir:
            candidates.append(os.path.join(env_dir, "place_radar.db"))
        if os.environ.get("VERCEL") or os.environ.get("AWS_LAMBDA_FUNCTION_NAME"):
            candidates.append("/tmp/place_radar.db")
        candidates.append(os.path.join(BASE_DIR, "place_radar.db"))
        candidates.append("/tmp/place_radar.db")
        for path in candidates:
            try:
                os.makedirs(os.path.dirname(path), exist_ok=True)
                with open(path, "a", encoding="utf-8"):
                    pass
                _DB_FILE = path
                return path
            except OSError:
                continue
        _DB_FILE = "/tmp/place_radar.db"
        return _DB_FILE


def _db() -> sqlite3.Connection:
    conn = sqlite3.connect(_db_path(), timeout=5)
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS cache (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL,
            updated_at INTEGER NOT NULL
        )
        """
    )
    return conn


def _cache_get(key: str, max_age_s: int):
    try:
        with _db() as conn:
            row = conn.execute(
                "SELECT value, updated_at FROM cache WHERE key = ?", (key,)
            ).fetchone()
        if not row:
            return None
        val, ts = row
        if int(time.time()) - int(ts) > max_age_s:
            return None
        return json.loads(val)
    except Exception:
        return None


def _cache_peek(key: str):
    """나이와 무관하게 마지막으로 저장된 값(이전 기록 표시용)."""
    try:
        with _db() as conn:
            row = conn.execute(
                "SELECT value, updated_at FROM cache WHERE key = ?", (key,)
            ).fetchone()
        if not row:
            return None
        val, ts = row
        return {"value": json.loads(val), "updated_at": int(ts)}
    except Exception:
        return None


def _cache_set(key: str, value) -> None:
    try:
        with _db() as conn:
            conn.execute(
                "INSERT OR REPLACE INTO cache (key, value, updated_at) VALUES (?, ?, ?)",
                (key, json.dumps(value, ensure_ascii=False), int(time.time())),
            )
    except Exception:
        pass


# ---------------------------------------------------------------------------
# 가벼운 요청 속도 제한 (공개 서버 보호용, IP 기준)
# ---------------------------------------------------------------------------

_RATE_LOCK = threading.Lock()
_RATE_HITS: dict[str, list[float]] = {}


def _client_key() -> str:
    ip = (request.headers.get("X-Forwarded-For") or "").split(",")[0].strip()
    if not ip:
        ip = request.headers.get("X-Real-IP") or request.remote_addr or "unknown"
    return ip


def _rate_limited(bucket: str, limit: int, window_s: int = 60) -> bool:
    if os.environ.get("RATE_LIMIT_DISABLED") == "1":
        return False
    now = time.monotonic()
    key = f"{bucket}:{_client_key()}"
    with _RATE_LOCK:
        hits = [t for t in _RATE_HITS.get(key, []) if now - t < window_s]
        if len(hits) >= limit:
            _RATE_HITS[key] = hits
            return True
        hits.append(now)
        _RATE_HITS[key] = hits
        if len(_RATE_HITS) > 2000:
            for old_key in list(_RATE_HITS.keys())[:500]:
                _RATE_HITS.pop(old_key, None)
    return False


def _rate_response():
    return (
        jsonify(ok=False, error="요청이 너무 많아요. 잠시 후 다시 시도해 주세요.", code="rate_limited"),
        429,
    )


# ---------------------------------------------------------------------------
# 시간 · 공통
# ---------------------------------------------------------------------------


def _kst_now() -> dt.datetime:
    return dt.datetime.now(KST)


def _iso(d: dt.datetime | None = None) -> str:
    d = d or _kst_now()
    return d.astimezone(KST).replace(microsecond=0).isoformat()


def _age_label(ts: int) -> str:
    diff = max(0, int(time.time()) - int(ts))
    if diff < 60:
        return "방금 전"
    if diff < 3600:
        return f"{diff // 60}분 전"
    if diff < 86400:
        return f"{diff // 3600}시간 전"
    return f"{diff // 86400}일 전"


def _clean_id(raw: str) -> str:
    return re.sub(r"\D", "", str(raw or ""))[:20]


# 네이버 플레이스 URL(place/{id}, m.place.naver.com/.../{id}, map.naver.com/p/entry/place/{id} 등)이나
# 숫자 ID에서 플레이스 ID만 뽑아낸다.
_PLACE_URL_PATTERNS = (
    re.compile(r"/(?:place|restaurant|cafe|hairshop|beauty|nail|hospital|accommodation|store|spot|attraction|school|gym)/[^\d]{0,8}(\d{5,20})"),
    re.compile(r"(?:^|[/?#&=])(\d{7,20})(?:[/?#&]|$)"),
    re.compile(r"(\d{7,20})"),
)


def _extract_place_id(raw: str) -> str:
    """URL 또는 숫자 ID 입력에서 플레이스 ID(숫자)를 추출한다. 못 찾으면 빈 문자열."""
    s = str(raw or "").strip()
    if not s:
        return ""
    if re.fullmatch(r"[\d\s-]+", s):
        return _clean_id(s)
    for pat in _PLACE_URL_PATTERNS:
        m = pat.search(s)
        if m:
            return _clean_id(m.group(1))
    return ""


def _clean_keyword(raw: str) -> str:
    s = re.sub(r"\s+", " ", str(raw or "")).strip()
    return s[:40]


# ---------------------------------------------------------------------------
# 네이버 공개 페이지 요청 (한 번에 1건, 간격 두고, 429 면 회로 차단)
# ---------------------------------------------------------------------------


class NaverBlocked(Exception):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message


class NaverParseError(Exception):
    pass


class NaverNotFound(Exception):
    pass


def _wait_gap() -> None:
    with _GAP_LOCK:
        now = time.monotonic()
        wait = _MIN_GAP_S - (now - _LAST_CALL[0])
        if wait > 0:
            time.sleep(wait)
        _LAST_CALL[0] = time.monotonic()


def _naver_get(url: str, *, ua: str, referer: str, timeout: float = 9.0) -> str:
    """네이버 공개 페이지 1건 조회. 차단은 NaverBlocked 로 알린다."""
    now = time.time()
    with _COOLDOWN_LOCK:
        if now < _COOLDOWN["until"]:
            remain = int(_COOLDOWN["until"] - now)
            raise NaverBlocked(
                "rate_limited",
                f"네이버가 요청을 잠시 제한했어요. 약 {max(1, remain)}초 뒤에 다시 시도해 주세요.",
            )
    _wait_gap()
    try:
        resp = requests.get(
            url,
            headers={
                "User-Agent": ua,
                "Accept": "text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8",
                "Accept-Language": "ko-KR,ko;q=0.9,en;q=0.5",
                "Referer": referer,
            },
            timeout=timeout,
        )
    except requests.Timeout:
        raise NaverBlocked("timeout", "네이버 응답이 늦어지고 있어요. 잠시 후 다시 시도해 주세요.")
    except requests.RequestException:
        raise NaverBlocked("network", "네이버에 연결하지 못했어요. 잠시 후 다시 시도해 주세요.")

    if resp.status_code == 429:
        with _COOLDOWN_LOCK:
            _COOLDOWN["until"] = time.time() + 45
        raise NaverBlocked(
            "rate_limited",
            "네이버가 요청을 잠시 제한했어요(HTTP 429). 40~60초 뒤에 다시 시도해 주세요.",
        )
    if resp.status_code in (403, 430, 503):
        with _COOLDOWN_LOCK:
            _COOLDOWN["until"] = time.time() + 20
        raise NaverBlocked(
            "blocked",
            f"네이버가 이 요청을 거절했어요(HTTP {resp.status_code}). 잠시 뒤 다시 시도해 주세요.",
        )
    if resp.status_code == 404:
        raise NaverBlocked("not_found", "요청한 플레이스/검색 페이지를 찾을 수 없어요(HTTP 404).")
    if resp.status_code != 200:
        raise NaverBlocked("upstream", f"네이버 응답 오류(HTTP {resp.status_code}). 잠시 후 다시 시도해 주세요.")

    raw = resp.content or b""
    # 응답 헤더 charset 이 없으면 UTF-8 로 읽는다(네이버 페이지는 UTF-8).
    enc = "utf-8"
    ctype = resp.headers.get("content-type", "") or ""
    m = re.search(r"charset=([\w-]+)", ctype, re.I)
    if m and m.group(1).lower() not in ("utf-8", "utf8"):
        enc = m.group(1)
    try:
        text = raw.decode(enc, errors="replace")
    except LookupError:
        text = raw.decode("utf-8", errors="replace")
    return text


# ---------------------------------------------------------------------------
# 응답 파싱: Apollo state / React Query streaming state
# ---------------------------------------------------------------------------


def _match_json_at(text: str, start: int) -> str:
    """text[start] == '{' 또는 '[' 인 JSON 블록을 중괄호 균형으로 잘라낸다."""
    depth = 0
    k = start
    instr = False
    esc = False
    quote = None
    while k < len(text):
        c = text[k]
        if instr:
            if esc:
                esc = False
            elif c == "\\":
                esc = True
            elif c == quote:
                instr = False
        else:
            if c in ("'", '"'):
                instr = True
                quote = c
            elif c in "{[":
                depth += 1
            elif c in "}]":
                depth -= 1
                if depth == 0:
                    break
        k += 1
    return text[start : k + 1]


def _extract_apollo_state(html_text: str) -> dict | None:
    i = html_text.find("window.__APOLLO_STATE__ = ")
    if i < 0:
        i = html_text.find("window.__APOLLO_STATE__=")
    if i < 0:
        return None
    j = html_text.find("{", i)
    if j < 0:
        return None
    blob = _match_json_at(html_text, j)
    try:
        return json.loads(blob)
    except Exception:
        return None


def _extract_rq_queries(html_text: str) -> list[dict]:
    out: list[dict] = []
    idx = 0
    marker = "window.__RQ_STREAMING_STATE__.push("
    while True:
        p = html_text.find(marker, idx)
        if p < 0:
            break
        j0 = p + len(marker)
        k = j0
        depth = 1
        instr = False
        esc = False
        quote = None
        while k < len(html_text):
            c = html_text[k]
            if instr:
                if esc:
                    esc = False
                elif c == "\\":
                    esc = True
                elif c == quote:
                    instr = False
            else:
                if c in ("'", '"'):
                    instr = True
                    quote = c
                elif c in "([{":
                    depth += 1
                elif c in ")]}":
                    depth -= 1
                    if depth == 0:
                        break
            k += 1
        chunk = html_text[j0:k]
        idx = k
        try:
            obj = json.loads(chunk)
        except Exception:
            continue
        for e in obj if isinstance(obj, list) else [obj]:
            if isinstance(e, dict):
                out.extend(e.get("queries") or [])
    return out


def _find_search_payload(html_text: str) -> dict | None:
    for q in _extract_rq_queries(html_text):
        try:
            data = q.get("state", {}).get("data")
        except Exception:
            continue
        if isinstance(data, dict) and isinstance(data.get("items"), list):
            return data
    return None


# ---------------------------------------------------------------------------
# 플레이스 상세 (pcmap.place.naver.com/place/<id>/home)
# ---------------------------------------------------------------------------


def _parse_place_html(html_text: str, pid: str) -> dict:
    ap = _extract_apollo_state(html_text)
    if not ap:
        raise NaverParseError("플레이스 페이지 구조를 해석하지 못했어요.")

    base = ap.get(f"PlaceDetailBase:{pid}")
    if not isinstance(base, dict):
        raise NaverNotFound("플레이스 정보를 찾지 못했어요(존재하지 않는 ID이거나 비공개 플레이스).")

    rq = ap.get("ROOT_QUERY") or {}
    pd: dict | None = None
    for _k, v in rq.items():
        if isinstance(v, dict) and v.get("__typename") == "PlaceDetail":
            pd = v
            break
    pd = pd or {}

    def ref_name(ref) -> dict | None:
        if isinstance(ref, dict) and "__ref" in ref:
            o = ap.get(ref["__ref"])
            return o if isinstance(o, dict) else None
        return None

    # 메뉴 — 미용(beautyMenus)과 일반 음식점·카페 등(placeMenus)을 모두 지원
    menus: list[dict] = []
    for grp in pd.get("beautyMenus") or []:
        gname = grp.get("name") or ""
        for it in grp.get("items") or []:
            m = ref_name(it) or {}
            if m:
                menus.append(
                    {
                        "group": gname,
                        "name": m.get("name") or "",
                        "price": m.get("price") or "",
                        "recommend": bool(m.get("recommend")),
                    }
                )
    def _menu_price(m: dict) -> str:
        pr = m.get("price")
        if isinstance(pr, dict):
            return str(pr.get("displayText") or "")
        return str(pr or "")

    if not menus:
        place_menus = pd.get("placeMenus") or {}
        for it in (place_menus.get("items") if isinstance(place_menus, dict) else None) or []:
            m = ref_name(it) or (it if isinstance(it, dict) and it.get("name") else {})
            if not m:
                continue
            menus.append(
                {
                    "group": m.get("group") or "",
                    "name": m.get("name") or "",
                    "price": _menu_price(m),
                    "recommend": bool(m.get("recommend")),
                }
            )
    else:
        for m in menus:
            if not isinstance(m.get("price"), str):
                m["price"] = str(m.get("price") or "")

    # 방문자 리뷰 통계 · 키워드 투표
    voted_keywords: list[dict] = []
    stats_review: dict = {}
    stats_ref = pd.get("visitorReviewStats")
    stats = ref_name(stats_ref) or ap.get(f"VisitorReviewStatsResult:{pid}") or {}
    if isinstance(stats, dict):
        rv = stats.get("review") or {}
        if isinstance(rv, dict):
            stats_review = {
                "avgRating": rv.get("avgRating"),
                "totalCount": rv.get("totalCount"),
                "imageReviewCount": rv.get("imageReviewCount"),
                "authorCount": rv.get("authorCount"),
            }
        vk = ((stats.get("analysis") or {}).get("votedKeyword") or {}).get("details") or []
        for d in vk:
            if not isinstance(d, dict):
                continue
            voted_keywords.append(
                {
                    "name": d.get("displayName") or "",
                    "count": int(d.get("count") or 0),
                }
            )
        voted_keywords.sort(key=lambda x: -x["count"])

    # 사진 구성
    photo_sources: dict[str, int] = {}
    photo_dates: list[str] = []
    for v in ap.values():
        if not isinstance(v, dict) or v.get("__typename") != "PlaceDetailTopPhotoItem":
            continue
        src = v.get("mediaSource") or "etc"
        photo_sources[src] = photo_sources.get(src, 0) + 1
        d = v.get("date")
        if d:
            photo_dates.append(str(d))

    # 정보 탭
    info_tab = pd.get("informationTab") or {}
    keyword_list = [str(k) for k in (info_tab.get("keywordList") or []) if str(k).strip()]
    facilities: list[str] = []
    for f in info_tab.get("facilities") or []:
        o = ref_name(f)
        if o and o.get("name"):
            facilities.append(str(o.get("name")))

    # 주차 · 테마 · 사진 수 (업종 공통)
    parking_info = info_tab.get("parkingInfo") or {}
    nearby_parking = info_tab.get("nearbyParking") or {}
    pet_info = info_tab.get("pet") or {}
    basic_parking = parking_info.get("basicParking") if isinstance(parking_info, dict) else None
    themes = [str(t) for t in (pd.get("themes") or []) if t]
    top_photos = pd.get("topPhotos") or {}
    try:
        photo_total = int(top_photos.get("total") or 0) if isinstance(top_photos, dict) else 0
    except (TypeError, ValueError):
        photo_total = 0
    review_photo_total = pd.get("visitorReviewMediasTotal")
    if not isinstance(review_photo_total, (int, float)):
        review_photo_total = None

    # 영업시간 요약
    hours_rows: list[dict] = []
    nb = pd.get("newBusinessHours") or []
    if nb and isinstance(nb[0], dict):
        for row in nb[0].get("businessHours") or []:
            bh = row.get("businessHours") or {}
            hours_rows.append(
                {
                    "day": row.get("day") or "",
                    "start": bh.get("start") or "",
                    "end": bh.get("end") or "",
                    "desc": row.get("description") or "",
                }
            )
    hours_summary = ""
    if hours_rows:
        pairs = {(r["start"], r["end"]) for r in hours_rows if r["start"] and r["end"]}
        if len(pairs) == 1:
            s, e = next(iter(pairs))
            hours_summary = f"매일 {s}~{e}" if len(hours_rows) >= 7 else f"{s}~{e}"
        else:
            hours_summary = " · ".join(f"{r['day']} {r['start']}~{r['end']}" for r in hours_rows[:7])

    # 블로그 리뷰(플레이스에 연결된 블로그 후기)
    fsas = pd.get("fsasReviews") or {}
    blog_reviews_total = fsas.get("total")
    blog_samples: list[dict] = []
    for ref in (fsas.get("items") or [])[:3]:
        o = ref_name(ref)
        if o:
            blog_samples.append(
                {
                    "title": o.get("title") or "",
                    "blogger": o.get("name") or "",
                    "url": o.get("url") or "",
                }
            )

    coupon = pd.get("hasCoupon") or {}
    feed = pd.get("hasFeed") or {}
    styles = pd.get("nailStyles") or {}
    booking = pd.get("naverBooking") or {}
    missing = base.get("missingInfo") or {}

    blog_id = ""
    nb_ref = base.get("naverBlog")
    if isinstance(nb_ref, dict) and isinstance(nb_ref.get("__ref"), str):
        blog_id = nb_ref["__ref"].split(":", 1)[-1]

    coord = base.get("coordinate") or {}
    data = {
        "id": pid,
        "name": base.get("name") or "",
        "category": base.get("category") or "",
        "roadAddress": base.get("roadAddress") or "",
        "address": base.get("address") or "",
        "tel": base.get("virtualPhone") or base.get("phone") or "",
        "lat": float(coord.get("y")) if coord.get("y") else None,
        "lng": float(coord.get("x")) if coord.get("x") else None,
        "visitorReviews": base.get("visitorReviewsTotal") or stats_review.get("totalCount") or 0,
        "visitorScore": base.get("visitorReviewsScore") or stats_review.get("avgRating"),
        "textReviews": base.get("visitorReviewsTextReviewTotal"),
        "blogReviews": blog_reviews_total if blog_reviews_total is not None else base.get("cafeBlogReviewsTotal"),
        "imageReviews": stats_review.get("imageReviewCount"),
        "reviewAuthors": stats_review.get("authorCount"),
        "votedKeywords": voted_keywords[:8],
        "keywordList": keyword_list,
        "description": pd.get("description") or "",
        "roadText": base.get("road") or "",
        "menus": menus,
        "couponCount": int(coupon.get("count") or 0),
        "feedExist": bool(feed.get("feedExist")),
        "blogExist": bool(feed.get("blogExist")),
        "stylesTotal": int(styles.get("stylesTotal") or 0),
        "photos": photo_sources,
        "photoDates": sorted(photo_dates, reverse=True)[:10],
        "missing": {
            "menuImage": bool(missing.get("isMenuImageMissing")),
            "bizHour": bool(missing.get("isBizHourMissing")),
            "accessor": bool(missing.get("isAccessorMissing")),
            "description": bool(missing.get("isDescriptionMissing")),
            "conveniences": bool(missing.get("isConveniencesMissing")),
        },
        "hoursSummary": hours_summary,
        "hours": hours_rows,
        "bookingUrl": booking.get("naverBookingUrl") or "",
        "blogId": blog_id,
        "facilities": facilities,
        "conveniences": list(base.get("conveniences") or []),
        "paymentInfo": list(base.get("paymentInfo") or []),
        "themes": themes,
        "parkingText": (parking_info.get("description") or "") if isinstance(parking_info, dict) else "",
        "parkingFree": bool(isinstance(basic_parking, dict) and basic_parking.get("isFree")),
        "hasBasicParking": isinstance(basic_parking, dict),
        "nearbyParking": bool(isinstance(nearby_parking, dict) and (nearby_parking.get("isAvailable") or nearby_parking.get("placeIds"))),
        "petAllowed": bool(isinstance(pet_info, dict) and pet_info.get("isAllowed")),
        "photoTotal": photo_total,
        "reviewPhotoTotal": int(review_photo_total) if review_photo_total is not None else None,
        "blogSamples": blog_samples,
        "placeUrl": f"https://pcmap.place.naver.com/place/{pid}/home",
        "reviewUrl": f"https://pcmap.place.naver.com/place/{pid}/review",
        "feedUrl": f"https://pcmap.place.naver.com/place/{pid}/feed",
    }
    return data


def fetch_place(pid: str, force: bool = False) -> dict:
    pid = _clean_id(pid)
    if not pid:
        raise ValueError("플레이스 ID가 필요합니다.")
    ttl = PLACE_TTL_OURS if pid == OUR_PLACE_ID else PLACE_TTL_OTHER
    key = f"place:{pid}"
    if not force:
        c = _cache_get(key, ttl)
        if c:
            envelope = dict(c)
            envelope["cached"] = True
            envelope["age_s"] = int(time.time()) - int(envelope.get("_ts") or time.time())
            envelope["age_label"] = _age_label(int(envelope.get("_ts") or time.time()))
            return envelope

    url = f"https://pcmap.place.naver.com/place/{pid}/home"
    html_text = _naver_get(url, ua=UA_DESKTOP, referer="https://pcmap.place.naver.com/")
    data = _parse_place_html(html_text, pid)
    envelope = {
        "ok": True,
        "fetched_at": _iso(),
        "_ts": int(time.time()),
        "data": data,
    }
    _cache_set(key, envelope)
    envelope["cached"] = False
    envelope["age_s"] = 0
    envelope["age_label"] = "방금 전"
    return envelope


# ---------------------------------------------------------------------------
# 소식 · 블로그 글 (pcmap.place.naver.com/place/<id>/feed)
# ---------------------------------------------------------------------------


def _parse_feed_html(html_text: str) -> dict:
    ap = _extract_apollo_state(html_text)
    if not ap:
        raise NaverParseError("소식 페이지 구조를 해석하지 못했어요.")
    feeds: list[dict] = []
    for v in ap.values():
        if not isinstance(v, dict) or v.get("__typename") != "Feed":
            continue
        cs = str(v.get("createdString") or "")
        date = f"{cs[0:4]}-{cs[4:6]}-{cs[6:8]}" if len(cs) == 8 else ""
        media = v.get("media") or []
        is_video = any(isinstance(m, dict) and m.get("mediaType") == "VIDEO" for m in media)
        feeds.append(
            {
                "type": v.get("type") or "FEED",
                "title": (v.get("title") or "").strip(),
                "date": date,
                "category": v.get("category") or "",
                "pinned": bool(v.get("isPinned")),
                "video": is_video,
                "blogId": v.get("blogId") or "",
                "desc": (v.get("desc") or "")[:300],
            }
        )
    feeds.sort(key=lambda f: (f["date"] or ""), reverse=True)

    place_feeds = [f for f in feeds if f["type"] == "FEED"]
    blog_posts = [f for f in feeds if f["type"] != "FEED"]

    today = _kst_now().date()
    latest_date = ""
    latest_days = None
    recent7 = 0
    recent30 = 0
    for f in place_feeds:
        if f["date"] and (not latest_date or f["date"] > latest_date):
            latest_date = f["date"]
    if latest_date:
        try:
            d = dt.date.fromisoformat(latest_date)
            latest_days = (today - d).days
        except ValueError:
            latest_days = None
    for f in place_feeds:
        if not f["date"]:
            continue
        try:
            d = dt.date.fromisoformat(f["date"])
        except ValueError:
            continue
        age = (today - d).days
        if 0 <= age <= 7:
            recent7 += 1
        if 0 <= age <= 30:
            recent30 += 1

    has_more = False
    for q in _extract_rq_queries(html_text):
        try:
            d = q.get("state", {}).get("data")
        except Exception:
            continue
        if isinstance(d, dict) and d.get("__typename") == "FeedsResult":
            has_more = bool(d.get("hasMore"))
            break

    return {
        "latestFeedDate": latest_date,
        "latestFeedDaysAgo": latest_days,
        "recent7d": recent7,
        "recent30d": recent30,
        "feedCount": len(place_feeds),
        "blogPostCount": len(blog_posts),
        "hasMore": has_more,
        "feeds": place_feeds[:15],
        "blogPosts": blog_posts[:10],
    }


def fetch_feeds(pid: str, force: bool = False) -> dict:
    pid = _clean_id(pid)
    if not pid:
        raise ValueError("플레이스 ID가 필요합니다.")
    key = f"feed:{pid}"
    if not force:
        c = _cache_get(key, FEED_TTL)
        if c:
            envelope = dict(c)
            envelope["cached"] = True
            envelope["age_s"] = int(time.time()) - int(envelope.get("_ts") or time.time())
            envelope["age_label"] = _age_label(int(envelope.get("_ts") or time.time()))
            return envelope

    url = f"https://pcmap.place.naver.com/place/{pid}/feed"
    html_text = _naver_get(url, ua=UA_DESKTOP, referer="https://pcmap.place.naver.com/")
    data = _parse_feed_html(html_text)
    envelope = {"ok": True, "fetched_at": _iso(), "_ts": int(time.time()), "data": data}
    _cache_set(key, envelope)
    envelope["cached"] = False
    envelope["age_s"] = 0
    envelope["age_label"] = "방금 전"
    return envelope


# ---------------------------------------------------------------------------
# 키워드 순위 (m.map.naver.com 모바일 지도 검색 결과)
# ---------------------------------------------------------------------------


def _parse_rank_payload(payload: dict, keyword: str, place_id: str = OUR_PLACE_ID) -> dict:
    items = payload.get("items") or []
    total = payload.get("totalCount")
    page_info = payload.get("pageInfo") or {}
    top: list[dict] = []
    our_rank = None
    for i, it in enumerate(items):
        if not isinstance(it, dict):
            continue
        pid = str(it.get("id") or "")
        is_us = pid == place_id
        if is_us and our_rank is None:
            our_rank = i + 1
        if i < 12:
            top.append(
                {
                    "rank": i + 1,
                    "id": pid,
                    "name": it.get("name") or "",
                    "category": it.get("category") or "",
                    "roadAddress": it.get("roadAddress") or it.get("address") or "",
                    "tel": it.get("tel") or it.get("virtualTel") or "",
                    "coupon": bool(it.get("couponUrl")),
                    "reservation": bool(it.get("reservationUrl")),
                    "hasMenu": bool(it.get("hasMenuInfo")),
                    "isUs": is_us,
                }
            )
    competitors = [t for t in top if not t["isUs"]][:5]
    scanned = len(items)
    # '상위 75곳 밖' 상태를 더 분명하게 나눈다.
    # - 검색 결과 전체(<=75곳)를 다 봤는데 없으면: 전체 N곳에 없음
    # - 전체가 75곳보다 많은데 1페이지에 없으면: 상위 75곳 밖
    # - 검색 결과 0곳: 검색 결과 없음
    total_int = int(total) if isinstance(total, (int, float)) else None
    if our_rank is not None:
        rank_label = f"{our_rank}위"
        out_reason = ""
    elif total_int == 0 or scanned == 0:
        rank_label = "검색 결과 없음"
        out_reason = "이 키워드로 네이버 지도 검색 결과가 없어요."
    elif total_int is not None and total_int <= scanned:
        rank_label = f"전체 {total_int}곳에 없음"
        out_reason = f"검색 결과 전체 {total_int}곳을 확인했지만 우리 매장이 없어요. 키워드를 바꿔 보세요."
    else:
        rank_label = f"상위 {scanned}곳 밖"
        out_reason = (
            f"검색 결과 전체 {total_int}곳 중 1페이지 상위 {scanned}곳 안에 없어요. "
            f"{SCAN_LIMIT_NOTE}"
            if total_int is not None
            else f"1페이지 상위 {scanned}곳 안에 없어요. {SCAN_LIMIT_NOTE}"
        )
    return {
        "keyword": keyword,
        "placeId": place_id,
        "found": our_rank is not None,
        "rank": our_rank,
        "rankLabel": rank_label,
        "outReason": out_reason,
        "totalCount": total,
        "scanned": scanned,
        "maxScan": scanned,
        "scanLimit": SCAN_LIMIT,
        "hasNextPage": bool(page_info.get("hasNextPage")),
        "scope": f"네이버 지도 모바일 검색 1페이지 상위 {scanned}곳 기준"
        + (f" (검색 결과 전체 {total_int}곳)" if total_int is not None else ""),
        "top": top,
        "competitors": competitors,
    }


def fetch_rank(keyword: str, place_id: str = OUR_PLACE_ID, force: bool = False) -> dict:
    kw = _clean_keyword(keyword)
    if not kw:
        raise ValueError("키워드를 입력해 주세요.")
    pid = _clean_id(place_id) or OUR_PLACE_ID
    key = f"rank:{pid}:{kw}"
    if not force:
        c = _cache_get(key, RANK_TTL)
        if c:
            envelope = dict(c)
            envelope["cached"] = True
            envelope["age_s"] = int(time.time()) - int(envelope.get("_ts") or time.time())
            envelope["age_label"] = _age_label(int(envelope.get("_ts") or time.time()))
            return envelope

    url = (
        "https://m.map.naver.com/search2/search.naver?query="
        + urllib.parse.quote(kw)
        + "&sm=hty&style=v5"
    )
    html_text = _naver_get(url, ua=UA_MOBILE, referer="https://m.map.naver.com/")
    payload = _find_search_payload(html_text)
    if payload is None:
        # 결과 없음(0건) 페이지인지, 캡차·구조 변경인지 구분
        compact = html_text.replace(" ", "")
        if "totalCount" in compact and '"items":[]' in compact:
            payload = {"items": [], "totalCount": 0, "pageInfo": {}}
        elif "ncaptcha" in html_text and '"items"' not in compact:
            raise NaverBlocked(
                "captcha", "네이버가 자동 조회 확인을 요구했어요. 잠시 뒤 다시 시도해 주세요."
            )
        else:
            raise NaverParseError("검색 결과 구조를 해석하지 못했어요.")
    data = _parse_rank_payload(payload, kw, pid)
    envelope = {"ok": True, "fetched_at": _iso(), "_ts": int(time.time()), "data": data}
    _cache_set(key, envelope)
    envelope["cached"] = False
    envelope["age_s"] = 0
    envelope["age_label"] = "방금 전"
    return envelope


# ---------------------------------------------------------------------------
# 매장명 검색 (m.map.naver.com 모바일 지도 검색 결과 목록)
# ---------------------------------------------------------------------------


def search_places(query: str, force: bool = False) -> dict:
    q = _clean_keyword(query)
    if not q:
        raise ValueError("검색어를 입력해 주세요.")
    key = f"search:{q.lower()}"
    if not force:
        c = _cache_get(key, 600)
        if c:
            envelope = dict(c)
            envelope["cached"] = True
            envelope["age_s"] = int(time.time()) - int(envelope.get("_ts") or time.time())
            envelope["age_label"] = _age_label(int(envelope.get("_ts") or time.time()))
            return envelope

    url = (
        "https://m.map.naver.com/search2/search.naver?query="
        + urllib.parse.quote(q)
        + "&sm=hty&style=v5"
    )
    html_text = _naver_get(url, ua=UA_MOBILE, referer="https://m.map.naver.com/")
    payload = _find_search_payload(html_text)
    if payload is None:
        compact = html_text.replace(" ", "")
        if "totalCount" in compact and '"items":[]' in compact:
            payload = {"items": [], "totalCount": 0}
        elif "ncaptcha" in html_text and '"items"' not in compact:
            raise NaverBlocked("captcha", "네이버가 자동 조회 확인을 요구했어요. 잠시 뒤 다시 시도해 주세요.")
        else:
            raise NaverParseError("검색 결과 구조를 해석하지 못했어요.")

    items: list[dict] = []
    for it in (payload.get("items") or [])[:15]:
        if not isinstance(it, dict):
            continue
        pid = str(it.get("id") or "")
        if not pid:
            continue
        items.append(
            {
                "id": pid,
                "name": it.get("name") or "",
                "category": it.get("category") or "",
                "roadAddress": it.get("roadAddress") or it.get("address") or "",
                "address": it.get("address") or "",
                "tel": it.get("tel") or it.get("virtualTel") or "",
                "coupon": bool(it.get("couponUrl")),
                "reservation": bool(it.get("reservationUrl")),
                "hasMenu": bool(it.get("hasMenuInfo")),
                "isDefault": pid == OUR_PLACE_ID,
            }
        )
    total = payload.get("totalCount")
    data = {
        "query": q,
        "totalCount": int(total) if isinstance(total, (int, float)) else None,
        "items": items,
        "scope": f"네이버 지도 모바일 검색 상위 {len(items)}곳",
    }
    envelope = {"ok": True, "fetched_at": _iso(), "_ts": int(time.time()), "data": data}
    _cache_set(key, envelope)
    envelope["cached"] = False
    envelope["age_s"] = 0
    envelope["age_label"] = "방금 전"
    return envelope


# ---------------------------------------------------------------------------
# API 라우트
# ---------------------------------------------------------------------------


def _blocked_response(exc: NaverBlocked):
    status = 429 if exc.code == "rate_limited" else (404 if exc.code == "not_found" else 502)
    return (
        jsonify(
            ok=False,
            blocked=True,
            code=exc.code,
            error=exc.message,
            checked_at=_iso(),
        ),
        status,
    )


@app.get("/api/health")
def api_health():
    return jsonify(
        ok=True,
        service="greennail-place-radar",
        store=OUR_PLACE_NAME,
        placeId=OUR_PLACE_ID,
        time=_iso(),
    )


@app.get("/api/config")
def api_config():
    return jsonify(
        ok=True,
        defaultPlaceId=OUR_PLACE_ID,
        defaultPlaceName=OUR_PLACE_NAME,
        scanLimit=SCAN_LIMIT,
        scanLimitNote=SCAN_LIMIT_NOTE,
        defaultPlaceUrl=f"https://pcmap.place.naver.com/place/{OUR_PLACE_ID}/home",
        naverMapUrl=f"https://m.map.naver.com/search2/search.naver?query={urllib.parse.quote(OUR_PLACE_NAME)}&sm=hty&style=v5",
        time=_iso(),
    )


@app.get("/api/search")
def api_search():
    if _rate_limited("search", 20):
        return _rate_response()
    q = request.args.get("q", "")
    force = request.args.get("force") == "1"
    try:
        env = search_places(q, force)
        return jsonify(env)
    except NaverBlocked as exc:
        return _blocked_response(exc)
    except NaverParseError as exc:
        return jsonify(ok=False, blocked=False, code="parse", error=str(exc), checked_at=_iso()), 502
    except ValueError as exc:
        return jsonify(ok=False, error=str(exc)), 400


def _place_id_from_request() -> tuple[str, str | None]:
    """요청의 url / id 파라미터에서 플레이스 ID를 뽑는다. (pid, error_message)"""
    raw_url = request.args.get("url")
    if raw_url is not None and str(raw_url).strip():
        pid = _extract_place_id(raw_url)
        if not pid:
            return "", "URL에서 네이버 플레이스 ID를 찾지 못했어요. place/숫자 형태의 주소나 숫자 ID를 입력해 주세요."
        return pid, None
    raw_id = request.args.get("id")
    if raw_id is not None and str(raw_id).strip():
        pid = _extract_place_id(raw_id)
        return (pid or ""), (None if pid else "플레이스 ID를 확인할 수 없어요.")
    return OUR_PLACE_ID, None


@app.get("/api/place")
def api_place():
    if _rate_limited("place", 40):
        return _rate_response()
    pid, err = _place_id_from_request()
    if err:
        return jsonify(ok=False, error=err), 400
    force = request.args.get("force") == "1"
    try:
        env = fetch_place(pid, force)
        return jsonify(env)
    except NaverBlocked as exc:
        return _blocked_response(exc)
    except NaverNotFound as exc:
        return jsonify(ok=False, blocked=False, code="not_found", error=str(exc), checked_at=_iso()), 404
    except NaverParseError as exc:
        return jsonify(ok=False, blocked=False, code="parse", error=str(exc), checked_at=_iso()), 502
    except ValueError as exc:
        return jsonify(ok=False, error=str(exc)), 400


@app.get("/api/feeds")
def api_feeds():
    if _rate_limited("feeds", 30):
        return _rate_response()
    pid, err = _place_id_from_request()
    if err:
        return jsonify(ok=False, error=err), 400
    force = request.args.get("force") == "1"
    try:
        env = fetch_feeds(pid, force)
        return jsonify(env)
    except NaverBlocked as exc:
        return _blocked_response(exc)
    except NaverNotFound as exc:
        return jsonify(ok=False, blocked=False, code="not_found", error=str(exc), checked_at=_iso()), 404
    except NaverParseError as exc:
        return jsonify(ok=False, blocked=False, code="parse", error=str(exc), checked_at=_iso()), 502
    except ValueError as exc:
        return jsonify(ok=False, error=str(exc)), 400


@app.get("/api/rank")
def api_rank():
    if _rate_limited("rank", 40):
        return _rate_response()
    kw = request.args.get("keyword", "")
    pid, err = _place_id_from_request()
    if err:
        return jsonify(ok=False, error=err), 400
    force = request.args.get("force") == "1"
    try:
        env = fetch_rank(kw, pid, force)
        return jsonify(env)
    except NaverBlocked as exc:
        # 차단 시 이전 기록이 있으면 참고용으로 함께 돌려준다(현재 순위로 쓰지 말 것!)
        prev = None
        try:
            peek = _cache_peek(f"rank:{pid}:{_clean_keyword(kw)}")
            if peek:
                prev = {
                    "fetched_at": peek["value"].get("fetched_at"),
                    "data": peek["value"].get("data"),
                }
        except Exception:
            prev = None
        resp, status = _blocked_response(exc)
        if prev:
            payload = resp.get_json()
            payload["previous"] = prev
            return jsonify(payload), status
        return resp, status
    except NaverParseError as exc:
        return jsonify(ok=False, blocked=False, code="parse", error=str(exc), checked_at=_iso()), 502
    except ValueError as exc:
        return jsonify(ok=False, error=str(exc)), 400


# ---------------------------------------------------------------------------
# 정적 파일 서빙 (Render · 로컬 gunicorn 용 / Vercel 은 public/ 을 직접 서빙)
# ---------------------------------------------------------------------------


@app.get("/")
def page_index():
    return send_from_directory(PUBLIC_DIR, "index.html", max_age=0)


@app.get("/about")
def page_about():
    return send_from_directory(PUBLIC_DIR, "about.html", max_age=0)


@app.get("/privacy")
def page_privacy():
    return send_from_directory(PUBLIC_DIR, "privacy.html", max_age=0)


@app.get("/terms")
def page_terms():
    return send_from_directory(PUBLIC_DIR, "terms.html", max_age=0)


@app.get("/<path:filename>")
def page_static(filename: str):
    return send_from_directory(PUBLIC_DIR, filename, max_age=3600)


@app.after_request
def _security_headers(resp):
    resp.headers.setdefault("X-Content-Type-Options", "nosniff")
    resp.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
    resp.headers.setdefault("X-Frame-Options", "SAMEORIGIN")
    return resp


@app.errorhandler(404)
def _not_found(_err):
    if request.path.startswith("/api/"):
        return jsonify(ok=False, error="요청한 API 경로를 찾을 수 없습니다."), 404
    return (
        '<!doctype html><html lang="ko"><head><meta charset="utf-8">'
        '<meta name="viewport" content="width=device-width,initial-scale=1">'
        "<title>페이지를 찾을 수 없습니다 · 그린네일 플레이스 레이더</title></head>"
        '<body style="font-family:system-ui,sans-serif;background:#F3F6FB;color:#0F172A;'
        'display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0">'
        '<div style="text-align:center;padding:24px"><h1 style="font-size:20px">페이지를 찾을 수 없습니다</h1>'
        '<p style="color:#526075;font-size:14px">주소를 다시 확인하거나 '
        '<a href="/" style="color:#2563EB">홈으로 돌아가기</a></p></div></body></html>',
        404,
    )


if __name__ == "__main__":
    app.run(host="127.0.0.1", port=int(os.environ.get("PORT", "5000")), debug=False)
