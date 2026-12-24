/* 그린네일 플레이스 레이더 — app.js (프레임워크 없음, 바닐라 JS) */
(() => {
  "use strict";

  // ---------------------------------------------------------------------------
  // 기본 정보
  // ---------------------------------------------------------------------------
  const STORE = {
    id: "1918544219",
    name: "그린네일 금천점",
    road: "서울 금천구 독산로74길 6 1층 (독산동 1020-3)",
    hours: "매일 10:00~21:00",
    tel: "0507-1354-2861",
    placeUrl: "https://pcmap.place.naver.com/place/1918544219/home",
    reviewUrl: "https://pcmap.place.naver.com/place/1918544219/review",
    feedUrl: "https://pcmap.place.naver.com/place/1918544219/feed",
    bookingUrl: "https://m.booking.naver.com/booking/13/bizes/1373040",
  };

  // 핵심 추적 키워드 — 2026-12-24 실측에서 1페이지(상위 75곳) 안에 노출이 확인된 지역+시술 조합.
  // 독산동 네일 9위 · 금천구 네일 19위 · 독산역 네일 35위 · 시흥동 네일 50위
  // (띄어쓰기는 네이버가 같게 처리해 '독산동네일'도 9위로 같은 결과 — 실측 확인)
  const DEFAULT_KEYWORDS = ["독산동 네일", "금천구 네일", "독산역 네일", "시흥동 네일"];

  // 이전 버전의 기본 7개(상위 75곳 밖 4개 포함) — 쓰던 브라우저는 새 기본값으로 옮긴다.
  const LEGACY_DEFAULT_KEYWORDS = [
    "독산동 네일",
    "독산동 젤네일",
    "금천구 네일",
    "금천구 젤네일",
    "독산역 네일",
    "가산 네일",
    "금천구 웨딩네일",
  ];

  // 목표(롱테일) 키워드 — 기본 점검 목록에는 넣지 않고 별도 그룹으로 안내한다.
  const GOAL_KEYWORDS = [
    { kw: "독산동 젤네일", note: "시술 키워드 확장 1순위" },
    { kw: "금천구 젤네일", note: "금천구 전체 검색 · 경쟁 넓음" },
    { kw: "가산 네일", note: "인접 업무지구 · 경쟁 넓음" },
    { kw: "금천구 웨딩네일", note: "웨딩 시즌 롱테일" },
    { kw: "독산역 젤네일", note: "역세권+시술 조합" },
    { kw: "독산동 속눈썹펌", note: "속눈썹 연장 운영과 연결" },
  ];

  // 네이버 지도 모바일 검색은 1페이지 상위 75곳까지만 공개 (2026-12-24 실측: page=2·start=76·pageNo=2 모두 같은 1페이지)
  const SCAN_LIMIT = 75;

  const LS = {
    keywords: "gnpr_keywords_v1",
    rankHistory: "gnpr_rank_history_v1",
    lastRank: "gnpr_last_rank_v1",
    reviewHistory: "gnpr_review_history_v1",
    seoChecklist: "gnpr_seo_checklist_v1",
    replyChecklist: "gnpr_reply_checklist_v1",
    adsRecords: "gnpr_ads_records_v1",
    adsChecklist: "gnpr_ads_checklist_v1",
    placeLast: "gnpr_place_last_v1",
    feedsLast: "gnpr_feeds_last_v1",
  };

  // ---------------------------------------------------------------------------
  // 유틸
  // ---------------------------------------------------------------------------
  const $ = (id) => document.getElementById(id);
  const esc = (s) =>
    String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const num = (v) => {
    let s = String(v == null ? "" : v).trim().replace(/,/g, "");
    if (!s) return null;
    s = s.replace(/[^\d.-]/g, "");
    if (!s || s === "-" || s === "." || s === "-.") return null;
    const n = Number(s);
    return Number.isFinite(n) ? n : null;
  };
  const fmtInt = (n) => (n == null || !Number.isFinite(Number(n)) ? "–" : Number(n).toLocaleString("ko-KR"));
  const fmtWon = (n) => (n == null || !Number.isFinite(Number(n)) ? "–" : Math.round(Number(n)).toLocaleString("ko-KR") + "원");

  function storageGet(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      if (raw == null) return fallback;
      return JSON.parse(raw);
    } catch (e) {
      return fallback;
    }
  }
  function storageSet(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch (e) {
      return false;
    }
  }

  function kstParts(ts) {
    const p = {};
    try {
      new Intl.DateTimeFormat("ko-KR", {
        timeZone: "Asia/Seoul",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      })
        .formatToParts(new Date(ts))
        .forEach((x) => {
          p[x.type] = x.value;
        });
    } catch (e) {
      const d = new Date(ts);
      p.year = String(d.getFullYear());
      p.month = String(d.getMonth() + 1).padStart(2, "0");
      p.day = String(d.getDate()).padStart(2, "0");
      p.hour = String(d.getHours()).padStart(2, "0");
      p.minute = String(d.getMinutes()).padStart(2, "0");
    }
    return p;
  }
  function fmtShort(ts) {
    const p = kstParts(ts);
    return `${p.month}.${p.day} ${p.hour}:${p.minute}`;
  }
  function fmtFull(ts) {
    const p = kstParts(ts);
    return `${p.year}.${p.month}.${p.day} ${p.hour}:${p.minute}`;
  }
  function fmtDateStr(s) {
    if (!s) return "–";
    const m = String(s).match(/^(\d{4})-(\d{2})-(\d{2})/);
    return m ? `${m[1]}.${m[2]}.${m[3]}` : String(s);
  }
  function isoDateToday() {
    const p = kstParts(Date.now());
    return `${p.year}-${p.month}-${p.day}`;
  }
  function daysBetween(dateStr, nowTs) {
    const m = String(dateStr || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!m) return null;
    const d0 = Date.UTC(+m[1], +m[2] - 1, +m[3]);
    const p = kstParts(nowTs || Date.now());
    const d1 = Date.UTC(+p.year, +p.month - 1, +p.day);
    return Math.round((d1 - d0) / 86400000);
  }
  function haversineM(lat1, lng1, lat2, lng2) {
    if ([lat1, lng1, lat2, lng2].some((v) => v == null || !Number.isFinite(Number(v)))) return null;
    const R = 6371000;
    const toRad = (d) => (Number(d) * Math.PI) / 180;
    const dLat = toRad(lat2 - lat1);
    const dLng = toRad(lng2 - lng1);
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
    return Math.round(2 * R * Math.asin(Math.sqrt(a)));
  }

  let toastTimer = null;
  function showToast(msg) {
    const t = $("toast");
    if (!t) return;
    t.textContent = msg;
    t.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove("show"), 1900);
  }

  async function copyText(text, btn) {
    let ok = false;
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        ok = true;
      }
    } catch (e) {
      ok = false;
    }
    if (!ok) {
      try {
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.setAttribute("readonly", "");
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        ok = document.execCommand("copy");
        document.body.removeChild(ta);
      } catch (e) {
        ok = false;
      }
    }
    if (ok) {
      showToast("복사했어요 · 붙여넣기(Ctrl+V)로 사용하세요");
      if (btn) {
        const old = btn.textContent;
        btn.classList.add("copied");
        btn.textContent = "✓ 복사됨";
        setTimeout(() => {
          btn.classList.remove("copied");
          btn.textContent = old;
        }, 1500);
      }
    } else {
      showToast("복사가 막혔어요. 문구를 길게 눌러 직접 선택해 주세요.");
    }
    return ok;
  }

  async function apiGet(path) {
    try {
      const res = await fetch(path, { headers: { Accept: "application/json" }, cache: "no-store" });
      let j = null;
      try {
        j = await res.json();
      } catch (e) {
        j = null;
      }
      if (!j || typeof j !== "object") j = { ok: false, blocked: false, code: "parse", error: "응답을 해석하지 못했어요. 잠시 후 다시 시도해 주세요." };
      j._status = res.status;
      return j;
    } catch (e) {
      return { ok: false, blocked: false, code: "network", error: "서버에 연결하지 못했어요. 잠시 후 다시 시도해 주세요.", _status: 0 };
    }
  }

  // ---------------------------------------------------------------------------
  // 상태
  // ---------------------------------------------------------------------------
  const state = {
    place: null,
    placeMeta: { loaded: false, error: null, fromLast: false, lastTs: null },
    feeds: null,
    feedsMeta: { loaded: false, error: null, fromLast: false, lastTs: null },
    keywords: [],
    ranks: {}, // kw -> {status:'idle'|'loading'|'ok'|'error', data, error, checkedAt: ts, cached, age_label}
    checkingAll: false,
    compete: { kw: null, loading: false, competitors: {}, ranAt: null },
    diagnosis: null,
    seoCopyTexts: {},
  };

  // ---------------------------------------------------------------------------
  // 키워드 · 히스토리
  // ---------------------------------------------------------------------------
  function sameKeywordList(a, b) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    const sa = a.slice().sort();
    const sb = b.slice().sort();
    return sa.every((v, i) => v === sb[i]);
  }
  function loadKeywords() {
    const saved = storageGet(LS.keywords, null);
    const list = Array.isArray(saved) ? saved.filter((k) => typeof k === "string" && k.trim()) : null;
    if (list && sameKeywordList(list, LEGACY_DEFAULT_KEYWORDS)) {
      // 이전 기본 7개를 그대로 쓰던 브라우저만 새 핵심 기본값으로 옮긴다(직접 편집한 목록은 유지).
      state.keywords = DEFAULT_KEYWORDS.slice();
      saveKeywords();
      return;
    }
    state.keywords = list && list.length ? list.slice(0, 20) : DEFAULT_KEYWORDS.slice();
  }
  function saveKeywords() {
    storageSet(LS.keywords, state.keywords);
  }
  function isDefaultKeyword(k) {
    return DEFAULT_KEYWORDS.includes(k);
  }
  function renderGoalChips() {
    const box = $("goalChips");
    if (!box) return;
    box.innerHTML = GOAL_KEYWORDS.map((g) => {
      const added = state.keywords.includes(g.kw);
      return `<button type="button" class="goal-chip${added ? " added" : ""}" data-add-goal="${esc(g.kw)}" title="${esc(g.note)}" ${added ? "disabled" : ""}>${added ? "✓ " : "+ "}${esc(g.kw)}<span>${esc(g.note)}</span></button>`;
    }).join("");
    box.querySelectorAll("[data-add-goal]").forEach((b) => {
      b.addEventListener("click", () => addKeyword(b.getAttribute("data-add-goal")));
    });
  }
  function renderKwChips() {
    const box = $("kwChips");
    if (!box) return;
    box.innerHTML = state.keywords
      .map((k) => {
        const custom = !isDefaultKeyword(k);
        return `<span class="kw-chip ${custom ? "custom" : ""}">${esc(k)}${
          custom ? `<button type="button" class="x" data-remove-kw="${esc(k)}" aria-label="${esc(k)} 삭제">×</button>` : ""
        }</span>`;
      })
      .join("");
    box.querySelectorAll("[data-remove-kw]").forEach((b) => {
      b.addEventListener("click", () => {
        const kw = b.getAttribute("data-remove-kw");
        state.keywords = state.keywords.filter((k) => k !== kw);
        saveKeywords();
        renderKwChips();
        renderRankTable();
        renderHistSelect();
        renderCompeteSelect();
      });
    });
    renderGoalChips();
  }

  function addKeyword(raw) {
    const kw = String(raw || "").replace(/\s+/g, " ").trim().slice(0, 40);
    if (!kw) return;
    if (state.keywords.includes(kw)) {
      showToast("이미 목록에 있는 키워드예요");
      return;
    }
    if (state.keywords.length >= 20) {
      showToast("키워드는 최대 20개까지 추가할 수 있어요");
      return;
    }
    state.keywords.push(kw);
    saveKeywords();
    renderKwChips();
    renderRankTable();
    renderHistSelect();
    renderCompeteSelect();
    showToast(`‘${kw}’ 키워드를 추가했어요`);
    const goal = GOAL_KEYWORDS.find((g) => g.kw === kw);
    if (goal) showToast(`목표 키워드 ‘${kw}’를 추적 목록에 추가했어요`);
  }

  function getHistory() {
    const h = storageGet(LS.rankHistory, {});
    return h && typeof h === "object" ? h : {};
  }
  function getLastRankMap() {
    const h = storageGet(LS.lastRank, {});
    return h && typeof h === "object" ? h : {};
  }
  function pushHistory(kw, entry) {
    const h = getHistory();
    const arr = Array.isArray(h[kw]) ? h[kw] : [];
    // 히스토리에는 가벼운 요약만 저장한다(용량 절약)
    arr.push({ ts: entry.ts, rank: entry.rank, found: !!entry.found, label: entry.label || "", total: entry.total != null ? entry.total : null, scanned: entry.scanned != null ? entry.scanned : null });
    h[kw] = arr.slice(-40);
    storageSet(LS.rankHistory, h);
    if (entry.data) {
      const last = getLastRankMap();
      last[kw] = { ts: entry.ts, data: entry.data };
      storageSet(LS.lastRank, last);
    }
  }
  function historyFor(kw) {
    const h = getHistory();
    return Array.isArray(h[kw]) ? h[kw] : [];
  }

  // ---------------------------------------------------------------------------
  // 플레이스 · 소식 불러오기
  // ---------------------------------------------------------------------------
  function setDataBadge(text, cls) {
    const b = $("dataStatusBadge");
    if (!b) return;
    b.textContent = text;
    b.className = "h-badge" + (cls ? " " + cls : "");
  }

  async function loadPlace(force) {
    setDataBadge("불러오는 중…", "");
    const btn = $("refreshPlaceBtn");
    if (btn) btn.disabled = true;
    const j = await apiGet(`/api/place?id=${STORE.id}${force ? "&force=1" : ""}`);
    if (btn) btn.disabled = false;
    if (j.ok) {
      state.place = j.data;
      state.placeMeta = { loaded: true, error: null, fromLast: false, lastTs: Date.now() };
      storageSet(LS.placeLast, { ts: Date.now(), fetched_at: j.fetched_at, data: j.data });
      setDataBadge(j.cached ? `캐시 기준 · ${j.age_label || "방금 전"}` : "실시간 조회 완료", "");
      $("heroError").classList.add("hidden");
      maybePushReviewSnapshot(j.data);
      renderAllFromPlace();
      return true;
    }
    const last = storageGet(LS.placeLast, null);
    state.placeMeta = { loaded: !!last, error: j.error || "플레이스 정보를 불러오지 못했어요.", fromLast: true, lastTs: last ? last.ts : null };
    if (last && last.data) {
      state.place = last.data;
      setDataBadge(`조회 제한/실패 · 이전 기록 ${fmtShort(last.ts)} 기준`, "bad");
    } else {
      state.place = null;
      setDataBadge("조회 제한/실패", "bad");
    }
    const errBox = $("heroError");
    errBox.textContent = `${j.error || "조회에 실패했어요."}${last ? ` 아래 수치는 이전 기록(${fmtFull(last.ts)})이며 현재 값이 아닙니다.` : ""}`;
    errBox.classList.remove("hidden");
    renderAllFromPlace();
    return false;
  }

  async function loadFeeds(force) {
    const j = await apiGet(`/api/feeds?id=${STORE.id}${force ? "&force=1" : ""}`);
    if (j.ok) {
      state.feeds = j.data;
      state.feedsMeta = { loaded: true, error: null, fromLast: false, lastTs: Date.now() };
      storageSet(LS.feedsLast, { ts: Date.now(), fetched_at: j.fetched_at, data: j.data });
      return true;
    }
    const last = storageGet(LS.feedsLast, null);
    state.feedsMeta = { loaded: !!last, error: j.error || "소식 정보를 불러오지 못했어요.", fromLast: true, lastTs: last ? last.ts : null };
    if (last && last.data) state.feeds = last.data;
    return false;
  }

  function renderAllFromPlace() {
    renderHero();
    renderSeo();
    renderHelper();
    renderAdsDiag();
    renderAdsCharts();
    renderCompeteTable();
  }

  // ---------------------------------------------------------------------------
  // 히어로 (핵심 지표 카드)
  // ---------------------------------------------------------------------------
  function currentBestRank() {
    // 현재 세션에서 확인된 순위 중 가장 좋은 것
    let best = null;
    Object.keys(state.ranks).forEach((kw) => {
      const r = state.ranks[kw];
      if (r && r.status === "ok" && r.data && r.data.found) {
        if (!best || r.data.rank < best.rank) best = { kw, rank: r.data.rank, checkedAt: r.checkedAt };
      }
    });
    return best;
  }

  function renderHero() {
    const p = state.place;
    const meta = state.placeMeta;
    const errBox = $("heroError");

    if (!p) {
      if (meta.loaded === false && meta.error) {
        setDataBadge("조회 제한/실패", "bad");
        errBox.textContent = meta.error;
        errBox.classList.remove("hidden");
      }
      $("kpiVisitor").textContent = "–";
      $("kpiBlog").textContent = "–";
      $("kpiScore").textContent = "–";
      return;
    }

    $("storeName").textContent = p.name || STORE.name;
    const metaParts = [];
    metaParts.push(p.roadAddress || STORE.road);
    if (p.hoursSummary) metaParts.push(p.hoursSummary);
    else metaParts.push(STORE.hours);
    if (p.tel) metaParts.push(p.tel);
    $("storeMeta").textContent = metaParts.join(" · ");
    $("placeBadge").textContent = `네이버 플레이스 ${p.id || STORE.id}`;

    const fromLast = meta.fromLast;
    const suffix = fromLast && meta.lastTs ? ` (이전 기록 ${fmtShort(meta.lastTs)})` : "";

    $("kpiVisitor").innerHTML = `${fmtInt(p.visitorReviews)}<small>개</small>`;
    $("kpiVisitorSub").textContent = `텍스트 ${fmtInt(p.textReviews)} · 사진 ${fmtInt(p.imageReviews)}${suffix}`;

    $("kpiBlog").innerHTML = `${fmtInt(p.blogReviews)}<small>개</small>`;
    $("kpiBlogSub").textContent = `플레이스에 연결된 블로그 후기${suffix}`;

    const score = p.visitorScore == null ? null : Number(p.visitorScore);
    $("kpiScore").innerHTML = score != null ? `${score.toFixed(2)}<small>/5</small>` : "–";
    $("kpiScoreSub").textContent = `방문자 리뷰 ${fmtInt(p.visitorReviews)}개 기준${suffix}`;

    const best = currentBestRank();
    if (best) {
      $("kpiRank").innerHTML = `${best.rank}<small>위</small>`;
      $("kpiRankSub").textContent = `‘${best.kw}’ · ${fmtShort(best.checkedAt)} 확인`;
    } else {
      const anyChecked = Object.keys(state.ranks).some((k) => state.ranks[k] && state.ranks[k].status !== "idle");
      if (anyChecked) {
        const allOut = Object.keys(state.ranks).every(
          (k) => !state.ranks[k] || state.ranks[k].status !== "ok" || !state.ranks[k].data || !state.ranks[k].data.found
        );
        if (allOut) {
          const okRanks = Object.values(state.ranks).filter((r) => r.status === "ok");
          $("kpiRank").textContent = okRanks.length ? "권외" : "–";
          $("kpiRankSub").textContent = okRanks.length ? "확인된 키워드 모두 1페이지(75곳) 밖" : "조회 제한으로 순위 미확인";
        } else {
          const anyLoading = Object.values(state.ranks).some((r) => r.status === "loading");
          if (anyLoading) {
            $("kpiRank").textContent = "중";
            $("kpiRankSub").textContent = "키워드 점검 중…";
          }
        }
      } else {
        $("kpiRank").textContent = "–";
        $("kpiRankSub").textContent = "키워드 점검 전";
      }
    }

    // 링크 갱신
    const setLink = (id, href) => {
      const a = $(id);
      if (a && href) a.href = href;
    };
    setLink("openPlaceLink", p.placeUrl || STORE.placeUrl);
    setLink("openReviewLink", p.reviewUrl || STORE.reviewUrl);
    setLink("openFeedLink", p.feedUrl || STORE.feedUrl);
  }

  // ---------------------------------------------------------------------------
  // 키워드 순위 점검
  // ---------------------------------------------------------------------------
  function rankStatusBadge() {
    const entries = state.keywords.map((k) => state.ranks[k]).filter(Boolean);
    const ok = entries.filter((r) => r.status === "ok").length;
    const err = entries.filter((r) => r.status === "error").length;
    const loading = entries.filter((r) => r.status === "loading").length;
    const total = state.keywords.length;
    const b = $("rankStatusBadge");
    if (!b) return;
    if (loading > 0 && state.checkingAll) {
      b.className = "badge b-mid";
      b.textContent = `점검 중 ${ok + err}/${total}`;
    } else if (ok + err > 0) {
      b.className = err > 0 ? "badge b-warn" : "badge b-ok";
      b.textContent = `점검 완료 ${ok}개${err ? ` · 실패 ${err}개` : ""}`;
    } else {
      b.className = "badge b-idle";
      b.textContent = "점검 전";
    }
  }

  function compareWithPrevious(kw, entry) {
    const hist = historyFor(kw);
    // 현재 entry 는 방금 push 되었을 수 있으므로, 그 앞의 기록을 찾는다.
    let prev = null;
    for (let i = hist.length - 1; i >= 0; i--) {
      const h = hist[i];
      if (h.ts < entry.ts) {
        prev = h;
        break;
      }
    }
    if (!prev) return { text: "첫 기록", cls: "muted" };
    if (entry.found && prev.found) {
      const d = prev.rank - entry.rank;
      if (d > 0) return { text: `▲ ${d}`, cls: "delta-up" };
      if (d < 0) return { text: `▼ ${Math.abs(d)}`, cls: "delta-down" };
      return { text: "–", cls: "delta-same" };
    }
    if (entry.found && !prev.found) return { text: "▲ 진입", cls: "delta-up" };
    if (!entry.found && prev.found) return { text: `▼ ${prev.rank}위→권외`, cls: "delta-down" };
    return { text: "권외 유지", cls: "muted" };
  }

  function renderRankTable() {
    const tbody = $("rankBody");
    if (!tbody) return;
    rankStatusBadge();
    const lastMap = getLastRankMap();
    if (!state.keywords.length) {
      tbody.innerHTML = `<tr><td colspan="6"><div class="empty">키워드를 추가해 주세요.</div></td></tr>`;
      return;
    }
    tbody.innerHTML = state.keywords
      .map((kw) => {
        const r = state.ranks[kw] || { status: "idle" };
        let rankCell = `<span class="muted">–</span><div class="tiny">미점검</div>`;
        let deltaCell = `<span class="muted">–</span>`;
        let totalCell = `<span class="muted">–</span>`;
        let timeCell = `<span class="muted">–</span>`;

        if (r.status === "loading") {
          rankCell = `<span class="muted"><span class="spin"></span> 확인 중</span>`;
          timeCell = `<span class="muted">조회 중</span>`;
        } else if (r.status === "ok") {
          const d = r.data;
          const entry = { ts: r.checkedAt, found: d.found, rank: d.rank };
          const hist = historyFor(kw).filter((h) => h.ts === r.checkedAt);
          const cmp = compareWithPrevious(kw, hist.length ? hist[0] : entry);
          if (d.found) rankCell = `<span class="rank-num">${d.rank}<small>위</small></span>`;
          else {
            rankCell = `<span class="rank-out">${esc(d.rankLabel || "상위 " + d.scanned + "곳 밖")}</span>`;
            let tip = "";
            if (d.totalCount != null) {
              const tc = Number(d.totalCount);
              if (tc <= d.scanned) tip = `검색 결과 전체 ${fmtInt(tc)}곳 · 키워드 교체 권장`;
              else tip = `전체 ${fmtInt(tc)}곳 중 1페이지 ${d.scanned}곳까지만 조회`;
            }
            if (tip) rankCell += `<div class="tiny" title="${esc(d.outReason || "")}">${esc(tip)}</div>`;
          }
          deltaCell = cmp.cls === "muted" ? `<span class="muted">${esc(cmp.text)}</span>` : `<span class="${cmp.cls}">${esc(cmp.text)}</span>`;
          totalCell = d.totalCount != null ? fmtInt(d.totalCount) : "–";
          timeCell = `${fmtShort(r.checkedAt)}<div class="tiny">${r.cached ? "캐시 · " + esc(r.age_label || "") : "실시간"}</div>`;
        } else if (r.status === "error") {
          const lastEntry = lastMap[kw];
          rankCell = `<span class="badge b-bad">조회 제한/실패</span>`;
          if (lastEntry) {
            const ld = lastEntry.data;
            rankCell += `<div class="tiny">이전 기록 ${fmtShort(lastEntry.ts)} · ${ld.found ? ld.rank + "위" : esc(ld.rankLabel || "상위 " + ld.scanned + "곳 밖")}</div>`;
          }
          deltaCell = `<span class="muted">–</span>`;
          timeCell = `${fmtShort(r.checkedAt)}<div class="tiny">${esc(r.error || "실패")}</div>`;
        } else {
          const lastEntry = lastMap[kw];
          if (lastEntry) {
            const ld = lastEntry.data;
            rankCell = `<span class="muted">–</span><div class="tiny">이전 기록 ${fmtShort(lastEntry.ts)} · ${ld.found ? ld.rank + "위" : esc(ld.rankLabel || "상위 " + ld.scanned + "곳 밖")}</div>`;
          }
        }
        return `<tr data-kw-row="${esc(kw)}">
          <td><b>${esc(kw)}</b></td>
          <td class="num">${rankCell}</td>
          <td class="num">${deltaCell}</td>
          <td class="num">${totalCell}</td>
          <td>${timeCell}</td>
          <td class="num"><button type="button" class="btn-sm btn-line" data-recheck="${esc(kw)}" ${state.checkingAll ? "disabled" : ""}>↻</button></td>
        </tr>`;
      })
      .join("");
    tbody.querySelectorAll("[data-recheck]").forEach((b) => {
      b.addEventListener("click", async () => {
        const kw = b.getAttribute("data-recheck");
        b.disabled = true;
        await checkKeyword(kw, false);
        renderRankTable();
        renderHistSelect();
        renderCompeteSelect();
        renderHero();
      });
    });
  }

  async function checkKeyword(kw, force) {
    state.ranks[kw] = { status: "loading", checkedAt: Date.now() };
    renderRankTable();
    const j = await apiGet(`/api/rank?keyword=${encodeURIComponent(kw)}${force ? "&force=1" : ""}`);
    if (j.ok && j.data) {
      const d = j.data;
      const ts = Date.now();
      state.ranks[kw] = { status: "ok", data: d, checkedAt: ts, cached: !!j.cached, age_label: j.age_label || "", fetched_at: j.fetched_at };
      // 히스토리 저장 (같은 시각 중복 방지)
      const hist = historyFor(kw);
      const lastOne = hist[hist.length - 1];
      if (!lastOne || lastOne.rank !== d.rank || lastOne.found !== d.found || ts - lastOne.ts > 60000) {
        pushHistory(kw, { ts, rank: d.rank, found: d.found, label: d.rankLabel, total: d.totalCount, scanned: d.scanned, data: d });
      }
      return { ok: true, data: d };
    }
    state.ranks[kw] = {
      status: "error",
      checkedAt: Date.now(),
      error: j.error || "조회에 실패했어요.",
      blocked: !!j.blocked,
      code: j.code || "",
    };
    return { ok: false, error: j.error || "조회에 실패했어요.", blocked: !!j.blocked, code: j.code || "" };
  }

  async function checkAllKeywords() {
    if (state.checkingAll) return;
    state.checkingAll = true;
    const btn = $("checkAllBtn");
    if (btn) btn.disabled = true;
    const progCard = $("rankProgressCard");
    progCard.classList.remove("hidden");
    const kws = state.keywords.slice();
    let blockedCount = 0;
    for (let i = 0; i < kws.length; i++) {
      const kw = kws[i];
      $("rankProgressText").textContent = `점검 중 (${i + 1}/${kws.length}) · ${kw}`;
      $("rankProgressPct").textContent = `${Math.round((i / kws.length) * 100)}%`;
      $("rankProgressBar").style.width = `${Math.round((i / kws.length) * 100)}%`;
      renderRankTable();
      const r = await checkKeyword(kw, false);
      if (!r.ok) blockedCount++;
      renderRankTable();
      renderHero();
      if (i < kws.length - 1) await sleep(1500);
    }
    $("rankProgressText").textContent = blockedCount
      ? `점검 완료 · ${blockedCount}개는 조회 제한/실패`
      : `점검 완료 · ${kws.length}개 키워드`;
    $("rankProgressPct").textContent = "100%";
    $("rankProgressBar").style.width = "100%";
    state.checkingAll = false;
    if (btn) btn.disabled = false;
    renderRankTable();
    renderHistSelect();
    renderCompeteSelect();
    renderHero();
    renderHist();
    if (blockedCount) showToast(`${blockedCount}개 키워드는 조회 제한/실패로 표시했어요`);
    else showToast("키워드 순위 점검을 마쳤어요");
  }

  // ---------------------------------------------------------------------------
  // 히스토리 뷰
  // ---------------------------------------------------------------------------
  function renderHistSelect() {
    const sel = $("histKwSelect");
    if (!sel) return;
    const prev = sel.value;
    // 현재 추적 목록 + 예전에 추적했던 키워드(히스토리가 남아 있는 것)까지 고를 수 있게 한다.
    const opts = state.keywords.slice();
    const hist = getHistory();
    Object.keys(hist).forEach((k) => {
      if (!opts.includes(k) && Array.isArray(hist[k]) && hist[k].length) opts.push(k);
    });
    sel.innerHTML = opts.map((k) => `<option value="${esc(k)}">${esc(k)}</option>`).join("");
    if (prev && opts.includes(prev)) sel.value = prev;
    renderHist();
  }

  function svgLineChart(points, opts) {
    // points: [{ts, rank|null, found}]
    const W = 640, H = 190, padL = 34, padR = 14, padT = 14, padB = 30;
    const found = points.filter((p) => p.found && p.rank != null);
    if (!found.length && !points.length) return "";
    const maxRank = Math.max(10, ...found.map((p) => p.rank));
    const minT = Math.min(...points.map((p) => p.ts));
    const maxT = Math.max(...points.map((p) => p.ts));
    const x = (ts) => (maxT === minT ? padL + (W - padL - padR) / 2 : padL + ((ts - minT) / (maxT - minT)) * (W - padL - padR));
    const y = (rank) => padT + ((rank - 1) / Math.max(1, maxRank - 1)) * (H - padT - padB);

    const gridLines = [];
    const steps = 4;
    for (let i = 0; i <= steps; i++) {
      const rank = 1 + Math.round(((maxRank - 1) * i) / steps);
      const yy = y(rank);
      gridLines.push(`<line x1="${padL}" x2="${W - padR}" y1="${yy}" y2="${yy}" stroke="var(--line)" stroke-width="1"/>`);
      gridLines.push(`<text x="${padL - 6}" y="${yy + 4}" text-anchor="end" font-size="11" fill="var(--quiet)">${rank}위</text>`);
    }

    let path = "";
    let prev = null;
    points.forEach((p) => {
      if (p.found && p.rank != null) {
        const px = x(p.ts), py = y(p.rank);
        path += prev == null ? `M ${px} ${py}` : ` L ${px} ${py}`;
        prev = [px, py];
      } else {
        prev = null;
      }
    });
    const dots = points
      .map((p) => {
        if (p.found && p.rank != null) {
          const px = x(p.ts), py = y(p.rank);
          return `<circle cx="${px}" cy="${py}" r="4.5" fill="var(--key)"><title>${fmtShort(p.ts)} · ${p.rank}위</title></circle>`;
        }
        const px = x(p.ts);
        return `<circle cx="${px}" cy="${H - padB - 4}" r="3.5" fill="var(--faint)"><title>${fmtShort(p.ts)} · 권외</title></circle>`;
      })
      .join("");

    const xLabels = [];
    if (points.length >= 1) {
      xLabels.push(`<text x="${x(points[0].ts)}" y="${H - 8}" text-anchor="start" font-size="11" fill="var(--quiet)">${fmtShort(points[0].ts)}</text>`);
    }
    if (points.length >= 2) {
      const lastP = points[points.length - 1];
      xLabels.push(`<text x="${x(lastP.ts)}" y="${H - 8}" text-anchor="end" font-size="11" fill="var(--quiet)">${fmtShort(lastP.ts)}</text>`);
    }

    return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="순위 변화 그래프">${gridLines.join("")}<path d="${path}" fill="none" stroke="var(--key)" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round"/>${dots}${xLabels.join("")}</svg>`;
  }

  function renderHist() {
    const sel = $("histKwSelect");
    const kw = sel ? sel.value : state.keywords[0];
    const listBox = $("histList");
    const chartBox = $("histChart");
    if (!listBox || !chartBox) return;
    const hist = kw ? historyFor(kw) : [];
    if (!hist.length) {
      chartBox.innerHTML = `<div class="empty">‘${esc(kw || "")}’ 키워드의 기록이 아직 없습니다.</div>`;
      listBox.innerHTML = `<div class="empty">점검 기록이 쌓이면 이곳에 표시됩니다.</div>`;
      return;
    }
    const points = hist.map((h) => ({ ts: h.ts, rank: h.rank, found: h.found }));
    chartBox.innerHTML = svgLineChart(points);
    const rows = hist
      .slice()
      .reverse()
      .map((h, idx, arr) => {
        const prev = arr[idx + 1];
        let delta = `<span class="muted">첫 기록</span>`;
        if (prev) {
          if (h.found && prev.found) {
            const d = prev.rank - h.rank;
            delta = d > 0 ? `<span class="delta-up">▲ ${d}</span>` : d < 0 ? `<span class="delta-down">▼ ${Math.abs(d)}</span>` : `<span class="delta-same">변동 없음</span>`;
          } else if (h.found && !prev.found) delta = `<span class="delta-up">▲ 진입</span>`;
          else if (!h.found && prev.found) delta = `<span class="delta-down">▼ ${prev.rank}위→권외</span>`;
          else delta = `<span class="muted">권외 유지</span>`;
        }
        const rankTxt = h.found ? `<b class="rank-num" style="font-size:16px">${h.rank}<small>위</small></b>` : `<span class="rank-out">${esc(h.label || "상위 " + (h.scanned || 75) + "곳 밖")}</span>`;
        return `<div class="row"><div class="row-top"><span class="row-title" style="font-size:13.5px">${fmtFull(h.ts)}</span><span>${delta}</span></div>
          <div class="row-sub" style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">${rankTxt}<span>전체 업체 ${h.total != null ? fmtInt(h.total) : "–"}곳</span></div></div>`;
      })
      .join("");
    listBox.innerHTML = rows;
  }

  // ---------------------------------------------------------------------------
  // 경쟁 샵 비교
  // ---------------------------------------------------------------------------
  function renderCompeteSelect() {
    const sel = $("competeKwSelect");
    if (!sel) return;
    const prev = sel.value;
    const ranked = state.keywords.filter((k) => state.ranks[k] && state.ranks[k].status === "ok");
    const opts = ranked.length ? ranked : state.keywords;
    sel.innerHTML = opts.map((k) => `<option value="${esc(k)}">${esc(k)}${state.ranks[k] && state.ranks[k].status === "ok" ? " (" + state.ranks[k].data.rankLabel + ")" : " · 미점검"}</option>`).join("");
    if (prev && opts.includes(prev)) sel.value = prev;
  }

  function cellFor(data, key, formatter) {
    if (!data) return `<span class="muted">–</span>`;
    const v = data[key];
    if (v == null || v === "" || (Array.isArray(v) && !v.length)) return `<span class="muted">–</span>`;
    return formatter ? formatter(v) : esc(String(v));
  }

  function renderCompeteTable() {
    const head = $("competeHead");
    const body = $("competeBody");
    const cardsBox = $("competeCards");
    const status = $("competeStatus");
    if (!head || !body) return;
    const st = state.compete;
    if (!st.kw || !state.ranks[st.kw] || state.ranks[st.kw].status !== "ok") {
      if (status) {
        status.className = "badge b-idle";
        status.textContent = "대기";
      }
      const gapsBox = $("competeGaps");
      if (gapsBox && !state.compete.loading) {
        gapsBox.innerHTML = `<div class="empty">‘상위 5곳 비교 불러오기’를 누르면 격차가 표시됩니다.</div>`;
      }
      return;
    }
    const rd = state.ranks[st.kw].data;
    const comps = (rd.competitors || []).slice(0, 5);
    const us = state.place;
    const ourRank = rd.found ? `${rd.rank}위` : rd.rankLabel || `상위 ${rd.scanned}곳 밖`;

    const loadingCount = comps.filter((c) => !state.compete.competitors[c.id] || state.compete.competitors[c.id].status === "loading").length;
    const errorCount = comps.filter((c) => state.compete.competitors[c.id] && state.compete.competitors[c.id].status === "error").length;
    if (status) {
      if (st.loading && loadingCount > 0) {
        status.className = "badge b-mid";
        status.textContent = `불러오는 중 ${comps.length - loadingCount}/${comps.length}`;
      } else if (errorCount > 0) {
        status.className = "badge b-warn";
        status.textContent = `비교 완료 · 조회 제한 ${errorCount}곳`;
      } else if (st.ranAt) {
        status.className = "badge b-ok";
        status.textContent = `${fmtShort(st.ranAt)} 기준`;
      }
    }

    const compCols = comps.map((c, i) => {
      const rec = state.compete.competitors[c.id];
      return { rank: c.rank, id: c.id, name: c.name, rec };
    });

    const th = `<tr>
      <th style="position:sticky;left:0;background:var(--card);z-index:1">항목</th>
      <th style="background:var(--key-soft)">그린네일 금천점</th>
      ${compCols.map((c) => `<th>${c.rank}위 · ${esc(c.name)}</th>`).join("")}
    </tr>`;
    head.innerHTML = th;

    function compCell(c, fn) {
      const rec = c.rec;
      if (!rec || rec.status === "loading") return `<td><span class="muted"><span class="spin"></span> …</span></td>`;
      if (rec.status === "error") return `<td><span class="badge b-bad">조회 제한</span></td>`;
      return `<td>${fn(rec.data)}</td>`;
    }

    const rows = [];
    // 순위
    rows.push(`<tr><td style="font-weight:700;position:sticky;left:0;background:var(--card)">순위</td>
      <td style="background:var(--key-soft);font-weight:800">${esc(ourRank)}</td>
      ${compCols.map((c) => `<td><b>${c.rank}위</b></td>`).join("")}</tr>`);
    // 방문자 리뷰
    rows.push(`<tr><td style="font-weight:700;position:sticky;left:0;background:var(--card)">방문자 리뷰</td>
      <td style="background:var(--key-soft);font-weight:800">${us ? fmtInt(us.visitorReviews) + "개" : `<span class="muted">–</span>`}</td>
      ${compCols.map((c) => compCell(c, (d) => `${fmtInt(d.visitorReviews)}개`)).join("")}</tr>`);
    // 블로그 리뷰
    rows.push(`<tr><td style="font-weight:700;position:sticky;left:0;background:var(--card)">블로그 리뷰</td>
      <td style="background:var(--key-soft);font-weight:800">${us ? fmtInt(us.blogReviews) + "개" : `<span class="muted">–</span>`}</td>
      ${compCols.map((c) => compCell(c, (d) => `${fmtInt(d.blogReviews)}개`)).join("")}</tr>`);
    // 평점
    rows.push(`<tr><td style="font-weight:700;position:sticky;left:0;background:var(--card)">평점</td>
      <td style="background:var(--key-soft);font-weight:800">${us && us.visitorScore != null ? Number(us.visitorScore).toFixed(2) : "–"}</td>
      ${compCols.map((c) => compCell(c, (d) => (d.visitorScore != null ? Number(d.visitorScore).toFixed(2) : "–"))).join("")}</tr>`);
    // 대표 키워드
    rows.push(`<tr><td style="font-weight:700;position:sticky;left:0;background:var(--card)">대표 키워드</td>
      <td style="background:var(--key-soft);font-size:12.5px">${us ? esc((us.keywordList || []).join(", ") || "–") : "–"}</td>
      ${compCols.map((c) => compCell(c, (d) => `<span style="font-size:12.5px">${esc((d.keywordList || []).join(", ") || "–")}</span>`)).join("")}</tr>`);
    // 쿠폰
    rows.push(`<tr><td style="font-weight:700;position:sticky;left:0;background:var(--card)">쿠폰</td>
      <td style="background:var(--key-soft)">${us ? (us.couponCount > 0 ? `쿠폰 ${us.couponCount}개` : `<span class="muted">없음</span>`) : "–"}</td>
      ${compCols.map((c) => compCell(c, (d) => (d.couponCount > 0 ? `쿠폰 ${d.couponCount}개` : `<span class="muted">없음</span>`))).join("")}</tr>`);
    // 소식
    rows.push(`<tr><td style="font-weight:700;position:sticky;left:0;background:var(--card)">소식</td>
      <td style="background:var(--key-soft)">${us ? (us.feedExist ? "운영 중" : `<span class="muted">없음</span>`) : "–"}</td>
      ${compCols.map((c) => compCell(c, (d) => (d.feedExist ? "운영 중" : `<span class="muted">없음</span>`))).join("")}</tr>`);
    // 메뉴
    rows.push(`<tr><td style="font-weight:700;position:sticky;left:0;background:var(--card)">메뉴</td>
      <td style="background:var(--key-soft)">${us ? (us.menus || []).length + "개" : "–"}</td>
      ${compCols.map((c) => compCell(c, (d) => (d.menus || []).length + "개")).join("")}</tr>`);
    // 시술 스타일
    rows.push(`<tr><td style="font-weight:700;position:sticky;left:0;background:var(--card)">시술 스타일 사진</td>
      <td style="background:var(--key-soft)">${us ? fmtInt(us.stylesTotal) + "개" : "–"}</td>
      ${compCols.map((c) => compCell(c, (d) => fmtInt(d.stylesTotal) + "개")).join("")}</tr>`);
    // 거리
    rows.push(`<tr><td style="font-weight:700;position:sticky;left:0;background:var(--card)">우리 매장과 거리</td>
      <td style="background:var(--key-soft)"><span class="muted">–</span></td>
      ${compCols
        .map((c) =>
          compCell(c, (d) => {
            const m = us ? haversineM(us.lat, us.lng, d.lat, d.lng) : null;
            return m == null ? `<span class="muted">–</span>` : m >= 1000 ? `${(m / 1000).toFixed(1)}km` : `약 ${m}m`;
          })
        )
        .join("")}</tr>`);
    // 주소
    rows.push(`<tr><td style="font-weight:700;position:sticky;left:0;background:var(--card)">주소</td>
      <td style="background:var(--key-soft);font-size:12.5px">${us ? esc(us.roadAddress) : "–"}</td>
      ${compCols.map((c) => compCell(c, (d) => `<span style="font-size:12.5px">${esc(d.roadAddress || "–")}</span>`)).join("")}</tr>`);

    body.innerHTML = rows.join("");

    // 카드
    if (cardsBox) {
      const cardHtml = [];
      if (us) {
        cardHtml.push(`<div class="row" style="border:1px solid var(--key-soft)">
          <div class="row-top"><p class="row-title">그린네일 금천점 <span class="badge b-key">우리 매장 · ${esc(ourRank)}</span></p>
          <a class="copy-btn" href="${esc(us.placeUrl || STORE.placeUrl)}" target="_blank" rel="noopener" style="text-decoration:none">플레이스 열기</a></div>
          <p class="row-sub">방문자 리뷰 ${fmtInt(us.visitorReviews)} · 블로그 리뷰 ${fmtInt(us.blogReviews)} · 평점 ${us.visitorScore != null ? Number(us.visitorScore).toFixed(2) : "–"}</p>
          <p class="row-sub">대표 키워드: ${esc((us.keywordList || []).join(", ") || "–")}</p>
        </div>`);
      }
      compCols.forEach((c) => {
        const rec = c.rec;
        let inner;
        if (!rec || rec.status === "loading") inner = `<p class="row-sub"><span class="spin"></span> 불러오는 중…</p>`;
        else if (rec.status === "error") inner = `<p class="row-sub"><span class="badge b-bad">조회 제한</span> ${esc(rec.error || "")}</p>`;
        else {
          const d = rec.data;
          const m = us ? haversineM(us.lat, us.lng, d.lat, d.lng) : null;
          inner = `<p class="row-sub">방문자 리뷰 ${fmtInt(d.visitorReviews)} · 블로그 리뷰 ${fmtInt(d.blogReviews)} · 평점 ${d.visitorScore != null ? Number(d.visitorScore).toFixed(2) : "–"} · 쿠폰 ${d.couponCount}개 · 스타일 ${fmtInt(d.stylesTotal)}</p>
            <p class="row-sub">대표 키워드: ${esc((d.keywordList || []).join(", ") || "–")}</p>
            <p class="row-sub">${esc(d.roadAddress || "")}${m != null ? ` · 우리 매장에서 ${m >= 1000 ? (m / 1000).toFixed(1) + "km" : "약 " + m + "m"}` : ""}</p>`;
        }
        cardHtml.push(`<div class="row">
          <div class="row-top"><p class="row-title">${c.rank}위 · ${esc(c.name)}</p>
          <a class="copy-btn" href="https://pcmap.place.naver.com/place/${esc(c.id)}/home" target="_blank" rel="noopener" style="text-decoration:none">열기</a></div>
          ${inner}
        </div>`);
      });
      cardsBox.innerHTML = cardHtml.join("");
    }
    renderCompeteGaps(rd, comps, us);
  }

  function fmtGap(v, unit) {
    const n = Number(v);
    if (!Number.isFinite(n)) return "–";
    if (unit === "점") return n.toFixed(2);
    return Math.ceil(n).toLocaleString("ko-KR");
  }

  function gapRowHtml(label, ourText, compText, badge) {
    return `<div class="gap-row">
      <span class="gap-lbl">${esc(label)}</span>
      <span class="gap-vals">우리 <b>${esc(ourText)}</b><span class="gap-avg"> · ${esc(compText)}</span></span>
      <span class="gap-badge">${badge}</span>
    </div>`;
  }

  function renderCompeteGaps(rd, comps, us) {
    const box = $("competeGaps");
    if (!box) return;
    if (!us) {
      box.innerHTML = `<div class="empty">매장 정보를 불러오면 상위 5곳과의 격차를 계산합니다.</div>`;
      return;
    }
    const loaded = comps
      .map((c) => state.compete.competitors[c.id])
      .filter((r) => r && r.status === "ok" && r.data)
      .map((r) => r.data);
    if (!loaded.length) {
      box.innerHTML = `<div class="empty"><span class="spin"></span> 경쟁 샵 정보를 불러오면 상위 5곳과의 숫자 격차가 표시됩니다.</div>`;
      return;
    }
    const n = loaded.length;
    const avg = (vals) => {
      const xs = vals.map(Number).filter((v) => Number.isFinite(v));
      return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
    };
    const rows = [];

    function addNum(label, ours, vals, unit) {
      const a = avg(vals);
      if (ours == null || a == null) return;
      const ourN = Number(ours);
      const need = a - ourN;
      const badge = need > 0.0001
        ? `<span class="badge b-warn">+${fmtGap(need, unit)}${unit} 필요</span>`
        : `<span class="badge b-ok">평균 이상 ✓</span>`;
      rows.push(gapRowHtml(label, fmtInt(ourN) + unit, `상위 ${n}곳 평균 ${fmtGap(a, unit)}${unit}`, badge));
    }

    addNum("방문자 리뷰", us.visitorReviews, loaded.map((d) => d.visitorReviews), "건");
    addNum("블로그 리뷰", us.blogReviews, loaded.map((d) => d.blogReviews), "건");
    {
      const a = avg(loaded.map((d) => d.visitorScore).filter((v) => v != null));
      if (a != null && us.visitorScore != null) {
        const need = a - Number(us.visitorScore);
        const badge = need > 0.005
          ? `<span class="badge b-warn">+${need.toFixed(2)}점 필요</span>`
          : `<span class="badge b-ok">평균 이상 ✓</span>`;
        rows.push(gapRowHtml("평점", Number(us.visitorScore).toFixed(2), `상위 ${n}곳 평균 ${a.toFixed(2)}`, badge));
      }
    }
    addNum("시술 스타일 사진", us.stylesTotal, loaded.map((d) => d.stylesTotal), "장");
    addNum("메뉴 수", (us.menus || []).length, loaded.map((d) => (d.menus || []).length), "개");
    {
      const k = loaded.filter((d) => d.feedExist).length;
      const badge = us.feedExist
        ? `<span class="badge b-ok">운영 중 ✓</span>`
        : k > 0
        ? `<span class="badge b-warn">+ 소식 등록 필요</span>`
        : `<span class="badge b-idle">경쟁 샵도 미운영</span>`;
      rows.push(gapRowHtml("소식(피드) 운영", us.feedExist ? "운영 중" : "없음", `상위 ${n}곳 중 ${k}곳 운영`, badge));
    }
    {
      const k = loaded.filter((d) => Number(d.couponCount || 0) > 0).length;
      const ours = Number(us.couponCount || 0);
      const badge = ours > 0
        ? `<span class="badge b-ok">쿠폰 ${ours}개 ✓</span>`
        : k > 0
        ? `<span class="badge b-warn">+ 쿠폰 등록 필요</span>`
        : `<span class="badge b-idle">경쟁 샵도 없음</span>`;
      rows.push(gapRowHtml("쿠폰", ours > 0 ? `${ours}개` : "없음", `상위 ${n}곳 중 ${k}곳 보유`, badge));
    }
    {
      const k = comps.filter((c) => c.reservation).length;
      const badge = us.bookingUrl
        ? `<span class="badge b-ok">예약 연결 ✓</span>`
        : k > 0
        ? `<span class="badge b-warn">+ 예약 링크 필요</span>`
        : `<span class="badge b-idle">경쟁 샵도 없음</span>`;
      rows.push(gapRowHtml("네이버 예약", us.bookingUrl ? "예약 연결" : "없음", `상위 ${comps.length}곳 중 ${k}곳 연결`, badge));
    }
    const behind = rows.filter((r) => r.includes("b-warn")).length;
    box.innerHTML = `<p class="card-note tiny" style="margin:0 0 8px">비교 가능한 경쟁 샵 <b>${n}곳</b>의 평균과 비교했어요. <b>+N 필요</b>는 평균에 도달하려면 더 필요한 숫자입니다.${behind === 0 ? " 지금은 모든 항목이 상위 5곳 평균 이상이에요." : ""}</p><div class="gap-list">${rows.join("")}</div>`;
  }

  async function loadCompete() {
    const sel = $("competeKwSelect");
    if (!sel) return;
    const kw = sel.value;
    if (!kw) return;
    if (state.compete.loading) return;
    if (!state.ranks[kw] || state.ranks[kw].status !== "ok") {
      showToast(`‘${kw}’ 키워드 순위를 먼저 확인할게요`);
      await checkKeyword(kw, false);
      renderRankTable();
      renderHero();
      renderHistSelect();
      renderCompeteSelect();
      if (!state.ranks[kw] || state.ranks[kw].status !== "ok") {
        showToast("순위 조회가 막혀 비교를 시작할 수 없어요");
        return;
      }
    }
    // 우리 매장 데이터 확인
    if (!state.place) {
      await loadPlace(false);
      await sleep(1200);
    }
    const rd = state.ranks[kw].data;
    const comps = (rd.competitors || []).slice(0, 5);
    state.compete = { kw, loading: true, competitors: {}, ranAt: Date.now() };
    comps.forEach((c) => {
      state.compete.competitors[c.id] = { status: "loading" };
    });
    state.compete.kw = kw;
    renderCompeteTable();

    const btn = $("competeLoadBtn");
    if (btn) btn.disabled = true;
    for (let i = 0; i < comps.length; i++) {
      const c = comps[i];
      const rec = state.compete.competitors[c.id];
      if (rec && rec.data) continue; // 이미 불러온 곳은 유지
      const j = await apiGet(`/api/place?id=${c.id}`);
      if (j.ok && j.data) {
        state.compete.competitors[c.id] = { status: "ok", data: j.data, cached: !!j.cached, age_label: j.age_label || "" };
      } else {
        state.compete.competitors[c.id] = { status: "error", error: j.error || "조회 제한", blocked: !!j.blocked };
      }
      renderCompeteTable();
      if (i < comps.length - 1) await sleep(1500);
    }
    state.compete.loading = false;
    state.compete.ranAt = Date.now();
    if (btn) btn.disabled = false;
    renderCompeteTable();
  }

  // ---------------------------------------------------------------------------
  // SEO 진단
  // ---------------------------------------------------------------------------
  const SEO_CHECKLIST = [
    { id: "kw5", title: "대표 키워드 5개를 지역+시술 조합으로 채웠다", desc: "예: 독산동네일 · 독산동젤네일 · 금천구네일 · 금천구젤네일 · 시흥동네일" },
    { id: "intro", title: "소개글 첫 문단에 지역명·시술명을 자연스럽게 넣었다", desc: "첫 2줄 안에 ‘금천구 독산동 네일샵’처럼 읽히게" },
    { id: "road", title: "오시는 길에 도보 시간·랜드마크·주차 안내를 적었다", desc: "‘독산동 우체국 도보 5분, 주차는 주변 공영주차장’처럼" },
    { id: "feed", title: "이번 주 소식(신상 컬러·이달의 아트·시술 사진)을 올렸다", desc: "플레이스 소식 탭에 사진 1장 이상과 함께" },
    { id: "coupon", title: "쿠폰(첫 방문·리뷰 이벤트)을 등록하고 기간을 갱신했다", desc: "기간이 지난 쿠폰은 내리고 새 쿠폰으로 교체" },
    { id: "menu", title: "메뉴·가격표를 최신으로 정리하고 메뉴 사진을 넣었다", desc: "가격이 비어 있는 메뉴가 없는지 확인" },
    { id: "style", title: "시술 사진(스타일)을 주 2회 이상 올렸다", desc: "시술 직후 사진을 모아 두고 꾸준히 업로드" },
    { id: "reply", title: "방문자 리뷰에 48시간 안에 답글을 달았다", desc: "미답글 리뷰 관리 체크리스트와 함께 확인" },
    { id: "bloglink", title: "블로그 후기를 플레이스에 연결했다", desc: "블로그 글을 플레이스 ‘블로그 리뷰’에 연결" },
    { id: "booking", title: "네이버 예약을 켜고 예약 메뉴를 정리했다", desc: "예약 버튼이 플레이스 첫 화면에 보이는지 확인" },
  ];

  const REPLY_CHECKLIST = [
    { id: "r1", title: "새 방문자 리뷰 확인", desc: "플레이스 리뷰 탭을 ‘최신순’으로 보고 새 리뷰를 확인했어요" },
    { id: "r2", title: "사진 리뷰에 감사 답글", desc: "사진 속 디자인·시술을 한 가지 언급해 답글을 달았어요" },
    { id: "r3", title: "3점 이하 리뷰에 정중한 답글", desc: "사과 + 무료 보수(7일 이내) 안내를 남겼어요" },
    { id: "r4", title: "질문형 리뷰에 답글", desc: "예약·가격·유지기간 질문에 답하고 소개글을 보강했어요" },
    { id: "r5", title: "오래된 미답글 0건", desc: "7일 이상 지난 미답글이 없는지 확인했어요" },
    { id: "r6", title: "답글에 대표 키워드 1회", desc: "지역+시술 키워드(예: 독산동 젤네일)를 자연스럽게 한 번 넣었어요" },
  ];

  const CAT_META = {
    cat1: { title: "대표 키워드 5개 적합도", max: 25 },
    cat2: { title: "소개글 · 오시는 길 키워드 밀도", max: 20 },
    cat3: { title: "소식 · 쿠폰 최신성", max: 20 },
    cat4: { title: "메뉴 · 가격표 · 스타일 사진", max: 20 },
    cat5: { title: "리뷰 기반 (방문자+블로그+평점)", max: 15 },
  };

  const normText = (s) => String(s || "").replace(/\s+/g, "").toLowerCase();
  const REGION_WORDS = ["독산동", "금천구", "독산역", "가산동", "시흥동"];
  const SERVICE_WORDS = ["네일", "젤네일", "페디", "웨딩", "속눈썹", "네일샵"];
  const NICHE_SERVICES = ["젤네일", "페디", "웨딩", "속눈썹", "네일샵"];
  // 대표 키워드의 일반명('네일', '네일샵')을 교체할 때 추천할 지역+시술 조합
  const REPLACE_CANDIDATES = [
    "독산동 젤네일",
    "독산역 네일",
    "금천구 젤네일",
    "독산역 젤네일",
    "금천구 웨딩네일",
    "독산동 속눈썹펌",
    "가산 네일",
    "시흥동 젤네일",
  ];

  function countOcc(haystack, needle) {
    if (!needle) return 0;
    let c = 0;
    let i = 0;
    while (true) {
      const p = haystack.indexOf(needle, i);
      if (p < 0) break;
      c++;
      i = p + needle.length;
    }
    return c;
  }

  function suggestReplacementKeyword(existingList) {
    const taken = existingList.map((k) => normText(k));
    return REPLACE_CANDIDATES.filter((c) => !taken.includes(normText(c))).slice(0, 2);
  }

  // ---------------------------------------------------------------------------
  // 스마트플레이스 완성 문구 (실측 플레이스 정보 기반) + 허용문자 검증
  // ---------------------------------------------------------------------------
  // 스마트플레이스 입력 허용 문자: 한글·영문·한자·일본어·숫자·로마 숫자·공백/줄바꿈과
  // -_():&![],.%+~@*^'/?²℃※<> 특수문자. 그 밖(가운뎃점 ·, 화살표 →, 엠대시 —, 곡선 따옴표 등)은 금지.
  const SMART_PLACE_ALLOWED_SPECIAL = "-_():&![],.%+~@*^'/?²℃※<>";
  const SMART_PLACE_REPLACE_MAP = {
    "·": ",", "•": ",", "ㆍ": ",", "→": ">", "⇒": ">", "—": "-", "–": "-", "−": "-",
    "‘": "'", "’": "'", "“": "'", "”": "'", '"': "'", "…": "...", "×": "x",
    "（": "(", "）": ")", "！": "!", "？": "?", "：": ":", "，": ",", "．": ".",
  };
  // API 값이 비어 있을 때만 쓰는 기준값(2026-12-24 실측 플레이스 기준)
  const SMART_PLACE_FALLBACK = {
    district: "금천구",
    neighborhood: "독산동",
    name: "그린네일 금천점",
    roadLine: "서울 금천구 독산로74길 6, 1층",
    jibunLine: "독산동 1020-3",
    hours: "매일 10:00~21:00",
    stationExit: "독산역 1번 출구",
    stationMin: "25",
    stationKm: "1.5km",
    postOffice: "독산동 우체국",
    postOfficeMin: "5",
    parkingName: "독산4동공영주차장",
    parkingAddr: "독산로78다길 9",
    parkingMin: "3",
    landmark: "선문고 옆",
  };

  function isAllowedSmartPlaceChar(ch) {
    if (ch == null || ch === "") return true;
    if (ch === " " || ch === "\n" || ch === "\r" || ch === "\t") return true;
    const cp = ch.codePointAt(0);
    if (cp >= 0x30 && cp <= 0x39) return true; // 숫자
    if (cp >= 0x41 && cp <= 0x5a) return true; // 영문 대문자
    if (cp >= 0x61 && cp <= 0x7a) return true; // 영문 소문자
    if (cp >= 0xac00 && cp <= 0xd7a3) return true; // 한글 완성형
    if (cp >= 0x1100 && cp <= 0x11ff) return true; // 한글 자모
    if (cp >= 0x3130 && cp <= 0x318f) return true; // 한글 호환 자모
    if (cp >= 0x4e00 && cp <= 0x9fff) return true; // 한자
    if (cp >= 0x3400 && cp <= 0x4dbf) return true; // 한자 확장 A
    if (cp >= 0x3040 && cp <= 0x30ff) return true; // 히라가나·가타카나(일본어)
    if (cp >= 0x2160 && cp <= 0x216f) return true; // 로마 숫자 Ⅰ~Ⅿ
    if (cp >= 0x2170 && cp <= 0x217f) return true; // 로마 숫자 ⅰ~ⅿ
    return SMART_PLACE_ALLOWED_SPECIAL.indexOf(ch) >= 0;
  }

  // 비허용 문자를 찾아 문자·유니코드·개수로 돌려준다(0건이면 허용문자 OK).
  function findDisallowedChars(text) {
    const out = [];
    const seen = {};
    Array.from(String(text == null ? "" : text)).forEach((ch) => {
      if (isAllowedSmartPlaceChar(ch)) return;
      if (!seen[ch]) {
        seen[ch] = { ch, code: "U+" + ch.codePointAt(0).toString(16).toUpperCase().padStart(4, "0"), count: 0 };
        out.push(seen[ch]);
      }
      seen[ch].count++;
    });
    return out;
  }

  // 복사되는 모든 완성 문구에 적용하는 안전 필터: 비허용 문자를 허용 문자로 바꾸거나 지운다.
  function sanitizeSmartPlaceText(text) {
    const s = Array.from(String(text == null ? "" : text))
      .map((ch) => (isAllowedSmartPlaceChar(ch) ? ch : SMART_PLACE_REPLACE_MAP[ch] != null ? SMART_PLACE_REPLACE_MAP[ch] : ""))
      .join("");
    return s.replace(/[ \t]+\n/g, "\n").replace(/[ \t]{2,}/g, " ").trim();
  }

  function smartPlaceCharCount(text) {
    return Array.from(String(text == null ? "" : text)).length;
  }

  function escapeRegExp(s) {
    return String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  // 플레이스 실측값(이름·주소·영업시간·오시는 길 원문)에서 문구에 넣을 값을 뽑는다.
  function buildPlaceCopyContext(place) {
    const pl = place || {};
    const F = SMART_PLACE_FALLBACK;
    const address = String(pl.address || "").trim();
    const roadAddress = String(pl.roadAddress || "").trim();
    const roadText = String(pl.roadText || "");
    const name = String(pl.name || "").trim() || F.name;
    const tokens = address.split(/\s+/).filter(Boolean);
    const district = tokens.find((t) => /[가-힣]구$/.test(t)) || tokens.find((t) => /[가-힣]+(시|군)$/.test(t)) || F.district;
    const neighborhood = tokens.find((t) => /[가-힣]동$/.test(t)) || F.neighborhood;
    const jibunNum = tokens.find((t) => /^\d+(?:-\d+)?$/.test(t)) || "";
    const jibunLine = jibunNum ? `${neighborhood} ${jibunNum}` : F.jibunLine;
    let roadLine = roadAddress.replace(new RegExp("\\s*" + escapeRegExp(name) + "\\s*$"), "").trim();
    roadLine = roadLine.replace(/([^,\s])\s+(?=\d+층(?:\s|$))/, "$1, ");
    if (!roadLine) roadLine = F.roadLine;
    const hours = String(pl.hoursSummary || "").trim() || F.hours;

    // 오시는 길 원문에서 역·우체국·주차 안내를 실측 추출(문구에 없으면 기준값 유지)
    let stationExit = F.stationExit, stationMin = F.stationMin, stationKm = F.stationKm;
    const st = roadText.match(/([가-힣0-9]+역\s*\d+번\s*출구)에서?\s*도보\s*(?:약\s*)?([0-9.]+)\s*분(?:\s*\(\s*([0-9.]+\s*km)\s*\))?/);
    if (st) {
      stationExit = st[1].replace(/\s+/g, " ").trim();
      stationMin = st[2];
      if (st[3]) stationKm = st[3].replace(/\s+/g, "");
    }
    let postOffice = F.postOffice, postOfficeMin = F.postOfficeMin;
    const po = roadText.match(/([가-힣]+우체국)에서?\s*도보\s*(?:약\s*)?([0-9.]+)\s*분/);
    if (po) {
      postOffice = po[1];
      postOfficeMin = po[2];
    }
    let parkingName = F.parkingName, parkingAddr = F.parkingAddr, parkingMin = F.parkingMin;
    const pk = roadText.match(/([가-힣0-9]+공영주차장)\s*\(\s*([^),]+?)\s*(?:,\s*도보\s*(?:약\s*)?([0-9.]+)\s*분)?\s*\)/);
    if (pk) {
      parkingName = pk[1];
      parkingAddr = pk[2].trim();
      if (pk[3]) parkingMin = pk[3];
    }
    const parkingArea = parkingName.replace(/공영주차장$/, "").trim();
    const regionList = [];
    [district, neighborhood, "시흥동", "가산동"].forEach((r) => {
      if (r && regionList.indexOf(r) < 0) regionList.push(r);
    });
    return { district, neighborhood, name, roadLine, jibunLine, hours, stationExit, stationMin, stationKm, postOffice, postOfficeMin, parkingName, parkingAddr, parkingMin, parkingArea, landmark: F.landmark, regionList };
  }

  function isGenericServiceKeyword(kw) {
    const nk = normText(kw);
    if (!nk) return false;
    const hasRegion = REGION_WORDS.some((r) => nk.includes(r));
    const hasService = SERVICE_WORDS.some((s) => nk.includes(s));
    return hasService && !hasRegion;
  }

  // 현재 대표 키워드에서 일반명(네일·네일샵 등)을 감지해 지역+시술 조합으로 채운 교체안을 만든다.
  function buildKeywordReplacePlan(place, ctx) {
    const c = ctx || buildPlaceCopyContext(place);
    const rawList = ((place && place.keywordList) || []).map((k) => String(k || "").trim()).filter(Boolean).slice(0, 5);
    const isEmpty = rawList.length === 0;
    const kwList = rawList;
    const generic = kwList.filter((k) => isGenericServiceKeyword(k));
    const pool = [`${c.neighborhood}네일`, `${c.neighborhood}젤네일`, `${c.district}네일`, `${c.district}젤네일`];
    // 5번째 자리: 현재 목록에 있는 다른 ‘~동네일’ 실측 키워드(예: 시흥동네일)를 살리고, 없으면 시흥동네일
    const extra = kwList.find((k) => {
      const nk = normText(k);
      return /^[가-힣]+동네일$/.test(nk) && pool.every((x) => normText(x) !== nk);
    });
    if (extra) pool.push(extra);
    else if (pool.every((x) => normText(x) !== normText("시흥동네일"))) pool.push("시흥동네일");

    let basic;
    if (isEmpty) {
      basic = pool.slice(0, 5);
    } else {
      const used = {};
      kwList.forEach((k) => {
        if (!isGenericServiceKeyword(k)) used[normText(k)] = true;
      });
      const queue = pool.filter((x) => !used[normText(x)]);
      let qi = 0;
      basic = kwList.map((k) => {
        if (!isGenericServiceKeyword(k)) return k;
        while (qi < queue.length && used[normText(queue[qi])]) qi++;
        const pick = queue[qi] || `${c.district}네일`;
        used[normText(pick)] = true;
        qi++;
        return pick;
      });
      if (generic.length) {
        // 교체안은 기준 순서(동네일 · 동젤네일 · 구네일 · 구젤네일 · 5번째)로 정돈하고, 기준 밖의 기존 좋은 키워드는 뒤에 남긴다.
        const ordered = [];
        pool.forEach((x) => {
          const hit = basic.find((k) => normText(k) === normText(x));
          if (hit && ordered.indexOf(hit) < 0) ordered.push(hit);
        });
        basic.forEach((k) => {
          if (ordered.indexOf(k) < 0) ordered.push(k);
        });
        basic = ordered.slice(0, 5);
      }
    }
    // 웨딩 강조 대안: 시흥동네일 자리에 ‘구+웨딩네일’
    const weddingKw = `${c.district}웨딩네일`;
    const wedding = basic.slice();
    let weddingFrom = null;
    if (!wedding.some((k) => normText(k) === normText(weddingKw))) {
      let wi = wedding.findIndex((k) => normText(k) === normText("시흥동네일"));
      if (wi < 0) wi = wedding.length >= 5 ? 4 : wedding.length - 1;
      if (wi >= 0) {
        weddingFrom = wedding[wi];
        wedding[wi] = weddingKw;
      }
    }
    return { kwList, generic, basic, wedding, weddingKw, weddingFrom, hasGeneric: generic.length > 0, isEmpty };
  }

  // 완성 문구 5종(키워드 기본형·대안 / 소개글 / 오시는 길 / 홍보문구 / 상세 소개 제목·설명)을 만든다.
  function buildSmartPlaceCopy(place) {
    const p = place || {};
    const ctx = buildPlaceCopyContext(p);
    const kwPlan = buildKeywordReplacePlan(p, ctx);
    const items = [];

    const kwItem = (id, title, kwArr, note) => ({
      id,
      title,
      kind: "keywords",
      text: kwArr.join("\n"),
      count: kwArr.length,
      countLimit: 5,
      limit: null,
      note,
      patch: { keywordList: kwArr },
    });

    const genericNote = kwPlan.hasGeneric
      ? `현재 대표 키워드의 일반명(${kwPlan.generic.map((k) => "‘" + k + "’").join(", ")})을 지역+시술 조합으로 바꾼 5개입니다. 스마트플레이스 → 정보 탭 → 대표 키워드에 한 줄씩 넣어 주세요.`
      : kwPlan.isEmpty
        ? "플레이스 대표 키워드가 비어 있어 지역+시술 조합 5개를 제안합니다. 스마트플레이스 → 정보 탭 → 대표 키워드에 한 줄씩 넣어 주세요."
        : "현재 대표 키워드가 모두 지역+시술 조합이에요. 그대로 유지하면 됩니다.";
    items.push(kwItem("kw-basic", kwPlan.hasGeneric ? "① 대표 키워드 교체 완성본 (기본형)" : "① 대표 키워드 5개 (지역+시술 조합)", kwPlan.basic, genericNote));
    if (kwPlan.weddingFrom && kwPlan.wedding.join("\n") !== kwPlan.basic.join("\n")) {
      items.push(
        kwItem("kw-wedding", `① 대안 — 웨딩 강조형 (${kwPlan.weddingFrom} 자리에 ${kwPlan.weddingKw})`, kwPlan.wedding, "웨딩 상담·웨딩 시즌을 강조하고 싶을 때 기본형 대신 쓰는 대안입니다. 기본형과 대안 중 하나만 적용하세요.")
      );
    }

    const intro = `${ctx.district} ${ctx.neighborhood} 1인 네일샵 ${ctx.name}입니다. 100% 예약제 1:1 맞춤 시술로 기본 젤네일부터 자석젤, 시럽젤, 프렌치, 그라데이션, 글리터, 플라워아트, 트위드네일, 캐릭터아트까지 취향대로 합니다. 이달의 아트와 컬러 변경 가능, 발 페디큐어, 속눈썹 연장 함께 가능. 웨딩네일은 본식 전 상담 후 드레스에 맞춰 제안. 꼼꼼한 큐티클 케어와 예쁜 쉐입, 오래 가는 고급 젤 사용, 시술 도구 철저 소독. 당일 예약, 주말 영업 가능. 위치: ${ctx.roadLine} (${ctx.jibunLine}), ${ctx.landmark}, ${ctx.postOffice} 도보 ${ctx.postOfficeMin}분, ${ctx.stationExit} 도보 ${ctx.stationMin}분(${ctx.stationKm}). 주차: 전용 주차장 없음, ${ctx.parkingName}(${ctx.parkingAddr})에서 도보 ${ctx.parkingMin}분. 예약: 네이버 예약, 네이버 톡톡, 스마트콜, 예약금 2만 원, 시술일 2일 전까지 변경/취소 가능. 영업시간: ${ctx.hours}`;

    const road = `${ctx.roadLine} ${ctx.name} / ${ctx.neighborhood} 먹자골목 맞은편, 선문고 옆에 있습니다. ${ctx.postOffice}에서 도보 약 ${ctx.postOfficeMin}분, ${ctx.stationExit}에서 도보 약 ${ctx.stationMin}분(${ctx.stationKm}) 거리입니다. ※ 매장 전용 주차장은 없습니다. 자가용 이용 시 가장 가까운 ${ctx.parkingName}(${ctx.parkingAddr}, 도보 약 ${ctx.parkingMin}분)을 이용해 주세요. ${ctx.regionList.join(", ")} 인근에서 젤네일, 웨딩네일, 속눈썹 연장을 찾고 계시다면 편하게 방문해 주세요. 예약 및 문의는 네이버 예약 또는 인스타그램 프로필 링크를 이용해 주세요.`;

    const promo = `${ctx.neighborhood} 젤네일, 웨딩네일, 속눈썹 1:1 예약제, 주말 영업, ${ctx.parkingArea} 공영주차장 ${ctx.parkingMin}분`;
    const title = `${ctx.neighborhood} 젤네일 웨딩네일 1인샵 ${ctx.name}`;

    const curDescLen = smartPlaceCharCount(String(p.description || "").replace(/\s+/g, " ").trim()); // 상세 진단의 ‘소개글 분량’과 같은 기준(줄바꿈·연속 공백 1칸)
    const curRoadLen = smartPlaceCharCount(String(p.roadText || ""));
    const introNote = `현재 플레이스 소개글은 ${curDescLen}자${curDescLen > 600 ? " (600자 제한 초과)" : ""}입니다. 이 완성본은 ${smartPlaceCharCount(intro)}자입니다. 스마트플레이스 → 정보 탭 → 소개글(또는 상세 소개 설명)에 붙여넣으세요.`;
    const roadNote = `현재 오시는 길 등록 내용은 ${curRoadLen}자입니다. 이 완성본은 ${smartPlaceCharCount(road)}자입니다. 스마트플레이스 → 정보 탭 → 오시는 길에 붙여넣으세요.`;

    items.push({ id: "intro", title: "② 소개글 완성본 (소개글 · 상세 소개 설명 600자 제한 겸용)", kind: "text", text: intro, limit: 600, note: introNote, patch: { description: intro } });
    items.push({ id: "road", title: "③ 오시는 길 완성본", kind: "text", text: road, limit: null, note: roadNote, patch: { roadText: road } });
    items.push({ id: "promo", title: "④ 홍보문구 (50자 제한)", kind: "text", text: promo, limit: 50, note: "스마트플레이스 → 정보 탭 → 홍보문구에 붙여넣으세요. 50자 제한입니다.", patch: null });
    items.push({ id: "title", title: "⑤ 상세 소개 제목 (40자 제한)", kind: "text", text: title, limit: 40, note: "스마트플레이스 상세 소개 제목 칸에 붙여넣으세요. 40자 제한입니다.", patch: null });
    items.push({ id: "desc", title: "⑤ 상세 소개 설명 (600자 제한 · ②와 같은 문구)", kind: "text", text: intro, limit: 600, note: "상세 소개 ‘설명’ 칸에는 ② 소개글 완성본과 같은 문구를 그대로 넣습니다. 600자 제한입니다.", patch: { description: intro } });

    return { ctx, kwPlan, items };
  }

  // 완성 문구를 적용한 뒤의 상태를 가정해 실제 SEO 채점 함수로 점수를 다시 계산한다.
  function simulateDiagnosisWith(patch) {
    if (!state.place) return null;
    const p2 = Object.assign({}, state.place, patch || {});
    return computeDiagnosis(p2, state.feeds);
  }

  function diagnosisItemOk(diag, catKey, label) {
    if (!diag || !diag.cats) return null;
    const c = diag.cats.find((x) => x.key === catKey);
    if (!c) return null;
    const it = (c.items || []).find((x) => x.label === label);
    return it ? !!it.ok : null;
  }

  function renderSeoCopyCard() {
    const box = $("seoCopyList");
    const badge = $("seoCopyValidBadge");
    const summary = $("seoCopySummary");
    const audit = $("seoCopyAudit");
    if (!box) return;
    const p = state.place;
    const diag = state.diagnosis;
    if (!p || !diag) {
      box.innerHTML = `<div class="empty">플레이스 정보를 불러오면 실측값으로 만든 완성 문구가 표시됩니다.</div>`;
      if (badge) {
        badge.textContent = "검증 전";
        badge.className = "badge b-idle";
      }
      if (summary) summary.textContent = "플레이스 정보를 불러오면 실측값으로 완성 문구를 만듭니다.";
      if (audit) audit.textContent = "";
      return;
    }
    const base = diag.total;
    const copy = buildSmartPlaceCopy(p);
    const rows = copy.items.map((it) => {
      const text = sanitizeSmartPlaceText(it.text);
      const bad = findDisallowedChars(text);
      const len = smartPlaceCharCount(text);
      const kwCount = it.kind === "keywords" ? text.split("\n").filter(Boolean).length : null;
      const overLimit = it.limit != null && len > it.limit;
      const overCount = it.countLimit != null && kwCount != null && kwCount > it.countLimit;
      const hasId = text.indexOf(STORE.id) >= 0;
      let sim = null, after = null, delta = null;
      if (it.patch) {
        sim = simulateDiagnosisWith(it.patch);
        if (sim) {
          after = sim.total;
          delta = after - base;
        }
      }
      let note = it.note || "";
      const combining = diagnosisItemOk(sim, "cat2", "지역+시술 결합 표현");
      if ((it.id === "intro" || it.id === "desc") && combining === false) {
        note += ` 이 문구에는 ‘지역+시술 결합 표현’(예: ${copy.ctx.neighborhood}네일처럼 붙여 쓴 형태)이 없어 그 항목은 그대로 남아요. 첫 문장에 한 번 넣으면 보완됩니다.`;
      }
      return Object.assign({}, it, { text, bad, len, count: kwCount, over: overLimit || overCount, hasId, sim, after, delta, note });
    });

    let disallowedTotal = 0, overTotal = 0, idTotal = 0;
    rows.forEach((r) => {
      disallowedTotal += r.bad.length;
      if (r.over) overTotal++;
      if (r.hasId) idTotal++;
    });
    const okAll = disallowedTotal === 0 && overTotal === 0 && idTotal === 0;
    if (badge) {
      badge.textContent = okAll ? "허용문자 OK · 비허용 0건" : `비허용 ${disallowedTotal}건 · 제한 초과 ${overTotal}건`;
      badge.className = `badge ${okAll ? "b-ok" : "b-bad"}`;
    }

    // 모두 적용(기본형 키워드 + 소개글 + 오시는 길) 시 실제 점수 재계산
    const combined = {};
    ["kw-basic", "intro", "road"].forEach((id) => {
      const r = rows.find((x) => x.id === id);
      if (r && r.patch) Object.assign(combined, r.patch);
    });
    const allSim = simulateDiagnosisWith(combined);
    const allAfter = allSim ? allSim.total : null;
    const allDelta = allAfter != null ? allAfter - base : null;
    if (summary) {
      const dTxt = allDelta == null ? "" : allDelta > 0 ? ` (+${allDelta}점)` : allDelta < 0 ? ` (${allDelta}점)` : " (변화 없음)";
      summary.innerHTML = `<div>현재 <b>${base}점</b> → 완성 문구 모두 적용 시 <b>${allAfter != null ? allAfter + "점" : "–"}</b>${dTxt} <span class="sf">· 자체 추정 · ① 기본형 기준</span></div><div class="sf">실측 기준: 대표 키워드 ${copy.kwPlan.kwList.length}개 · 메뉴 ${(p.menus || []).length}개 · 영업시간 ${esc(copy.ctx.hours)} · 주소 ${esc(copy.ctx.roadLine)}</div>`;
    }

    box.innerHTML = rows
      .map((r) => {
        let scoreBadge;
        if (r.patch && r.after != null) {
          const cls = r.delta > 0 ? "b-ok" : r.delta < 0 ? "b-warn" : "b-idle";
          const dTxt = r.delta > 0 ? ` (+${r.delta}점)` : r.delta < 0 ? ` (${r.delta}점)` : " (변화 없음)";
          scoreBadge = `<span class="badge ${cls}">현재 ${base}점 → 적용 후 ${r.after}점${dTxt}</span>`;
        } else {
          scoreBadge = `<span class="badge b-idle">100점 채점 항목 밖 (점수 변화 없음)</span>`;
        }
        let lenBadge;
        if (r.kind === "keywords") {
          lenBadge = `<span class="badge ${r.over ? "b-bad" : "b-ok"}">키워드 ${r.count}/${r.countLimit}개 · ${r.len}자</span>`;
        } else if (r.limit != null) {
          lenBadge = `<span class="badge ${r.over ? "b-bad" : "b-ok"}">${r.len}/${r.limit}자</span>`;
        } else {
          lenBadge = `<span class="badge b-idle">${r.len}자</span>`;
        }
        const allowedBadge = r.bad.length
          ? `<span class="badge b-bad">비허용 ${r.bad.reduce((a, x) => a + x.count, 0)}건 (${r.bad.map((x) => esc(x.ch) + " " + x.code).join(", ")})</span>`
          : `<span class="badge b-ok">허용문자 OK</span>`;
        const idBadge = r.hasId ? `<span class="badge b-bad">플레이스 ID 포함</span>` : "";
        const body =
          r.kind === "keywords"
            ? `<div class="chip-row">${r.text.split("\n").filter(Boolean).map((k) => `<span class="seo-kw-chip">${esc(k)}</span>`).join("")}</div>`
            : `<p class="copy-text">${esc(r.text)}</p>`;
        return `<div class="copy-block seo-copy-block">
          <div class="copy-block-top"><h4>${esc(r.title)}</h4><button type="button" class="copy-btn" data-seo-copy-id="${esc(r.id)}">바로 복사</button></div>
          <div class="seo-copy-badges">${scoreBadge}${lenBadge}${allowedBadge}${idBadge}</div>
          ${body}
          ${r.note ? `<p class="tiny">${esc(r.note)}</p>` : ""}
        </div>`;
      })
      .join("");

    state.seoCopyTexts = {};
    rows.forEach((r) => {
      state.seoCopyTexts[r.id] = r.text;
    });
    box.querySelectorAll("[data-seo-copy-id]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.getAttribute("data-seo-copy-id");
        const text = (state.seoCopyTexts || {})[id];
        if (text != null) copyText(text, btn);
      });
    });

    if (audit) {
      audit.textContent = `자동 검증 — 복사 문구 ${rows.length}종: 비허용 문자 ${disallowedTotal}건 · 글자수 제한 초과 ${overTotal}건 · 플레이스 ID 노출 ${idTotal}건 · ${rows.map((r) => `${r.id} ${r.len}자`).join(" · ")}`;
    }
  }

  function computeDiagnosis(place, feeds) {
    if (!place) return null;
    const desc = place.description || "";
    const road = place.roadText || "";
    const nDesc = normText(desc);
    const nRoad = normText(road);
    const cats = [];

    // ---------- cat1: 대표 키워드 5개 적합도 (25) ----------
    // 지역+시술 조합 5점 · 지역만 3점 · 일반명(지역 없음) 2점 · 기타 1점
    const kwList = (place.keywordList || []).slice(0, 5);
    let c1 = 0;
    const c1Items = [];
    for (let i = 0; i < 5; i++) {
      const kw = kwList[i];
      if (!kw) {
        c1Items.push({
          label: `대표 키워드 슬롯 ${i + 1}`,
          ok: false,
          note: "비어 있음 · 플레이스 정보 탭에서 추가 필요",
          fix: "플레이스 정보 탭의 대표 키워드를 5개 모두 채워 주세요. ‘지역+시술’ 조합이 가장 좋아요.",
          effort: "5분",
          quick: true,
          where: "스마트플레이스 → 정보 탭 → 대표 키워드",
        });
        continue;
      }
      const nk = normText(kw);
      const hasRegion = REGION_WORDS.some((r) => nk.includes(r));
      const hasService = SERVICE_WORDS.some((s) => nk.includes(s));
      let pts = 1;
      let type = "기타";
      let ok = false;
      if (hasRegion && hasService) {
        pts = 5;
        type = "지역+시술 조합";
        ok = true;
      } else if (hasService) {
        pts = 2;
        type = "일반명(지역 없음)";
      } else if (hasRegion) {
        pts = 3;
        type = "지역만(시술 없음)";
      }
      c1 += pts;
      const where = [];
      if (nDesc.includes(nk)) where.push("소개글");
      else if (hasRegion && hasService && REGION_WORDS.some((r) => nDesc.includes(r)) && SERVICE_WORDS.some((s) => nDesc.includes(s))) where.push("소개글(지역·시술어)");
      if (nRoad.includes(nk)) where.push("오시는 길");
      else if (hasRegion && REGION_WORDS.some((r) => nRoad.includes(r))) where.push("오시는 길(지역어)");
      if (normText(place.name).includes(nk)) where.push("상호");

      let fix = null;
      let effort = null;
      if (!ok) {
        const rec = suggestReplacementKeyword(kwList);
        const recText = rec.length ? rec.map((r) => `‘${r}’`).join(" 또는 ") : "지역+시술 조합";
        if (hasService && !hasRegion) {
          fix = `‘${kw}’ 키워드는 지역이 없는 일반명이라 검색 범위가 넓어 경쟁이 불리해요. → ${recText} 같은 지역+시술 조합으로 교체 추천`;
        } else {
          fix = `‘${kw}’ 키워드에는 시술 단어가 없어요. → ${recText}처럼 시술명을 붙인 조합으로 교체 추천`;
        }
        effort = "5분";
      }
      c1Items.push({
        label: kw,
        ok,
        note: `${type} · ${pts}점 · ${where.length ? "배치: " + where.join(" · ") : "소개글·오시는 길에 직접 없음"}`,
        fix,
        effort,
        quick: !!fix,
        where: fix ? "스마트플레이스 → 정보 탭 → 대표 키워드" : null,
      });
    }
    cats.push({ key: "cat1", title: CAT_META.cat1.title, score: c1, max: CAT_META.cat1.max, items: c1Items });

    // ---------- cat2: 소개글 · 오시는 길 키워드 밀도 (20) ----------
    let c2 = 0;
    const c2Items = [];
    const dl = desc.replace(/\s+/g, " ").trim().length;
    const a = dl >= 300 ? 4 : dl >= 150 ? 3 : dl >= 80 ? 2 : dl > 0 ? 1 : 0;
    c2 += a;
    c2Items.push({
      label: "소개글 분량",
      ok: a >= 3,
      note: `${dl}자 · 권장 150자 이상(300자 이상이면 만점)`,
      fix: a < 3 ? "소개글을 150자 이상으로, 시술 종류·특징·찾아오시는 길 순서로 정리해 주세요." : null,
      effort: a < 3 ? "10분" : null,
      quick: a < 3,
      where: a < 3 ? "스마트플레이스 → 정보 탭 → 소개글" : null,
    });

    const regionHits = REGION_WORDS.filter((r) => nDesc.includes(r));
    const b = regionHits.length >= 3 ? 4 : regionHits.length === 2 ? 3 : regionHits.length === 1 ? 1 : 0;
    c2 += b;
    c2Items.push({
      label: "소개글 지역 키워드",
      ok: b >= 3,
      note: regionHits.length ? `${regionHits.join(" · ")} (${regionHits.length}개 · 3개 이상이면 만점)` : "없음",
      fix: b < 3 ? "소개글에 독산동·금천구·독산역·가산동·시흥동 중 3개 이상을 자연스럽게 넣어 주세요." : null,
      effort: b < 3 ? "10분" : null,
      quick: b < 3,
      where: b < 3 ? "스마트플레이스 → 정보 탭 → 소개글" : null,
    });

    const serviceHits = NICHE_SERVICES.filter((s) => nDesc.includes(s));
    const c = Math.min(3, serviceHits.length);
    c2 += c;
    const missingSvc = NICHE_SERVICES.filter((s) => !serviceHits.includes(s) && s !== "네일샵" && s !== "속눈썹");
    c2Items.push({
      label: "소개글 시술 키워드",
      ok: c >= 3,
      note: serviceHits.length
        ? `${serviceHits.join(" · ")} (${serviceHits.length}개 · 3개 이상이면 만점)` + (missingSvc.length ? ` · 언급 없음: ${missingSvc.join(", ")}` : "")
        : "없음",
      fix: c < 3 ? "젤네일·페디큐어·웨딩네일·속눈썹연장 중 실제로 하는 시술을 소개글에 적어 주세요." : null,
      effort: c < 3 ? "10분" : null,
      quick: c < 3,
      where: c < 3 ? "스마트플레이스 → 정보 탭 → 소개글" : null,
    });

    const combinedHits = ["독산동네일", "금천구네일", "시흥동네일", "독산역네일", "가산동네일", "가산네일"].filter((x) => nDesc.includes(x));
    const comb = combinedHits.length ? 2 : 0;
    c2 += comb;
    c2Items.push({
      label: "지역+시술 결합 표현",
      ok: comb > 0,
      note: combinedHits.length ? `소개글에 ‘${combinedHits[0]}’ 형태 포함` : "‘독산동 네일’처럼 붙여 쓴 표현 없음",
      fix: comb === 0 ? "소개글 첫 문단에 ‘독산동 네일샵 그린네일’처럼 지역+시술을 붙여 쓴 표현을 한 번 넣어 주세요." : null,
      effort: comb === 0 ? "5분" : null,
      quick: comb === 0,
      where: comb === 0 ? "스마트플레이스 → 정보 탭 → 소개글" : null,
    });

    const regionOcc = REGION_WORDS.reduce((s, r) => s + countOcc(nDesc, r), 0);
    let restDesc = nDesc;
    let serviceOcc = 0;
    ["웨딩네일", "젤네일", "페디큐어", "패디큐어", "페디", "속눈썹", "네일샵", "네일아트", "네일"].forEach((w) => {
      const k = countOcc(restDesc, w);
      serviceOcc += k;
      if (k) restDesc = restDesc.split(w).join(" ");
    });
    const dens = dl > 0 ? ((regionOcc + serviceOcc) / dl) * 100 : 0;
    const densPts = dl === 0 ? 0 : dens >= 1 && dens <= 5 ? 2 : dens < 0.5 ? 0 : 1;
    c2 += densPts;
    c2Items.push({
      label: "소개글 키워드 밀도",
      ok: densPts >= 2,
      note: `${dens.toFixed(1)}회/100자 (지역 ${regionOcc}회 · 시술 ${serviceOcc}회) · 권장 1~5회`,
      fix: densPts < 2 ? (dens > 5 ? "같은 키워드가 너무 자주 반복돼 광고성 문구로 보일 수 있어요. 문장을 자연스럽게 다듬어 주세요." : "지역·시술 키워드가 부족해요. 첫 문단과 마지막 문단에 한 번씩 자연스럽게 넣어 주세요.") : null,
      effort: densPts < 2 ? "10분" : null,
      quick: densPts < 2,
      where: densPts < 2 ? "스마트플레이스 → 정보 탭 → 소개글" : null,
    });

    const roadRegion = REGION_WORDS.some((r) => nRoad.includes(r));
    const roadLandmark = ["도보", "역", "출구", "맞은편", "옆"].some((x) => nRoad.includes(x));
    const d = roadRegion && roadLandmark ? 3 : roadRegion || roadLandmark ? 1 : 0;
    c2 += d;
    c2Items.push({
      label: "오시는 길 지역·랜드마크",
      ok: d >= 3,
      note: road ? `${roadRegion ? "지역 ✓" : "지역 ✗"} · ${roadLandmark ? "도보/랜드마크 ✓" : "도보/랜드마크 ✗"}` : "오시는 길 정보 없음",
      fix: d < 3 ? "오시는 길에 ‘독산동 OO 도보 N분 · OO 맞은편’처럼 지역명과 랜드마크를 함께 적어 주세요." : null,
      effort: d < 3 ? "5분" : null,
      quick: d < 3,
      where: d < 3 ? "스마트플레이스 → 정보 탭 → 오시는 길" : null,
    });
    const e = nRoad.includes("주차") ? 2 : 0;
    c2 += e;
    c2Items.push({
      label: "오시는 길 주차 안내",
      ok: e > 0,
      note: e ? "주차 안내 있음" : "주차 안내 없음",
      fix: e < 2 ? "주차 가능 여부와 주변 공영주차장 이름·도보 거리를 한 줄 넣어 주세요." : null,
      effort: e < 2 ? "5분" : null,
      quick: e < 2,
      where: e < 2 ? "스마트플레이스 → 정보 탭 → 오시는 길" : null,
    });
    cats.push({ key: "cat2", title: CAT_META.cat2.title, score: c2, max: CAT_META.cat2.max, items: c2Items });

    // ---------- cat3: 소식 · 쿠폰 최신성 (20) ----------
    let c3 = 0;
    const c3Items = [];
    const f = feeds || {};
    const days = f.latestFeedDaysAgo;
    const p1 = days == null ? 0 : days <= 3 ? 7 : days <= 7 ? 5 : days <= 14 ? 3 : days <= 30 ? 1 : 0;
    c3 += p1;
    c3Items.push({
      label: "최신 소식 발행일",
      ok: p1 >= 5,
      note: days != null ? `${fmtDateStr(f.latestFeedDate)} · ${days}일 전 (${p1}점) · 권장: 7일 이내` : "소식 정보를 불러오지 못했거나 발행 이력 없음",
      fix: p1 < 5 ? "7일 이내로 새 소식을 올려 주세요. ‘실행 도우미’의 소식 글감 예시를 바로 쓸 수 있어요." : null,
      effort: p1 < 5 ? "10분" : null,
      quick: p1 < 5 && days != null,
      where: p1 < 5 ? "스마트플레이스 → 소식 → 새 소식 작성" : null,
    });
    const recent7 = f.recent7d != null ? Number(f.recent7d) : days != null && days <= 7 ? 1 : 0;
    const p7 = recent7 >= 1 ? 3 : 0;
    c3 += p7;
    c3Items.push({
      label: "최근 7일 소식 수",
      ok: p7 > 0,
      note: `${recent7}건 · 권장: 최근 7일 안에 1건 이상`,
      fix: p7 === 0 ? "이번 주 안에 소식 1건을 올려 ‘최근 활동’ 신호를 만들어 주세요." : null,
      effort: p7 === 0 ? "10분" : null,
      quick: p7 === 0,
      where: p7 === 0 ? "스마트플레이스 → 소식 → 새 소식 작성" : null,
    });
    const recent = Number(f.recent30d || 0);
    const p2 = recent >= 6 ? 5 : recent >= 4 ? 4 : recent >= 2 ? 2 : recent === 1 ? 1 : 0;
    c3 += p2;
    c3Items.push({
      label: "최근 30일 소식 수",
      ok: p2 >= 4,
      note: `${recent}건 · 목표 주 1회 이상(월 4건+) (${p2}점)`,
      fix: p2 < 4 ? `최근 30일 소식이 ${recent}건이에요. 주 1회(월 4건) 이상으로 늘려 보세요.` : null,
      effort: p2 < 4 ? "주 1회" : null,
      quick: false,
      where: p2 < 4 ? "스마트플레이스 → 소식" : null,
    });
    const cnt = Number(f.feedCount || 0);
    const p3 = cnt >= 12 ? 2 : cnt >= 5 ? 1 : 0;
    c3 += p3;
    c3Items.push({ label: "소식 누적", ok: p3 >= 1, note: `${cnt}건 누적 (${p3}점)`, fix: null, effort: null, quick: false, where: null });
    const cp = Number(place.couponCount || 0);
    const p4 = cp > 0 ? 3 : 0;
    c3 += p4;
    c3Items.push({
      label: "쿠폰 운영",
      ok: p4 > 0,
      note: cp > 0 ? `쿠폰 ${cp}개 운영 중` : "등록된 쿠폰 없음",
      fix: p4 === 0 ? "첫 방문·리뷰 작성 쿠폰을 등록해 플레이스 첫 화면의 혜택을 만들어 주세요." : null,
      effort: p4 === 0 ? "10분" : null,
      quick: p4 === 0,
      where: p4 === 0 ? "스마트플레이스 → 쿠폰" : null,
    });
    cats.push({ key: "cat3", title: CAT_META.cat3.title, score: c3, max: CAT_META.cat3.max, items: c3Items });

    // ---------- cat4: 메뉴 · 가격표 · 스타일 사진 (20) ----------
    let c4 = 0;
    const c4Items = [];
    const menus = place.menus || [];
    const mn = menus.length;
    const m1 = mn >= 5 ? 4 : mn >= 3 ? 3 : mn >= 1 ? 1 : 0;
    c4 += m1;
    c4Items.push({
      label: "메뉴 등록 수",
      ok: m1 >= 4,
      note: `${mn}개 · 권장 5개 이상`,
      fix: m1 < 4 ? `대표 메뉴가 ${mn}개예요. 원컬러·아트·자석젤·패디·속눈썹연장 중 실제 시술을 5개 이상 등록해 주세요.` : null,
      effort: m1 < 4 ? "10분" : null,
      quick: m1 < 4,
      where: m1 < 4 ? "스마트플레이스 → 메뉴 → 메뉴 편집" : null,
    });
    const priced = menus.filter((m) => m.price && /\d/.test(String(m.price))).length;
    const m2 = mn === 0 ? 0 : priced === mn ? 3 : priced > 0 ? 1 : 0;
    c4 += m2;
    c4Items.push({
      label: "가격 표기",
      ok: m2 >= 3,
      note: mn ? `${priced}/${mn}개 가격 표시` : "메뉴 없음",
      fix: m2 < 3 && mn > 0 ? "가격이 비어 있는 메뉴에 가격을 채워 주세요." : null,
      effort: m2 < 3 && mn > 0 ? "5분" : null,
      quick: m2 < 3 && mn > 0,
      where: m2 < 3 && mn > 0 ? "스마트플레이스 → 메뉴 → 메뉴 편집" : null,
    });
    const menuImgMissing = !!(place.missing && place.missing.menuImage);
    const m3 = mn === 0 ? 0 : menuImgMissing ? 0 : 3;
    c4 += m3;
    c4Items.push({
      label: "메뉴 사진",
      ok: m3 >= 3,
      note: mn === 0 ? "메뉴 없음" : menuImgMissing ? "플레이스에서 ‘메뉴 사진 누락’으로 표시됨" : "메뉴 사진 있음",
      fix: m3 < 3 && mn > 0 ? "대표 메뉴 3개의 시술 사진을 메뉴 사진으로 등록해 주세요(플레이스가 메뉴 사진 누락으로 표시하고 있어요)." : null,
      effort: m3 < 3 && mn > 0 ? "10분" : null,
      quick: m3 < 3 && mn > 0,
      where: m3 < 3 && mn > 0 ? "스마트플레이스 → 메뉴 → 메뉴별 사진 등록" : null,
    });
    const stl = Number(place.stylesTotal || 0);
    const m4 = stl >= 50 ? 4 : stl >= 20 ? 3 : stl >= 10 ? 2 : stl > 0 ? 1 : 0;
    c4 += m4;
    c4Items.push({
      label: "시술 스타일 사진 수",
      ok: m4 >= 3,
      note: `${fmtInt(stl)}장 (${m4}점) · 50장 이상이면 만점`,
      fix: m4 < 3 ? "시술 직후 사진을 스타일(시술사진)로 꾸준히 올려 주세요. 주 2회 이상이 목표예요." : null,
      effort: m4 < 3 ? "주 1회" : null,
      quick: false,
      where: m4 < 3 ? "스마트플레이스 → 사진 → 스타일" : null,
    });
    let photoDays = null;
    if (place.photoDates && place.photoDates.length) {
      const m = String(place.photoDates[0]).match(/(\d{4})\.(\d{2})\.(\d{2})/);
      if (m) photoDays = daysBetween(`${m[1]}-${m[2]}-${m[3]}`);
    }
    const m5 = photoDays == null ? 0 : photoDays <= 7 ? 3 : photoDays <= 30 ? 2 : photoDays <= 90 ? 1 : 0;
    c4 += m5;
    c4Items.push({
      label: "최근 사진 업로드",
      ok: m5 >= 2,
      note: photoDays != null ? `${photoDays}일 전 사진 (상단 사진 기준) · 권장 30일 이내` : "최근 사진 확인 불가",
      fix: m5 < 2 ? "최근 30일 안에 새 시술 사진을 올려 플레이스가 살아 있음을 보여 주세요." : null,
      effort: m5 < 2 ? "10분" : null,
      quick: m5 < 2 && photoDays != null,
      where: m5 < 2 ? "스마트플레이스 → 사진 → 스타일" : null,
    });
    const ph = place.photos || {};
    const biz = Number(ph.business || 0);
    const rev = Number(ph.placeReview || 0) + Number(ph.cp0 || 0);
    const m6 = biz > 0 && rev > 0 ? 3 : biz > 0 || rev > 0 ? 1 : 0;
    c4 += m6;
    c4Items.push({
      label: "업체·리뷰 사진 표본",
      ok: m6 >= 3,
      note: `업체 ${biz} · 리뷰 ${rev} (상단 사진 표본 기준)`,
      fix: m6 < 3 ? "매장 내부·시술 사진을 업체 사진으로 올리고, 방문자 사진 리뷰를 유도해 주세요." : null,
      effort: m6 < 3 ? "10분" : null,
      quick: m6 < 3,
      where: m6 < 3 ? "스마트플레이스 → 사진 → 업체 사진" : null,
    });
    cats.push({ key: "cat4", title: CAT_META.cat4.title, score: c4, max: CAT_META.cat4.max, items: c4Items });

    // ---------- cat5: 리뷰 기반 (15) ----------
    let c5 = 0;
    const c5Items = [];
    const vr = Number(place.visitorReviews || 0);
    const r1 = vr >= 300 ? 5 : vr >= 150 ? 4 : vr >= 100 ? 3 : vr >= 50 ? 2 : vr >= 20 ? 1 : 0;
    c5 += r1;
    c5Items.push({
      label: "방문자 리뷰 수",
      ok: r1 >= 4,
      note: `${fmtInt(vr)}개 (${r1}점) · 300개 이상이면 만점` + (vr < 300 ? ` · 만점까지 +${fmtInt(300 - vr)}개` : ""),
      fix: r1 < 4 ? `방문자 리뷰를 150개 이상으로 늘려 보세요(+${fmtInt(Math.max(0, 150 - vr))}개). 시술 후 사진 리뷰 작성을 자연스럽게 안내해 주세요.` : null,
      effort: r1 < 4 ? "꾸준히" : null,
      quick: false,
      where: r1 < 4 ? "시술 후 리뷰 안내" : null,
    });
    const sc = place.visitorScore == null ? null : Number(place.visitorScore);
    const r2 = sc == null ? 0 : sc >= 4.9 ? 3 : sc >= 4.8 ? 2 : sc >= 4.5 ? 1 : 0;
    c5 += r2;
    c5Items.push({
      label: "평점",
      ok: r2 >= 3,
      note: sc != null ? `${sc.toFixed(2)} / 5 (${r2}점) · 4.9 이상이면 만점` : "평점 없음",
      fix: r2 < 3 ? "아쉬운 리뷰에는 빠르게 답글과 보수 안내로 신뢰를 회복해 주세요." : null,
      effort: r2 < 3 ? "꾸준히" : null,
      quick: false,
      where: null,
    });
    const br = Number(place.blogReviews || 0);
    const r3 = br >= 30 ? 4 : br >= 15 ? 3 : br >= 5 ? 2 : br >= 1 ? 1 : 0;
    c5 += r3;
    c5Items.push({
      label: "블로그 리뷰",
      ok: r3 >= 3,
      note: `${fmtInt(br)}개 (${r3}점) · 30개 이상이면 만점` + (br < 30 ? ` · 만점까지 +${fmtInt(30 - br)}개` : ""),
      fix: r3 < 3 ? "블로그 후기를 쓰는 고객에게 시술 사진과 함께 플레이스 ‘블로그 리뷰’ 연결을 안내해 보세요." : null,
      effort: r3 < 3 ? "꾸준히" : null,
      quick: false,
      where: r3 < 3 ? "블로그 후기 → 플레이스 연결" : null,
    });
    const ir = Number(place.imageReviews || 0);
    const ar = Number(place.reviewAuthors || 0);
    const ratio = vr > 0 ? Math.round((ir / vr) * 100) : 0;
    const r4 = ir > 0 && ar >= 30 ? 3 : ir > 0 ? 2 : 0;
    c5 += r4;
    c5Items.push({
      label: "사진 리뷰 · 작성자",
      ok: r4 >= 2,
      note: `사진 리뷰 ${fmtInt(ir)}(${ratio}%) · 작성자 ${fmtInt(ar)}명 (${r4}점)`,
      fix: r4 < 2 ? "사진 리뷰를 유도해 플레이스 첫 화면에 시술 사진이 보이게 해 주세요." : null,
      effort: r4 < 2 ? "꾸준히" : null,
      quick: false,
      where: null,
    });
    cats.push({ key: "cat5", title: CAT_META.cat5.title, score: c5, max: CAT_META.cat5.max, items: c5Items });

    const total = cats.reduce((a, c) => a + c.score, 0);
    const grade = total >= 85 ? "매우 좋음" : total >= 70 ? "좋음" : total >= 55 ? "보통" : total >= 40 ? "보완 필요" : "기초 보강";
    const gradeCls = total >= 85 ? "b-ok" : total >= 70 ? "b-key" : total >= 55 ? "b-mid" : total >= 40 ? "b-warn" : "b-bad";

    // 보완 항목 — 점수 손실(cat.max - score)이 큰 순서
    const fixes = [];
    cats.forEach((c) => {
      c.items.forEach((it) => {
        if (!it.ok && it.fix) {
          fixes.push({
            cat: c.title,
            catKey: c.key,
            label: it.label,
            fix: it.fix,
            gap: c.max - c.score,
            effort: it.effort || "",
            quick: !!it.quick,
            where: it.where || "",
          });
        }
      });
    });
    fixes.sort((a, b) => b.gap - a.gap);

    // 바로 고칠 수 있는 항목(5분 → 10분) / 꾸준히 쌓는 항목
    const effortRank = (e) => (e === "5분" ? 0 : e === "10분" ? 1 : 2);
    const quickFixes = fixes
      .filter((x) => x.quick)
      .sort((a, b) => effortRank(a.effort) - effortRank(b.effort) || b.gap - a.gap);
    const steadyFixes = fixes.filter((x) => !x.quick);

    return { total, grade, gradeCls, cats, fixes, quickFixes, steadyFixes };
  }

  function renderRing(svgEl, value, max) {
    if (!svgEl) return;
    const total = Math.max(0, Math.min(max, Number(value) || 0));
    const pct = total / max;
    const r = 48;
    const c = 2 * Math.PI * r;
    const color = pct >= 0.85 ? "var(--green)" : pct >= 0.7 ? "var(--key)" : pct >= 0.55 ? "var(--blue)" : pct >= 0.4 ? "var(--amber)" : "var(--red)";
    svgEl.innerHTML = `
      <circle cx="60" cy="60" r="${r}" fill="none" stroke="var(--fill)" stroke-width="11"/>
      <circle cx="60" cy="60" r="${r}" fill="none" stroke="${color}" stroke-width="11" stroke-linecap="round"
        stroke-dasharray="${(c * pct).toFixed(1)} ${c.toFixed(1)}" transform="rotate(-90 60 60)"/>
      <text x="60" y="66" text-anchor="middle" font-size="24" font-weight="800" fill="var(--text)">${Math.round(total)}</text>`;
  }

  function renderSeo() {
    const p = state.place;
    const diag = computeDiagnosis(p, state.feeds);
    state.diagnosis = diag;
    const catsBox = $("seoCats");
    const detailsBox = $("seoDetails");
    const fixesBox = $("seoFixes");
    const quickBox = $("seoQuickList");
    const steadyBox = $("seoSteadyList");
    if (!catsBox || !detailsBox || !fixesBox) return;
    if (!diag) {
      $("seoTotal").innerHTML = "–<small>/100</small>";
      $("seoGrade").textContent = "진단 전";
      $("seoGrade").className = "badge b-idle";
      renderRing($("seoRing"), 0, 100);
      if (quickBox) quickBox.innerHTML = `<div class="empty">플레이스 정보를 불러오면 표시됩니다.</div>`;
      if (steadyBox) steadyBox.innerHTML = "";
      renderSeoCopyCard();
      return;
    }
    $("seoTotal").innerHTML = `${diag.total}<small>/100</small>`;
    const g = $("seoGrade");
    g.textContent = diag.grade;
    g.className = `badge ${diag.gradeCls}`;
    renderRing($("seoRing"), diag.total, 100);
    const ts = state.placeMeta.lastTs || Date.now();
    $("seoTimestamp").textContent = `${state.placeMeta.fromLast ? "이전 기록 " : ""}${fmtShort(ts)} 기준${state.feedsMeta.fromLast ? " · 소식은 이전 기록" : ""}`;

    catsBox.innerHTML = diag.cats
      .map((c) => {
        const pct = Math.round((c.score / c.max) * 100);
        const cls = pct >= 80 ? "ok" : pct >= 60 ? "" : pct >= 40 ? "warn" : "bad";
        const badge = pct >= 80 ? `<span class="badge b-ok">충족</span>` : pct >= 60 ? `<span class="badge b-mid">양호</span>` : pct >= 40 ? `<span class="badge b-warn">보완 필요</span>` : `<span class="badge b-bad">부족</span>`;
        return `<div class="cat-row"><div class="cat-top"><span>${esc(c.title)} ${badge}</span><span>${c.score} / ${c.max}</span></div>
          <div class="mini-bar ${cls}"><i style="width:${pct}%"></i></div></div>`;
      })
      .join("");

    detailsBox.innerHTML = diag.cats
      .map((c) => {
        const items = c.items
          .map(
            (it) => `<div class="chk-item" style="cursor:default">
              <span style="flex-shrink:0;font-weight:800;color:${it.ok ? "var(--green)" : "var(--amber)"}">${it.ok ? "✓" : "!"}</span>
              <span class="chk-text"><b>${esc(it.label)}</b><span>${esc(it.note)}</span></span></div>`
          )
          .join("");
        return `<div class="row" style="gap:8px"><div class="row-top"><p class="row-title">${esc(c.title)}</p><b>${c.score} / ${c.max}</b></div>${items}</div>`;
      })
      .join("");

    if (quickBox) {
      if (diag.quickFixes.length) {
        quickBox.innerHTML = diag.quickFixes
          .map(
            (fx, i) => `<div class="row" style="gap:4px">
              <div class="row-top"><p class="row-title" style="font-size:13.5px">${i + 1}. ${esc(fx.label)} <span class="badge b-warn">${esc(fx.effort || "바로")}</span></p></div>
              <p class="row-sub">${esc(fx.fix)}</p>
              <p class="tiny">경로: ${esc(fx.where || fx.cat)}</p>
            </div>`
          )
          .join("");
      } else {
        quickBox.innerHTML = `<div class="empty">지금은 5~10분 안에 고칠 항목이 없어요.</div>`;
      }
    }
    if (steadyBox) {
      steadyBox.innerHTML = diag.steadyFixes.length
        ? diag.steadyFixes
            .map(
              (fx, i) => `<div class="row" style="gap:4px">
                <div class="row-top"><p class="row-title" style="font-size:13.5px">${i + 1}. ${esc(fx.label)} <span class="badge b-idle">${esc(fx.effort || "꾸준히")}</span></p></div>
                <p class="row-sub">${esc(fx.fix)}</p>
              </div>`
            )
            .join("")
        : `<div class="empty">꾸준히 쌓으면 좋아지는 항목은 지금 모두 충족하고 있어요.</div>`;
    }

    if (diag.fixes.length) {
      fixesBox.innerHTML = `<div class="notice-box info" style="margin-top:4px"><b>보완 포인트 TOP ${Math.min(5, diag.fixes.length)}</b><div class="chk-list" style="margin-top:8px">${diag.fixes
        .slice(0, 5)
        .map((fx) => `<div style="background:var(--card);border-radius:10px;padding:10px 12px;color:var(--text);font-weight:500;line-height:1.55"><b>${esc(fx.label)}</b> — ${esc(fx.fix)}</div>`)
        .join("")}</div><div style="margin-top:10px"><button type="button" class="btn-sm btn-key" data-goto-helper="1">실행 도우미에서 문구 복사하기 →</button></div></div>`;
      const b = fixesBox.querySelector("[data-goto-helper]");
      if (b) b.addEventListener("click", () => switchTab("helper"));
    } else {
      fixesBox.innerHTML = `<div class="notice-box info">큰 보완 포인트가 없어요. 지금처럼 소식·사진·리뷰를 꾸준히 챙겨 주세요.</div>`;
    }

    renderSeoCopyCard();
    renderChecklists();
    renderReviewTrend();
  }

  // ---------------------------------------------------------------------------
  // 체크리스트 (localStorage)
  // ---------------------------------------------------------------------------
  function renderChkList(containerId, defs, storageKey) {
    const box = $(containerId);
    if (!box) return;
    const saved = storageGet(storageKey, {}) || {};
    box.innerHTML = defs
      .map((d) => {
        const on = !!saved[d.id];
        return `<label class="chk-item ${on ? "done" : ""}"><input type="checkbox" data-chk-key="${esc(storageKey)}" data-chk-id="${esc(d.id)}" ${on ? "checked" : ""}>
          <span class="chk-text"><b>${esc(d.title)}</b><span>${esc(d.desc)}</span></span></label>`;
      })
      .join("");
    box.querySelectorAll("input[data-chk-id]").forEach((inp) => {
      inp.addEventListener("change", () => {
        const key = inp.getAttribute("data-chk-key");
        const id = inp.getAttribute("data-chk-id");
        const st = storageGet(key, {}) || {};
        st[id] = inp.checked;
        storageSet(key, st);
        renderChkList(containerId, defs, storageKey);
        if (storageKey === LS.seoChecklist) renderSeoChecklistProgress();
      });
    });
  }

  function renderSeoChecklistProgress() {
    const el = $("seoChecklistProgress");
    if (!el) return;
    const saved = storageGet(LS.seoChecklist, {}) || {};
    const done = SEO_CHECKLIST.filter((d) => saved[d.id]).length;
    el.textContent = `${done} / ${SEO_CHECKLIST.length} 완료`;
  }

  function renderChecklists() {
    let prog = $("seoChecklistProgress");
    if (!prog) {
      prog = document.createElement("div");
      prog.id = "seoChecklistProgress";
      prog.className = "badge b-idle";
      const box = $("seoChecklist");
      if (box && box.parentNode) box.parentNode.insertBefore(prog, box);
    }
    renderChkList("seoChecklist", SEO_CHECKLIST, LS.seoChecklist);
    renderSeoChecklistProgress();
    renderChkList("replyChecklist", REPLY_CHECKLIST, LS.replyChecklist);
  }

  // ---------------------------------------------------------------------------
  // 리뷰 추이 (localStorage)
  // ---------------------------------------------------------------------------
  function getReviewHistory() {
    const a = storageGet(LS.reviewHistory, []);
    return Array.isArray(a) ? a : [];
  }
  function maybePushReviewSnapshot(place) {
    if (!place) return;
    const arr = getReviewHistory();
    const last = arr[arr.length - 1];
    const now = Date.now();
    const cur = { ts: now, visitor: Number(place.visitorReviews || 0), blog: Number(place.blogReviews || 0), score: place.visitorScore == null ? null : Number(place.visitorScore) };
    if (!last || last.visitor !== cur.visitor || last.blog !== cur.blog || last.score !== cur.score || now - last.ts > 24 * 3600 * 1000) {
      arr.push(cur);
      storageSet(LS.reviewHistory, arr.slice(-60));
    }
    renderReviewTrend();
  }
  function forcePushReviewSnapshot() {
    if (!state.place) {
      showToast("플레이스 정보를 먼저 불러와 주세요");
      return;
    }
    const arr = getReviewHistory();
    const now = Date.now();
    const p = state.place;
    arr.push({ ts: now, visitor: Number(p.visitorReviews || 0), blog: Number(p.blogReviews || 0), score: p.visitorScore == null ? null : Number(p.visitorScore) });
    storageSet(LS.reviewHistory, arr.slice(-60));
    renderReviewTrend();
    showToast("현재 리뷰 수치를 기록했어요");
  }

  function svgSimpleBars(items, opts) {
    // items: [{label, value, display}] — 값은 하나의 축
    const o = opts || {};
    const W = 640, H = 150, padL = 8, padR = 8, padT = 22, padB = 26;
    if (!items.length) return "";
    const max = Math.max(...items.map((i) => Number(i.value) || 0), 1);
    const slot = (W - padL - padR) / items.length;
    const bw = Math.min(44, Math.max(6, slot * 0.58));
    const bars = items
      .map((it, idx) => {
        const cx = padL + slot * idx + slot / 2;
        const h = ((Number(it.value) || 0) / max) * (H - padT - padB);
        const y = H - padB - h;
        const showLbl = items.length <= 10 || idx % Math.ceil(items.length / 10) === 0;
        return `<rect x="${cx - bw / 2}" y="${y}" width="${bw}" height="${Math.max(1, h)}" rx="4" fill="${it.color || o.color || "var(--key)"}"/>` +
          `<text x="${cx}" y="${y - 5}" text-anchor="middle" font-size="11" font-weight="700" fill="var(--quiet)">${esc(it.display != null ? it.display : it.value)}</text>` +
          (showLbl ? `<text x="${cx}" y="${H - 8}" text-anchor="middle" font-size="10.5" fill="var(--faint)">${esc(it.label)}</text>` : "");
      })
      .join("");
    return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(o.aria || "막대 그래프")}"><line x1="${padL}" x2="${W - padR}" y1="${H - padB}" y2="${H - padB}" stroke="var(--line)" stroke-width="1"/>${bars}</svg>`;
  }

  function renderReviewTrend() {
    const chart = $("reviewTrendChart");
    const body = $("reviewSnapBody");
    if (!chart || !body) return;
    const arr = getReviewHistory();
    if (!arr.length) {
      chart.innerHTML = `<div class="empty">기록이 쌓이면 추이 그래프가 표시됩니다.</div>`;
      body.innerHTML = `<tr><td colspan="5"><div class="empty">아직 기록이 없습니다.</div></td></tr>`;
      return;
    }
    const recent = arr.slice(-20);
    const vItems = recent.map((r) => ({ label: fmtShort(r.ts).split(" ")[0], value: r.visitor, display: fmtInt(r.visitor), color: "var(--key)" }));
    const bItems = recent.map((r) => ({ label: fmtShort(r.ts).split(" ")[0], value: r.blog, display: fmtInt(r.blog), color: "var(--key-2)" }));
    chart.innerHTML = `<p class="chart-title" style="margin-top:2px">방문자 리뷰</p>${svgSimpleBars(vItems, { aria: "방문자 리뷰 추이" })}<p class="chart-title" style="margin-top:8px">블로그 리뷰</p>${svgSimpleBars(bItems, { aria: "블로그 리뷰 추이" })}`;
    const rows = arr
      .slice()
      .reverse()
      .map((r, i2, rev) => {
        const prev = rev[i2 + 1];
        const dv = prev ? r.visitor - prev.visitor : null;
        const db = prev ? r.blog - prev.blog : null;
        const diff = dv == null ? `<span class="muted">첫 기록</span>` : `<span class="${dv > 0 ? "delta-up" : dv < 0 ? "delta-down" : "delta-same"}">${dv > 0 ? "+" : ""}${dv}</span>${db ? ` <span class="muted">/ 블로그 ${db > 0 ? "+" : ""}${db}</span>` : ""}`;
        return `<tr><td>${fmtFull(r.ts)}</td><td class="num"><b>${fmtInt(r.visitor)}</b></td><td class="num">${fmtInt(r.blog)}</td><td class="num">${r.score != null ? Number(r.score).toFixed(2) : "–"}</td><td class="num">${diff}</td></tr>`;
      })
      .join("");
    body.innerHTML = rows;
  }

  // ---------------------------------------------------------------------------
  // 실행 도우미 (원클릭 복사)
  // ---------------------------------------------------------------------------
  function buildStrengthSummary(p) {
    const pl = p || {};
    const score = pl.visitorScore != null ? Number(pl.visitorScore).toFixed(2) : "4.98";
    const vr = fmtInt(pl.visitorReviews != null ? pl.visitorReviews : 205);
    const stl = fmtInt(pl.stylesTotal != null ? pl.stylesTotal : 54);
    const hours = pl.hoursSummary || STORE.hours;
    const addr = pl.roadAddress || STORE.road;
    const desc = pl.description || "";
    const onePerson = /1인|1:1/.test(desc) ? "1인샵 1:1 맞춤 시술" : "1:1 맞춤 시술";
    const lines = [
      `${onePerson} · 예약 우선제(당일 예약 가능)`,
      `네이버 방문자 리뷰 ${vr}개 · 평점 ${score} / 5`,
      `시술 스타일 사진 ${stl}장`,
      `영업시간 ${hours}`,
      `위치 ${addr}`,
    ];
    return { score, vr, stl, hours, addr, lines };
  }

  function buildHelperContent() {
    const p = state.place || {};
    const feeds = state.feeds || {};
    const addr = p.roadAddress || STORE.road;
    const hours = p.hoursSummary || STORE.hours;
    const tel = p.tel || STORE.tel;
    const strengths = buildStrengthSummary(p);
    const score = strengths.score;
    const vr = strengths.vr;
    const stl = strengths.stl;
    const kwList = p.keywordList && p.keywordList.length ? p.keywordList : ["독산동네일", "금천구네일"];
    const days = feeds.latestFeedDaysAgo;
    const feedGap = days == null || days > 7;
    const diag = state.diagnosis || null;

    const feedIdeas = [];

    feedIdeas.push({
      id: "f1",
      title: "이달의 아트 오픈 소식",
      text: `🎨 이달의 아트 OPEN\n\n이번 달 그린네일 금천점의 이달의 아트가 새로 나왔어요.\n데일리로도 어울리는 디자인부터 포인트 아트까지 1인샵 1:1 맞춤으로 준비했어요.\n\n💅 이달의 아트 55,000원부터 (컬러 변경 가능)\n📍 ${addr}\n⏰ ${hours} · 예약 우선제(당일 예약 가능)\n💬 예약은 네이버 예약으로!\n\n#독산동네일 #금천구네일 #독산동젤네일 #이달의아트`,
      reason: "소식은 7일 이내가 가장 좋아요. 이달의 아트는 매달 반복할 수 있는 단골 글감입니다.",
    });
    feedIdeas.push({
      id: "f2",
      title: "신상 컬러·자석젤 입고 소식",
      text: `✨ NEW COLOR 입고\n\n새 시즌 컬러와 자석젤이 입고되었어요.\n빛에 따라 달라지는 영롱한 컬러를 이번 주 시술 사진으로 먼저 만나보세요.\n\n📍 ${addr}\n⏰ ${hours}\n💌 예약·문의: ${tel} / 네이버 예약\n\n#독산동젤네일 #금천구젤네일 #자석젤 #그린네일금천점`,
      reason: "새 컬러 입고는 사진 1장과 함께 올리면 저장·공유가 잘 되는 소식입니다. 평점 " + score + "·스타일 사진 " + stl + "장 같은 실제 강점을 한 번씩 언급하면 신뢰에 도움이 돼요.",
    });
    feedIdeas.push({
      id: "f3",
      title: "시술 전·후 사진 (스타일 사진 연계)",
      text: `💅 이번 주 시술 스타일\n\n이번 주 그린네일 금천점에서 만난 손끝을 소개해요.\n1인샵이라 예약 시간에 맞춰 1:1 맞춤으로 진행해 드려요.\n\n👉 마음에 드는 디자인은 저장해 두고 예약할 때 보여 주세요!\n📍 ${addr}\n⏰ ${hours}\n\n#독산동네일 #금천구젤네일 #네일아트 #독산역네일`,
      reason: `시술 사진을 소식과 스타일(시술사진)에 함께 올리면 사진이 쌓여 검색에 도움이 됩니다. 지금 스타일 사진 ${stl}장 보유.`,
    });
    if (feedGap) {
      feedIdeas.push({
        id: "f4",
        title: "예약 가능 시간 안내 (주간)",
        text: `🗓️ 이번 주 예약 안내\n\n${hours} 예약 우선제로 운영 중이에요.\n당일 예약도 가능하니 원하시는 시간을 네이버 예약으로 확인해 주세요.\n\n📍 ${addr}\n💬 네이버 예약 · 톡톡 · 전화 ${tel}\n\n#독산동네일 #금천구네일 #독산역네일 #예약제네일`,
        reason: `최근 소식이 ${days == null ? "오래" : days + "일"} 지났어요. 예약 안내 소식으로 최신성을 채워 보세요.`,
      });
    }
    if (Number(p.couponCount || 0) === 0) {
      feedIdeas.push({
        id: "f5",
        title: "첫 방문·리뷰 이벤트 쿠폰 안내",
        text: `🎁 첫 방문 고객님께\n\n그린네일 금천점을 처음 찾아 주신 분께 첫 방문 혜택을 준비했어요.\n방문 후 리뷰를 남겨 주시면 더 예쁜 손끝을 위해 정성을 다하겠습니다.\n\n📍 ${addr}\n⏰ ${hours}\n\n#독산동네일 #금천구네일 #첫방문이벤트`,
        reason: "등록된 쿠폰이 없어요. 쿠폰을 만들고 소식으로도 알려 보세요.",
      });
    } else {
      feedIdeas.push({
        id: "f5",
        title: "운영 중인 쿠폰 다시 알리기",
        text: `🎁 진행 중인 쿠폰 안내\n\n지금 그린네일 금천점에서 진행 중인 혜택을 다시 알려 드려요.\n방문자 리뷰 ${vr}개·평점 ${score}에 감사드리는 마음으로 준비했어요.\n쿠폰은 플레이스 첫 화면에서도 확인할 수 있어요.\n\n📍 ${addr}\n⏰ ${hours}\n💬 네이버 예약으로 편하게 예약해 주세요\n\n#독산동네일 #금천구네일 #네일쿠폰`,
        reason: `쿠폰 ${p.couponCount}개가 운영 중이에요. 쿠폰이 있다는 사실을 소식으로도 알려 보세요.`,
      });
    }
    feedIdeas.push({
      id: "f6",
      title: "오시는 길 · 주차 안내",
      text: `📍 오시는 길\n\n${addr}\n${(p.roadText ? p.roadText.split("\n").map((l) => l.trim()).filter((l) => { const norm = (x) => String(x).replace(/[\s,]/g, "").replace(/그린네일금천점$/, ""); return l && norm(l) !== norm(addr); }).slice(0, 4).join("\n") + "\n" : "")}\n⏰ ${hours}\n💬 예약: 네이버 예약 / ${tel}\n\n#독산동네일 #금천구네일 #독산역네일 #오시는길`,
      reason: "오시는 길과 주차 안내는 실제 방문을 결정하는 고객이 가장 많이 보는 정보입니다. 공영주차장 이름·도보 거리를 한 줄 보태면 더 좋아요.",
    });
    feedIdeas.push({
      id: "f8",
      title: "리뷰·평점 감사 소식 (실제 강점 강조)",
      text: `💚 방문자 리뷰 ${vr}개 · 평점 ${score} 감사합니다\n\n그린네일 금천점을 찾아 주신 덕분에 네이버 평점 ${score}점을 유지하고 있어요.\n1인샵에서 예약 시간에 맞춰 1:1 맞춤으로 정성껏 시술해 드립니다.\n\n📸 지금까지 쌓인 시술 스타일 사진 ${stl}장도 플레이스에서 만나보세요.\n📍 ${addr}\n⏰ ${hours}\n💬 네이버 예약으로 편하게 예약해 주세요\n\n#독산동네일 #금천구네일 #네일샵 #그린네일금천점`,
      reason: "실제 수치(리뷰 " + vr + "개·평점 " + score + "·스타일 사진 " + stl + "장)를 근거로 보여 주는 감사 소식은 신뢰와 재방문을 함께 챙깁니다.",
    });
    if ((p.facilities || []).some((f) => String(f).includes("속눈썹")) || (p.themes || []).some((t) => String(t).includes("속눈썹"))) {
      feedIdeas.push({
        id: "f7",
        title: "속눈썹 연장 · 웨딩 시즌 안내",
        text: `🤍 웨딩 · 속눈썹 연장 안내\n\n본식·촬영을 앞두고 계신가요?\n그린네일 금천점은 웨딩네일과 속눈썹 연장을 함께 준비할 수 있어요.\n일정에 맞춰 미리 예약해 주세요.\n\n📍 ${addr}\n⏰ ${hours}\n\n#금천구웨딩네일 #독산동네일 #속눈썹연장`,
        reason: "‘금천구 웨딩네일’ 키워드와 속눈썹 연장 시술을 소식으로 연결해 볼 수 있어요.",
      });
    }

    const kwIdeas = [];
    const ordered = kwList.slice(0, 5).join(" · ");
    const genericKws = kwList.filter((k) => {
      const nk = normText(k);
      return !REGION_WORDS.some((r) => nk.includes(r)) && SERVICE_WORDS.some((s) => nk.includes(s));
    });
    kwIdeas.push({
      id: "k1",
      title: "대표 키워드 5개 (지역+시술 조합)",
      text: ordered,
      reason: genericKws.length
        ? `지금 대표 키워드에 지역이 없는 일반명(${genericKws.map((k) => "‘" + k + "’").join(", ")})이 들어 있어요. 아래 교체 제안을 참고해 ‘지역+시술’ 조합으로 바꿔 보세요.`
        : "플레이스 정보 탭의 대표 키워드는 ‘지역+시술’ 조합 5개가 가장 좋아요.",
    });
    kwIdeas.push({
      id: "k2",
      title: "지역+시술 추천 조합 8개 (핵심 4 + 목표 4)",
      text: ["독산동 네일", "금천구 네일", "독산역 네일", "시흥동 네일", "독산동 젤네일", "금천구 젤네일", "금천구 웨딩네일", "독산동 속눈썹펌"].join(" · "),
      reason: "앞 4개는 1페이지(상위 75곳) 안에 노출이 확인된 핵심 조합, 뒤 4개는 중장기 목표(롱테일) 조합입니다. 상호·소개글·소식에 자연스럽게 녹여 주세요.",
    });
    kwIdeas.push({
      id: "k3",
      title: "상호 + 키워드 조합 (소개글 제목·소식 제목용)",
      text: `그린네일 금천점 | 독산동 네일 · 젤네일 · 속눈썹\n독산동 네일 잘하는 1인샵, 그린네일 금천점\n금천구 젤네일 추천 — 평점 ${score} 그린네일 금천점\n독산역 네일 · 시흥동 네일은 금천구 그린네일 금천점`,
      reason: "상호와 핵심 키워드를 함께 쓰면 지역 검색에서 이름이 함께 노출될 가능성이 올라갑니다.",
    });
    kwIdeas.push({
      id: "k4",
      title: "플레이스 소개글 첫 문단 (부족 항목 보강)",
      text: `금천구 독산동 네일샵 그린네일 금천점입니다.\n독산동 먹자골목 랜드마크 맞은편, 선문고 옆(${addr})에 있어요.\n1인샵에서 젤네일 · 페디큐어 · 웨딩네일 · 속눈썹 연장을 예약 우선제(당일 예약 가능)로 1:1 맞춤 진행합니다.\n독산동 우체국에서 도보 약 5분 거리이고, 매장 전용 주차장은 없어 주변 공영주차장을 이용해 주세요.`,
      reason: "소개글 첫 문단에 지역명·시술명·랜드마크를 모두 넣은 예시입니다. 실제 정보와 다른 부분만 고쳐 쓰세요. 고객 노출용 문구에는 내부 플레이스 ID(숫자)를 넣지 마세요.",
    });
    kwIdeas.push({
      id: "k5",
      title: "오시는 길 문장",
      text: `📌 오시는 길: ${addr}\n독산동 먹자골목 맞은편, 선문고 옆에 있습니다.\n독산동 우체국에서 도보 약 5분 거리예요.\n독산역 [출구]에서 도보 약 [N]분 — 대괄호 부분은 실제 출구·시간으로 바꿔 주세요.\n매장 전용 주차장은 없어 주변 공영주차장을 이용해 주세요.`,
      reason: "오시는 길에도 지역명(독산동·독산역)과 도보 시간을 넣으면 지역 검색에 도움이 됩니다.",
    });
    kwIdeas.push({
      id: "k6",
      title: "블로그 글 연계 제목 3개",
      text: `독산동 네일 추천 그린네일 금천점 방문 후기 (시술 메뉴명)\n금천구 젤네일 유지력 높이는 방법 — 독산동 그린네일 금천점\n금천구 웨딩네일 받는 시기와 손 관리 — 독산동 그린네일 금천점`,
      reason: "블로그 후기는 플레이스의 ‘블로그 리뷰’로 연결될 수 있어요. 제목에 지역+시술을 넣어 보세요. 지금 블로그 리뷰 " + fmtInt(p.blogReviews || 0) + "개 · 목표 30개.",
    });
    if (genericKws.length) {
      const rec = suggestReplacementKeyword(kwList);
      const recList = rec.length ? rec : ["독산동 젤네일", "독산역 네일"];
      kwIdeas.push({
        id: "k7",
        title: "일반명 키워드 교체 제안 (바로 수정)",
        text: `현재 대표 키워드: ${ordered}\n바꿀 키워드: ${genericKws.map((k) => "‘" + k + "’").join(", ")}\n추천 교체: ${recList.map((r) => "‘" + r + "’").join(" 또는 ")}\n예시: ${kwList.map((k) => (genericKws.includes(k) ? recList[genericKws.indexOf(k) % recList.length] : k)).slice(0, 5).join(" · ")}`,
        reason: "‘네일’·‘네일샵’ 같은 일반명은 지역이 없어 전국 단위 경쟁이 됩니다. 스마트플레이스 → 정보 탭 → 대표 키워드에서 지역+시술 조합으로 교체해 보세요.",
      });
    }

    const replies = [
      {
        id: "r1",
        title: "사진 리뷰 감사 답글",
        text: `사진까지 남겨 주셔서 정말 감사합니다! 📸\n1인샵에서 1:1 맞춤으로 정성껏 시술해 드렸는데 사진으로 남겨 주시니 정말 기뻐요.\n시술 후 관리에 궁금한 점이 있으면 언제든 편하게 문의해 주세요.\n다음에 방문하실 때도 정성껏 모시겠습니다. 감사합니다! — 그린네일 금천점`,
        reason: "사진 리뷰는 플레이스 첫 화면에 보여요. 사진 속 디자인 이름을 한 가지 넣으면 더 자연스럽습니다.",
      },
      {
        id: "r2",
        title: "첫 방문 · 원컬러 리뷰 답글",
        text: `첫 방문으로 그린네일 금천점을 찾아 주셔서 진심으로 감사합니다.\n원하시는 컬러가 마음에 드셨다니 저도 기뻐요.\n1인샵이라 예약 시간에 맞춰 여유 있게 1:1로 진행하고 있어요.\n손톱 상태와 유지 기간에 맞춰 다음 시술도 편하게 안내해 드릴게요.\n독산동 우체국 도보 5분 거리(독산로74길 6, 1층)이니 다음에 또 편하게 방문해 주세요!`,
        reason: "첫 방문 리뷰 답글에 ‘독산동’ 등 지역 단어를 한 번 넣으면 검색에도 도움이 됩니다.",
      },
      {
        id: "r3",
        title: "웨딩네일 · 본식 리뷰 답글",
        text: `소중한 날을 그린네일 금천점과 함께해 주셔서 감사합니다 🤍\n촬영·본식 일정에 맞춰 예쁘게 관리해 드릴 수 있어 기뻤어요.\n본식 후에도 손톱 관리가 필요하시면 언제든 편하게 연락 주세요.\n행복하시길 진심으로 바랍니다!`,
        reason: "웨딩 리뷰는 다른 예비 신부에게 큰 참고가 됩니다. 감사 표현을 듬뿍 넣어 보세요.",
      },
      {
        id: "r4",
        title: "재방문 리뷰 답글",
        text: `다시 찾아 주셔서 감사합니다! 🙏\n매번 만족하실 수 있도록 컬러와 디자인을 함께 고민해 드릴게요.\n이번 시술도 마음에 드셨다니 정말 기뻐요.\n다음 방문 때도 편안하게 모시겠습니다!`,
        reason: "재방문 리뷰는 단골 고객의 신뢰를 보여 줍니다. 시술 메뉴를 한 가지만 언급하면 더 좋아요.",
      },
      {
        id: "r5",
        title: "질문형 리뷰(예약·가격·유지기간) 답글",
        text: `문의해 주셔서 감사합니다!\n예약은 네이버 예약 · 톡톡 · 전화(${tel})로 편하게 하실 수 있어요.\n영업시간은 ${hours}이며, 예약 우선제(당일 예약 가능)로 운영하고 있습니다.\n가격과 유지 기간은 손톱 상태에 따라 달라질 수 있어 예약 시 자세히 안내해 드릴게요.\n궁금한 점이 있으면 언제든 문의해 주세요!`,
        reason: "질문에 답하면 같은 질문을 하는 다른 고객에게도 정보가 됩니다.",
      },
      {
        id: "r6",
        title: "아쉬웠던 점(3점 이하) 답글",
        text: `불편을 드려 정말 죄송합니다.\n말씀해 주신 부분을 꼭 기억하고 더 나은 시술과 응대로 보답하겠습니다.\n시술 후 7일 이내 사진과 함께 연락 주시면 무료 보수를 안내해 드리고 있습니다.\n편하게 연락 주시면 최대한 정성껏 케어해 드리겠습니다. 다시 한 번 죄송합니다.`,
        reason: "3점 이하 리뷰에는 빠른 사과와 보수 안내가 신뢰를 지키는 방법입니다. 방어적인 표현은 피하세요.",
      },
    ];

    const strengthIdeas = [
      {
        id: "s1",
        title: "매장 강점 요약 (소개글·광고 소구점용)",
        text: strengths.lines.map((l) => "✔ " + l).join("\n"),
        reason: "플레이스 공개 정보에서 확인한 실제 강점입니다. 소개글 첫 문단·광고 한 줄 소구점·리뷰 답글에 한 가지씩만 자연스럽게 녹여 주세요. 고객에게 보여 줄 문구에는 내부 플레이스 ID(숫자)를 넣지 않습니다.",
      },
    ];
    const focus = diag
      ? {
          quick: diag.quickFixes,
          steady: diag.steadyFixes,
        }
      : { quick: [], steady: [] };

    return { feed: feedIdeas, keywords: kwIdeas, replies, strengths: strengthIdeas, focus };
  }

  function renderCopyList(containerId, items, prefix) {
    const box = $(containerId);
    if (!box) return;
    if (!items.length) {
      box.innerHTML = `<div class="empty">표시할 항목이 없습니다.</div>`;
      return;
    }
    box.innerHTML = items
      .map(
        (it) => `<div class="copy-block">
          <div class="copy-block-top"><h4>${esc(it.title)}</h4><button type="button" class="copy-btn" data-copy-id="${prefix}:${esc(it.id)}">복사</button></div>
          <p class="copy-text">${esc(it.text)}</p>
          ${it.reason ? `<p class="tiny">${esc(it.reason)}</p>` : ""}
        </div>`
      )
      .join("");
    box.querySelectorAll("[data-copy-id]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.getAttribute("data-copy-id");
        const [pfx, key] = id.split(":");
        const src = pfx === "feed" ? state.helper.feed : pfx === "kw" ? state.helper.keywords : pfx === "reply" ? state.helper.replies : pfx === "strength" ? state.helper.strengths : state.helper.adsIdeas;
        const it = (src || []).find((x) => x.id === key);
        if (it) copyText(it.text, btn);
      });
    });
  }

  function renderHelper() {
    state.helper = state.helper || {};
    const content = buildHelperContent();
    state.helper.feed = content.feed;
    state.helper.keywords = content.keywords;
    state.helper.replies = content.replies;
    state.helper.strengths = content.strengths;
    state.helper.focus = content.focus;
    renderCopyList("helperFeed", state.helper.feed, "feed");
    renderCopyList("helperKeywords", state.helper.keywords, "kw");
    renderCopyList("helperReplies", state.helper.replies, "reply");
    renderCopyList("helperStrengths", state.helper.strengths, "strength");
    if (state.helper.adsIdeas) renderCopyList("adsCopyIdeas", state.helper.adsIdeas, "ads");

    const focusBox = $("helperFocus");
    if (focusBox) {
      const fx = content.focus || { quick: [], steady: [] };
      const blocks = [];
      if (fx.quick.length) {
        blocks.push(`<div class="row" style="gap:6px"><div class="row-top"><p class="row-title">① 바로 고칠 수 있는 항목 <span class="badge b-warn">${fx.quick.length}개</span></p></div>${fx.quick
          .map((f, i) => `<p class="row-sub"><b>${i + 1}. ${esc(f.label)}</b> <span class="badge b-idle">${esc(f.effort || "바로")}</span><br>${esc(f.fix)}</p>`)
          .join("")}</div>`);
      }
      if (fx.steady.length) {
        blocks.push(`<div class="row" style="gap:6px"><div class="row-top"><p class="row-title">② 꾸준히 쌓는 항목 <span class="badge b-idle">${fx.steady.length}개</span></p></div>${fx.steady
          .map((f, i) => `<p class="row-sub"><b>${i + 1}. ${esc(f.label)}</b> <span class="badge b-idle">${esc(f.effort || "꾸준히")}</span><br>${esc(f.fix)}</p>`)
          .join("")}</div>`);
      }
      focusBox.innerHTML = blocks.length
        ? blocks.join("")
        : `<div class="empty">플레이스 정보를 불러오면 진단 결과에 맞춘 실행 순서가 표시됩니다.</div>`;
    }
  }

  // ---------------------------------------------------------------------------
  // 광고 성과 · 최적화
  // ---------------------------------------------------------------------------
  const ADS_CHECKLIST = [
    { id: "a1", title: "대표 사진을 시술 결과가 잘 보이는 사진으로 교체했다", desc: "어두운 사진·글자 많은 이미지보다 손끝이 선명한 사진" },
    { id: "a2", title: "한 줄 소구점에 지역+시술 키워드와 혜택을 넣었다", desc: "예: ‘독산동 젤네일 · 1:1 예약제 그린네일 금천점’" },
    { id: "a3", title: "쿠폰 또는 예약 버튼을 광고 소재와 연결했다", desc: "광고를 보고 들어온 고객이 바로 예약할 수 있게" },
    { id: "a4", title: "입찰 키워드를 실제 시술과 일치시켰다", desc: "예: 독산동 네일, 금천구 젤네일, 독산역 네일" },
    { id: "a5", title: "7일마다 CTR·평균 순위(avgRnk)를 기록했다", desc: "위 시뮬레이터의 ‘기록 저장’으로 쌓아 두기" },
    { id: "a6", title: "평균 순위가 5위 밖이면 입찰가를 10~20%씩 조정해 7일 비교했다", desc: "한 번에 크게 올리기보다 작게 바꾸고 기간을 두고 비교" },
    { id: "a7", title: "예산 한도를 정하고 하루 소진 시간을 확인했다", desc: "너무 빨리 소진되면 노출 시간대가 짧아질 수 있어요" },
    { id: "a8", title: "광고 소재와 플레이스 첫 화면(사진·소개글)의 메시지가 같다", desc: "클릭 후 이탈을 줄이는 가장 쉬운 방법" },
  ];

  const ADS_IDEAS = [
    { id: "i1", title: "기본형 — 지역+시술", text: "독산동 네일 · 1:1 예약제 그린네일 금천점", reason: "지역명과 시술명을 앞에 두면 광고 한 줄만 보고도 업종·지역을 바로 알 수 있어요." },
    { id: "i2", title: "디자인 강조형", text: "금천구 젤네일, 원하는 디자인 그대로 — 그린네일 금천점", reason: "‘원하는 디자인 그대로’는 1:1 맞춤 시술과 연결됩니다." },
    { id: "i3", title: "위치 강조형", text: "독산동 우체국 도보 5분 · 독산로74길 6 1층 그린네일", reason: "실제 오시는 길 정보와 일치하는 문구로 신뢰를 높입니다." },
    { id: "i4", title: "혜택 강조형", text: "첫 방문 고객 혜택 확인하고 예약하기 — 독산동 그린네일 금천점", reason: "쿠폰을 운영 중일 때만 사용하세요. 쿠폰 내용과 다른 과장 문구는 피해야 해요." },
    { id: "i5", title: "원스톱 강조형", text: "웨딩네일 · 속눈썹 연장까지 한 곳에서, 금천구 그린네일", reason: "실제로 시술하는 항목(웨딩네일·속눈썹 연장)만 넣어 주세요." },
    { id: "i6", title: "예약 편의 강조형", text: "당일 예약 가능 · 매일 10:00~21:00 · 독산동 네일 그린네일", reason: "영업시간·예약 가능 여부는 실제 운영 정보와 같을 때만 쓰세요." },
  ];

  function getAdsRecords() {
    const a = storageGet(LS.adsRecords, []);
    return Array.isArray(a) ? a : [];
  }
  function saveAdsRecords(a) {
    storageSet(LS.adsRecords, a.slice(-200));
  }

  function readAdsForm() {
    return {
      date: ($("adsDate").value || isoDateToday()).slice(0, 10),
      budget: num($("adsBudget").value),
      bid: num($("adsBid").value),
      impressions: num($("adsImpr").value),
      clicks: num($("adsClicks").value),
      spendIn: num($("adsSpend").value),
      avgRnk: num($("adsAvgRnk").value),
      note: ($("adsNote").value || "").trim().slice(0, 60),
    };
  }

  function calcMetrics(r) {
    const budget = r.budget;
    const bid = r.bid;
    const impressions = r.impressions;
    const clicks = r.clicks;
    const hasSpend = r.spendIn != null && r.spendIn > 0;
    const spend = hasSpend ? r.spendIn : bid != null && clicks != null ? bid * clicks : null;
    const spendEstimated = !hasSpend && spend != null;
    const ctr = impressions != null && impressions > 0 && clicks != null ? (clicks / impressions) * 100 : null;
    const cpc = clicks != null && clicks > 0 && spend != null ? spend / clicks : null;
    const ratio = cpc != null && bid != null && bid > 0 ? cpc / bid : null;
    return { spend, spendEstimated, ctr, cpc, ratio };
  }

  function avgRatioFromRecords() {
    const ratios = getAdsRecords()
      .map((r) => calcMetrics(r).ratio)
      .filter((v) => v != null && Number.isFinite(v));
    if (!ratios.length) return null;
    return ratios.reduce((a, b) => a + b, 0) / ratios.length;
  }

  function renderAdsOutputs(rec) {
    const m = calcMetrics(rec);
    const ratioAvg = avgRatioFromRecords();
    const ratioUsed = ratioAvg != null ? ratioAvg : 0.7;
    const budget = rec.budget;
    const bid = rec.bid;
    const ctrUsed = m.ctr != null ? m.ctr : null;

    $("outCtr").textContent = m.ctr != null ? `${m.ctr.toFixed(2)}%` : "–";
    $("outCtrSub").textContent = m.ctr != null ? `클릭 ${fmtInt(rec.clicks)} ÷ 노출 ${fmtInt(rec.impressions)}` : "클릭수·노출수를 입력하세요";
    $("outCpc").textContent = m.cpc != null ? fmtWon(m.cpc) : "–";
    $("outCpcSub").textContent = m.cpc != null ? `${m.spendEstimated ? "입찰가×클릭수 추정" : "실제 지출 기준"}` : "지출·클릭수를 입력하세요";

    const cpcForSim = m.cpc != null ? m.cpc : bid != null && bid > 0 ? bid * ratioUsed : null;
    const estClicks = budget != null && budget > 0 && cpcForSim != null && cpcForSim > 0 ? budget / cpcForSim : null;
    $("outClicks").textContent = estClicks != null ? `${Math.round(estClicks).toLocaleString("ko-KR")}회` : "–";
    $("outClicksSub").textContent = estClicks != null ? `예산 ${fmtInt(budget)}원 ÷ CPC ${fmtWon(cpcForSim)}` : "예산·입찰가를 입력하세요";

    const ctrForSim = ctrUsed != null ? ctrUsed : 3;
    const estImpr = estClicks != null ? estClicks / (ctrForSim / 100) : null;
    $("outImpr").textContent = estImpr != null ? `${Math.round(estImpr).toLocaleString("ko-KR")}회` : "–";
    $("outImprSub").textContent = estImpr != null ? `${ctrUsed != null ? "입력 CTR" : "CTR 3% 가정(입력값 없음)"} 기준` : "CTR을 알려면 노출·클릭 입력";

    $("outMonthly").textContent = budget != null ? fmtWon(budget * 30) : "–";
    const cpm = m.cpc != null && ctrUsed != null && ctrUsed > 0 ? m.cpc * (ctrUsed / 100) * 1000 : null;
    $("outCpm").textContent = cpm != null ? fmtWon(cpm) : "–";
    $("outRatio").textContent = `${((m.ratio != null ? m.ratio : ratioUsed) * 100).toFixed(0)}%`;
    $("outRatioSub").textContent = m.ratio != null ? "이번 입력의 CPC ÷ 입찰가" : ratioAvg != null ? `기록 평균 ${(ratioAvg * 100).toFixed(0)}%` : "기록 없음 · 가정값 70%";
    $("outRank").textContent = rec.avgRnk != null ? `${Number(rec.avgRnk).toFixed(1)}위` : "–";

    renderAdsFormMsg(rec);

    // 시뮬레이션 차트 + 입찰가·예산 시나리오 표
    const simEl = $("adsSimChart");
    const bidTableEl = $("adsSimTable");
    const budgetTableEl = $("adsBudgetTable");
    if (!simEl) return;
    if (bid == null || bid <= 0 || budget == null || budget <= 0) {
      simEl.innerHTML = `<div class="empty">입찰가·예산을 입력하면 입찰가 구간별 예상 클릭수·노출수가 표시됩니다.</div>`;
      if (bidTableEl) bidTableEl.innerHTML = "";
      if (budgetTableEl) budgetTableEl.innerHTML = "";
      return;
    }
    const factors = [0.5, 0.75, 1, 1.25, 1.5];
    const pctLabel = (f) => (f === 1 ? "현재" : (f < 1 ? "−" : "+") + Math.round(Math.abs(f - 1) * 100) + "%");
    const scenarios = factors.map((f) => {
      const b = Math.max(10, Math.round(bid * f));
      const cpc = b * ratioUsed;
      const clicks = cpc > 0 ? budget / cpc : 0;
      const impr = clicks / (ctrForSim / 100);
      return { factor: f, bid: b, cpc, clicks, impr, isCurrent: f === 1 };
    });
    const groups = scenarios.map((s) => ({
      label: `${s.bid.toLocaleString("ko-KR")}원${s.isCurrent ? "(현재)" : ""}`,
      a: s.clicks,
      b: s.impr / 10,
      aDisp: Math.round(s.clicks).toLocaleString("ko-KR"),
      bDisp: Math.round(s.impr).toLocaleString("ko-KR"),
    }));
    simEl.innerHTML = svgGroupedBars(groups, "var(--key)", "var(--key-2)", "입찰가별 예상 클릭·노출");

    if (bidTableEl) {
      bidTableEl.innerHTML = `<div class="table-scroll" style="margin-top:10px"><table class="data sim-table" style="min-width:420px">
        <thead><tr><th>입찰가 시나리오</th><th class="num">입찰가</th><th class="num">예상 CPC</th><th class="num">일 예상 클릭</th><th class="num">일 예상 노출</th></tr></thead>
        <tbody>${scenarios
          .map(
            (s) => `<tr${s.isCurrent ? ' style="font-weight:800;background:var(--key-soft)"' : ""}>
              <td>${pctLabel(s.factor)}</td>
              <td class="num">${fmtWon(s.bid)}</td>
              <td class="num">${fmtWon(s.cpc)}</td>
              <td class="num">${Math.round(s.clicks).toLocaleString("ko-KR")}회</td>
              <td class="num">${Math.round(s.impr).toLocaleString("ko-KR")}회</td>
            </tr>`
          )
          .join("")}</tbody></table></div>`;
    }
    if (budgetTableEl) {
      const rows = factors.map((f) => {
        const bd = budget * f;
        const clicks = cpcForSim > 0 ? bd / cpcForSim : 0;
        const impr = clicks / (ctrForSim / 100);
        return { factor: f, budget: bd, clicks, impr };
      });
      budgetTableEl.innerHTML = `<div class="table-scroll" style="margin-top:10px"><table class="data sim-table" style="min-width:420px">
        <thead><tr><th>예산 시나리오</th><th class="num">일 예산</th><th class="num">일 예상 클릭</th><th class="num">일 예상 노출</th><th class="num">월 예상 비용</th></tr></thead>
        <tbody>${rows
          .map(
            (s) => `<tr${s.factor === 1 ? ' style="font-weight:800;background:var(--key-soft)"' : ""}>
              <td>${pctLabel(s.factor)}</td>
              <td class="num">${fmtWon(s.budget)}</td>
              <td class="num">${Math.round(s.clicks).toLocaleString("ko-KR")}회</td>
              <td class="num">${Math.round(s.impr).toLocaleString("ko-KR")}회</td>
              <td class="num">${fmtWon(s.budget * 30)}</td>
            </tr>`
          )
          .join("")}</tbody></table></div>`;
    }
  }

  function validateAdsInputs(f) {
    const errors = [];
    const warnings = [];
    const keys = ["budget", "bid", "impressions", "clicks", "spendIn", "avgRnk"];
    if (keys.some((k) => f[k] != null && f[k] < 0)) errors.push("값은 0 이상의 숫자로 입력해 주세요.");
    if (f.impressions != null && f.clicks != null && f.clicks > f.impressions) errors.push("클릭수가 노출수보다 클 수 없어요. 값을 확인해 주세요.");
    if (f.avgRnk != null && f.avgRnk < 1) errors.push("평균 노출 순위는 1 이상이어야 해요(1위가 가장 위).");
    if (f.avgRnk != null && f.avgRnk > 100) warnings.push("평균 노출 순위가 100위 밖이면 순위가 낮은 상태예요. 입찰가·소재를 점검해 보세요.");
    if (f.budget != null && f.spendIn != null && f.spendIn > f.budget) warnings.push("실제 지출이 일일 예산보다 커요. 예산을 다 쓴 뒤이거나 입력값이 다를 수 있어요.");
    if (f.spendIn != null && f.spendIn > 0 && f.clicks != null && f.clicks === 0) warnings.push("지출이 있는데 클릭수가 0이에요. 클릭수를 확인해 주세요.");
    if (f.budget != null && f.bid != null && f.bid > f.budget) warnings.push("입찰가가 일일 예산보다 커요. 하루에 클릭 1회도 못 할 수 있어요.");
    if (f.impressions != null && f.impressions > 0 && f.clicks != null && f.clicks === 0) warnings.push("노출은 있는데 클릭이 0이면 CTR 0%예요. 대표 사진·한 줄 소구점을 점검해 보세요.");
    return { errors: Array.from(new Set(errors)), warnings: Array.from(new Set(warnings)) };
  }

  function renderAdsFormMsg(rec) {
    const box = $("adsFormMsg");
    if (!box) return null;
    const v = validateAdsInputs(rec);
    if (v.errors.length) box.innerHTML = v.errors.map((e) => `<div class="notice-box" style="margin-top:8px">⚠ ${esc(e)}</div>`).join("");
    else if (v.warnings.length) box.innerHTML = v.warnings.map((w) => `<div class="notice-box info" style="margin-top:8px">※ ${esc(w)}</div>`).join("");
    else box.innerHTML = "";
    return v;
  }

  function svgGroupedBars(groups, colorA, colorB, aria) {
    const W = 640, H = 180, padL = 8, padR = 8, padT = 24, padB = 30;
    const max = Math.max(...groups.map((g) => Math.max(g.a || 0, g.b || 0)), 1);
    const slot = (W - padL - padR) / groups.length;
    const bw = Math.min(18, slot * 0.3);
    const bars = groups
      .map((g, i) => {
        const cx = padL + slot * i + slot / 2;
        const ha = ((g.a || 0) / max) * (H - padT - padB);
        const hb = ((g.b || 0) / max) * (H - padT - padB);
        return (
          `<rect x="${cx - bw - 2}" y="${H - padB - ha}" width="${bw}" height="${Math.max(1, ha)}" rx="4" fill="${colorA}"/>` +
          `<rect x="${cx + 2}" y="${H - padB - hb}" width="${bw}" height="${Math.max(1, hb)}" rx="4" fill="${colorB}"/>` +
          `<text x="${cx - bw / 2 - 2}" y="${H - padB - ha - 4}" text-anchor="middle" font-size="10" font-weight="700" fill="var(--quiet)">${esc(g.aDisp)}</text>` +
          `<text x="${cx + bw / 2 + 2}" y="${H - padB - hb - 4}" text-anchor="middle" font-size="10" font-weight="700" fill="var(--quiet)">${esc(g.bDisp)}</text>` +
          `<text x="${cx}" y="${H - 9}" text-anchor="middle" font-size="10.5" fill="var(--faint)">${esc(g.label)}</text>`
        );
      })
      .join("");
    return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(aria || "그래프")}"><line x1="${padL}" x2="${W - padR}" y1="${H - padB}" y2="${H - padB}" stroke="var(--line)" stroke-width="1"/>${bars}</svg>`;
  }

  function svgScatter(points, aria) {
    const W = 640, H = 220, padL = 40, padR = 16, padT = 16, padB = 34;
    if (points.length < 1) return "";
    const xs = points.map((p) => p.x);
    const ys = points.map((p) => p.y);
    const xMin = 0, xMax = Math.max(...xs) * 1.15 || 1;
    const yMin = 0, yMax = Math.max(10, Math.ceil(Math.max(...ys) * 1.2));
    const X = (x) => padL + ((x - xMin) / (xMax - xMin)) * (W - padL - padR);
    const Y = (y) => padT + ((y - yMin) / (yMax - yMin)) * (H - padT - padB);
    const grid = [];
    for (let i = 0; i <= 4; i++) {
      const yv = Math.round((yMax * i) / 4);
      grid.push(`<line x1="${padL}" x2="${W - padR}" y1="${Y(yv)}" y2="${Y(yv)}" stroke="var(--line)" stroke-width="1"/>`);
      grid.push(`<text x="${padL - 6}" y="${Y(yv) + 4}" text-anchor="end" font-size="10.5" fill="var(--quiet)">${yv}위</text>`);
    }
    const dots = points
      .map(
        (p) =>
          `<circle cx="${X(p.x)}" cy="${Y(p.y)}" r="5" fill="var(--key)" fill-opacity="0.85"><title>${esc(p.label)} · 입찰가 ${fmtInt(p.x)}원 · 평균 ${p.y.toFixed(1)}위</title></circle>` +
          `<text x="${X(p.x)}" y="${Y(p.y) - 8}" text-anchor="middle" font-size="10" fill="var(--quiet)">${p.y.toFixed(1)}</text>`
      )
      .join("");
    return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(aria || "산점도")}">${grid.join("")}<line x1="${padL}" x2="${W - padR}" y1="${H - padB}" y2="${H - padB}" stroke="var(--line)" stroke-width="1"/>
      <text x="${W - padR}" y="${H - 10}" text-anchor="end" font-size="10.5" fill="var(--faint)">입찰가(원) →</text>
      <text x="${padL - 34}" y="${padT + 2}" font-size="10.5" fill="var(--faint)">↑상단</text>
      ${dots}</svg>`;
  }

  function renderAdsRecords() {
    const recs = getAdsRecords();
    const body = $("adsTableBody");
    const cnt = $("adsRecordCount");
    if (cnt) cnt.textContent = `${recs.length}건`;
    if (body) {
      if (!recs.length) {
        body.innerHTML = `<tr><td colspan="11"><div class="empty">아직 저장된 집행 기록이 없습니다. 위 폼에서 첫 기록을 저장해 보세요.</div></td></tr>`;
      } else {
        body.innerHTML = recs
          .slice()
          .reverse()
          .map((r) => {
            const m = calcMetrics(r);
            return `<tr>
              <td>${esc(fmtDateStr(r.date))}</td>
              <td class="num">${r.budget != null ? fmtInt(r.budget) : "–"}</td>
              <td class="num">${r.bid != null ? fmtInt(r.bid) : "–"}</td>
              <td class="num">${r.impressions != null ? fmtInt(r.impressions) : "–"}</td>
              <td class="num">${r.clicks != null ? fmtInt(r.clicks) : "–"}</td>
              <td class="num">${m.ctr != null ? m.ctr.toFixed(2) + "%" : "–"}</td>
              <td class="num">${m.cpc != null ? fmtWon(m.cpc) : "–"}</td>
              <td class="num">${m.spend != null ? (m.spendEstimated ? "~" : "") + fmtInt(Math.round(m.spend)) : "–"}</td>
              <td class="num">${r.avgRnk != null ? Number(r.avgRnk).toFixed(1) : "–"}</td>
              <td style="max-width:140px;font-size:12.5px">${esc(r.note || "")}</td>
              <td class="num"><button type="button" class="btn-sm btn-line" data-del-ads="${esc(r.id)}">삭제</button></td>
            </tr>`;
          })
          .join("");
        body.querySelectorAll("[data-del-ads]").forEach((b) => {
          b.addEventListener("click", () => {
            const id = b.getAttribute("data-del-ads");
            const next = getAdsRecords().filter((r) => String(r.id) !== String(id));
            saveAdsRecords(next);
            renderAdsRecords();
            renderAdsOutputs(readAdsForm());
            renderAdsDiag();
            showToast("기록을 삭제했어요");
          });
        });
      }
    }
    renderAdsCharts();
  }

  function renderAdsCharts() {
    const recs = getAdsRecords();
    const withRank = recs.filter((r) => r.avgRnk != null);
    const withCtr = recs.map((r) => ({ r, m: calcMetrics(r) })).filter((x) => x.m.ctr != null);
    const withCpc = recs.map((r) => ({ r, m: calcMetrics(r) })).filter((x) => x.m.cpc != null);
    const lbl = (r) => (r.date ? r.date.slice(5).replace("-", ".") : "");

    const elRank = $("adsChartRank");
    if (elRank) {
      if (!withRank.length) elRank.innerHTML = `<div class="empty">평균 노출 순위를 입력한 기록이 1건 이상이면 표시됩니다.</div>`;
      else elRank.innerHTML = svgSimpleBars(withRank.map((r) => ({ label: lbl(r), value: r.avgRnk, display: Number(r.avgRnk).toFixed(1) })), { color: "var(--violet)", aria: "기록별 평균 노출 순위" });
    }
    const elCtr = $("adsChartCtr");
    if (elCtr) {
      if (!withCtr.length) elCtr.innerHTML = `<div class="empty">노출수·클릭수를 입력한 기록이 1건 이상이면 표시됩니다.</div>`;
      else elCtr.innerHTML = svgSimpleBars(withCtr.map((x) => ({ label: lbl(x.r), value: x.m.ctr, display: x.m.ctr.toFixed(2) + "%" })), { color: "var(--key)", aria: "기록별 CTR" });
    }
    const elCpc = $("adsChartCpc");
    if (elCpc) {
      if (!withCpc.length) elCpc.innerHTML = `<div class="empty">지출·클릭수를 입력한 기록이 1건 이상이면 표시됩니다.</div>`;
      else elCpc.innerHTML = svgSimpleBars(withCpc.map((x) => ({ label: lbl(x.r), value: x.m.cpc, display: Math.round(x.m.cpc).toLocaleString("ko-KR") })), { color: "var(--blue)", aria: "기록별 CPC" });
    }
    const elSc = $("adsChartScatter");
    if (elSc) {
      const pts = recs.filter((r) => r.bid != null && r.bid > 0 && r.avgRnk != null).map((r) => ({ x: r.bid, y: Number(r.avgRnk), label: r.date || "" }));
      if (pts.length < 2) elSc.innerHTML = `<div class="empty">입찰가와 평균 노출 순위가 모두 있는 기록이 2건 이상이면 표시됩니다.</div>`;
      else elSc.innerHTML = svgScatter(pts, "입찰가 대비 평균 노출 순위");
    }
  }

  function saveAdsFromForm() {
    const f = readAdsForm();
    if (f.budget == null && f.bid == null && f.impressions == null && f.clicks == null && f.avgRnk == null) {
      showToast("저장할 값을 먼저 입력해 주세요");
      return;
    }
    const v = validateAdsInputs(f);
    if (v.errors.length) {
      renderAdsFormMsg(f);
      showToast(v.errors[0]);
      return;
    }
    const rec = { id: "a" + Date.now(), ...f };
    const recs = getAdsRecords();
    recs.push(rec);
    saveAdsRecords(recs);
    renderAdsRecords();
    renderAdsOutputs(rec);
    renderAdsDiag();
    showToast("집행 기록을 저장했어요");
  }

  function computeAdsDiagnosis() {
    const p = state.place;
    const diag = state.diagnosis || (p ? computeDiagnosis(p, state.feeds) : null);
    const recs = getAdsRecords();
    const latest = recs.length ? recs[recs.length - 1] : null;
    const form = readAdsForm();
    const live = calcMetrics(form);
    const items = [];

    // 1) CTR (25)
    let ctr = live.ctr;
    let ctrSrc = "입력값 기준";
    if (ctr == null && latest) {
      const lm = calcMetrics(latest);
      ctr = lm.ctr;
      ctrSrc = `최근 기록(${fmtDateStr(latest.date)}) 기준`;
    }
    const ctrScore = ctr == null ? 0 : ctr >= 3 ? 25 : ctr >= 2 ? 20 : ctr >= 1.5 ? 15 : ctr >= 1 ? 10 : ctr > 0 ? 5 : 0;
    items.push({
      label: "클릭률(CTR)",
      score: ctrScore,
      max: 25,
      ok: ctrScore >= 15,
      note: ctr != null ? `${ctr.toFixed(2)}% · ${ctrSrc} (자체 참고 기준: 3%↑ 우수 · 1.5%↑ 양호)` : "노출수·클릭수 기록이 없어 계산할 수 없음",
      guide: ctrScore < 15 ? "대표 사진과 한 줄 소구점을 먼저 바꿔 클릭률을 올린 뒤 입찰가를 조정하세요." : null,
    });

    // 2) 대표 사진·소재 (20)
    let creative = 0;
    const cNotes = [];
    if (p) {
      const stl = Number(p.stylesTotal || 0);
      const a = stl >= 50 ? 8 : stl >= 20 ? 6 : stl >= 10 ? 3 : 0;
      creative += a;
      cNotes.push(`시술 스타일 사진 ${fmtInt(stl)}개`);
      let photoDays = null;
      if (p.photoDates && p.photoDates.length) {
        const m = String(p.photoDates[0]).match(/(\d{4})\.(\d{2})\.(\d{2})/);
        if (m) photoDays = daysBetween(`${m[1]}-${m[2]}-${m[3]}`);
      }
      const b = photoDays == null ? 0 : photoDays <= 7 ? 6 : photoDays <= 30 ? 4 : photoDays <= 90 ? 1 : 0;
      creative += b;
      cNotes.push(photoDays != null ? `최근 사진 ${photoDays}일 전` : "최근 사진 확인 불가");
      const ph = p.photos || {};
      const biz = Number(ph.business || 0);
      const rev = Number(ph.placeReview || 0) + Number(ph.cp0 || 0);
      const c = biz > 0 ? 3 : 0;
      const d = rev > 0 ? 3 : 0;
      creative += c + d;
      cNotes.push(`업체 사진 표본 ${biz} · 리뷰 사진 표본 ${rev}`);
    } else {
      cNotes.push("플레이스 정보를 먼저 불러와 주세요");
    }
    items.push({
      label: "대표 사진 · 소재",
      score: creative,
      max: 20,
      ok: creative >= 14,
      note: cNotes.join(" · "),
      guide: creative < 14 ? "대표 사진을 손끝이 선명한 시술 사진으로 바꾸고, 최근 30일 안에 새 사진을 올려 주세요." : null,
    });

    // 3) 쿠폰·예약 연동 (15)
    let offer = 0;
    const oNotes = [];
    if (p) {
      const cp = Number(p.couponCount || 0);
      const bn = p.bookingUrl ? 5 : 0;
      const fd = p.feedExist ? 3 : 0;
      const cn = cp > 0 ? 7 : 0;
      offer = cn + bn + fd;
      oNotes.push(cp > 0 ? `쿠폰 ${cp}개` : "쿠폰 없음", p.bookingUrl ? "네이버 예약 연결" : "예약 링크 없음", p.feedExist ? "소식 운영" : "소식 없음");
    }
    items.push({
      label: "쿠폰 · 예약 연동",
      score: offer,
      max: 15,
      ok: offer >= 12,
      note: oNotes.join(" · ") || "플레이스 정보를 먼저 불러와 주세요",
      guide: offer < 12 ? "쿠폰을 등록하고 네이버 예약 버튼이 플레이스 첫 화면에 보이게 해 주세요." : null,
    });

    // 4) 키워드 적합도 (20) — SEO cat1 점수를 환산
    let kwScore = 0;
    let kwNote = "SEO 진단 전";
    if (diag) {
      const cat1 = diag.cats.find((c) => c.key === "cat1");
      if (cat1) {
        kwScore = Math.round((cat1.score / cat1.max) * 20);
        kwNote = `대표 키워드 적합도 ${cat1.score}/${cat1.max} → ${kwScore}점 환산`;
      }
    }
    items.push({
      label: "키워드 적합도",
      score: kwScore,
      max: 20,
      ok: kwScore >= 14,
      note: kwNote,
      guide: kwScore < 14 ? "대표 키워드를 ‘지역+시술’ 조합 5개로 채우고, 입찰 키워드도 같은 조합으로 맞춰 주세요." : null,
    });

    // 5) 입찰·기록 관리 (20)
    const daySet = new Set(recs.map((r) => r.date).filter(Boolean));
    const nDays = daySet.size || recs.length;
    const s1 = nDays >= 5 ? 8 : nDays >= 3 ? 6 : nDays === 2 ? 4 : nDays === 1 ? 2 : 0;
    const s2 = recs.some((r) => r.avgRnk != null) ? 4 : 0;
    const bids = new Set(recs.map((r) => r.bid).filter((v) => v != null));
    const s3 = bids.size >= 2 ? 4 : 0;
    const s4 = avgRatioFromRecords() != null ? 4 : 0;
    const mgmt = s1 + s2 + s3 + s4;
    items.push({
      label: "입찰 · 기록 관리",
      score: mgmt,
      max: 20,
      ok: mgmt >= 14,
      note: `기록 ${nDays}일 · 평균순위 기록 ${recs.filter((r) => r.avgRnk != null).length}건 · 입찰가 변경 ${bids.size}종 · CPC 계수 ${s4 ? "확인 가능" : "기록 부족"}`,
      guide: mgmt < 14 ? "7일 이상 기록을 쌓고, 입찰가를 10~20% 단위로 바꿔 가며 평균 노출 순위와 CTR을 비교해 보세요." : null,
    });

    const total = items.reduce((a, i) => a + i.score, 0);
    const grade = total >= 85 ? "매우 좋음" : total >= 70 ? "좋음" : total >= 55 ? "보통" : total >= 40 ? "보완 필요" : "기초 보강";
    const gradeCls = total >= 85 ? "b-ok" : total >= 70 ? "b-key" : total >= 55 ? "b-mid" : total >= 40 ? "b-warn" : "b-bad";

    const guide = [];
    const latestRank = latest && latest.avgRnk != null ? Number(latest.avgRnk) : form.avgRnk;
    if (recs.length < 2) guide.push("먼저 7일 이상의 집행 기록을 쌓아야 입찰가·소재 조정의 근거가 생깁니다. 같은 입찰가로 매일 또는 매주 기록해 보세요.");
    if (latestRank != null && latestRank > 5 && ctrScore >= 15) guide.push(`평균 노출 순위가 ${latestRank.toFixed(1)}위로 상단이 아닌데 클릭률은 괜찮은 편이세요. 입찰가를 10~20% 단위로 올리고 7일 뒤 평균 순위(avgRnk)를 비교해 보세요.`);
    if (ctrScore < 15) guide.push("노출은 되는데 클릭이 적다면 입찰가보다 먼저 대표 사진과 한 줄 소구점을 바꿔 클릭률을 올려 보세요.");
    if (offer < 12) guide.push("광고를 보고 들어온 고객이 바로 예약하도록 쿠폰·예약 버튼을 첫 화면에 보이게 해 주세요.");
    if (kwScore < 14) guide.push("입찰 키워드와 플레이스 대표 키워드를 ‘지역+시술’ 조합으로 맞춰 주세요. 키워드가 다르면 광고와 플레이스의 관련도가 떨어집니다.");
    if (!guide.length) guide.push("핵심 항목이 모두 채워져 있어요. 7일 단위로 기록해 비교하며 입찰가를 소폭 조정해 보세요.");

    return { total, grade, gradeCls, items, guide };
  }

  function renderAdsDiag() {
    const badge = $("adsDiagBadge");
    const totalEl = $("adsTotal");
    const gradeEl = $("adsGrade");
    const list = $("adsChecklist");
    const guideEl = $("adsGuide");
    if (!totalEl || !gradeEl) return;
    const d = computeAdsDiagnosis();
    totalEl.innerHTML = `${d.total}<small>/100</small>`;
    gradeEl.textContent = d.grade;
    gradeEl.className = `badge ${d.gradeCls}`;
    renderRing($("adsRing"), d.total, 100);
    if (badge) {
      badge.className = `badge ${d.gradeCls}`;
      badge.textContent = `${d.total}점 · ${d.grade}`;
    }
    // 5개 항목 + 체크리스트
    const itemRows = d.items
      .map(
        (it) => `<div class="chk-item" style="cursor:default">
          <span style="flex-shrink:0;font-weight:800;color:${it.ok ? "var(--green)" : "var(--amber)"}">${it.ok ? "✓" : "!"}</span>
          <span class="chk-text"><b>${esc(it.label)} · ${it.score}/${it.max}</b><span>${esc(it.note)}</span></span></div>`
      )
      .join("");
    if (list) {
      const saved = storageGet(LS.adsChecklist, {}) || {};
      const chk = ADS_CHECKLIST.map((c) => {
        const on = !!saved[c.id];
        return `<label class="chk-item ${on ? "done" : ""}"><input type="checkbox" data-chk-key="${esc(LS.adsChecklist)}" data-chk-id="${esc(c.id)}" ${on ? "checked" : ""}>
          <span class="chk-text"><b>${esc(c.title)}</b><span>${esc(c.desc)}</span></span></label>`;
      }).join("");
      // 기존 아이템을 다시 그리지 않고 항목별 점수는 별도 영역에 표시
      const exist = $("adsScoreItems");
      if (!exist) {
        const box = document.createElement("div");
        box.id = "adsScoreItems";
        box.className = "chk-list";
        list.parentNode.insertBefore(box, list);
      }
      $("adsScoreItems").innerHTML = itemRows;
      list.innerHTML = chk + `<div class="tiny" style="padding:2px 4px">체크리스트는 참고용이며 점수에는 반영되지 않습니다. 체크 상태는 이 브라우저에 저장됩니다.</div>`;
      list.querySelectorAll("input[data-chk-id]").forEach((inp) => {
        inp.addEventListener("change", () => {
          const st = storageGet(LS.adsChecklist, {}) || {};
          st[inp.getAttribute("data-chk-id")] = inp.checked;
          storageSet(LS.adsChecklist, st);
          renderAdsDiag();
        });
      });
    }
    if (guideEl) {
      guideEl.innerHTML = `<div class="notice-box info"><b>입찰가 조정 · 소재 개선 가이드</b><div class="chk-list" style="margin-top:8px">${d.guide
        .map((g) => `<div style="background:var(--card);border-radius:10px;padding:10px 12px;color:var(--text);font-weight:500;line-height:1.55">${esc(g)}</div>`)
        .join("")}</div></div>`;
    }
  }

  function renderAdsIdeas() {
    state.helper = state.helper || {};
    state.helper.adsIdeas = ADS_IDEAS;
    renderCopyList("adsCopyIdeas", ADS_IDEAS, "ads");
  }

  // ---------------------------------------------------------------------------
  // 탭
  // ---------------------------------------------------------------------------
  function switchTab(name) {
    document.querySelectorAll(".tab").forEach((t) => {
      const on = t.getAttribute("data-tab") === name;
      t.classList.toggle("active", on);
      t.setAttribute("aria-selected", on ? "true" : "false");
    });
    document.querySelectorAll(".tab-pane").forEach((p) => {
      p.classList.toggle("hidden", p.id !== "tab-" + name);
    });
    if (name === "seo") renderSeo();
    if (name === "helper") renderHelper();
    if (name === "ads") {
      renderAdsOutputs(readAdsForm());
      renderAdsRecords();
      renderAdsDiag();
      renderAdsIdeas();
    }
    if (name === "compete") renderCompeteSelect();
  }

  // ---------------------------------------------------------------------------
  // 이벤트 연결 · 시작
  // ---------------------------------------------------------------------------
  function initEvents() {
    document.querySelectorAll(".tab").forEach((t) => {
      t.addEventListener("click", () => switchTab(t.getAttribute("data-tab")));
    });
    const kwForm = $("kwForm");
    if (kwForm) {
      kwForm.addEventListener("submit", (e) => {
        e.preventDefault();
        const inp = $("kwInput");
        addKeyword(inp.value);
        inp.value = "";
      });
    }
    $("checkAllBtn").addEventListener("click", checkAllKeywords);
    $("refreshPlaceBtn").addEventListener("click", async () => {
      await loadPlace(true);
      await sleep(1100);
      await loadFeeds(true);
      renderSeo();
      renderHelper();
      renderAdsDiag();
      showToast("플레이스 정보를 새로 불러왔어요");
    });
    $("histKwSelect").addEventListener("change", renderHist);
    $("competeLoadBtn").addEventListener("click", loadCompete);
    $("saveReviewSnapBtn").addEventListener("click", forcePushReviewSnapshot);

    const copyAll = (btnId, key, sep) => {
      const b = $(btnId);
      if (!b) return;
      b.addEventListener("click", () => {
        const arr = (state.helper && state.helper[key]) || [];
        if (!arr.length) return;
        copyText(arr.map((x) => `[${x.title}]\n${x.text}`).join(sep || "\n\n"), b);
      });
    };
    copyAll("copyAllFeedBtn", "feed");
    copyAll("copyAllKwBtn", "keywords");
    copyAll("copyAllReplyBtn", "replies");
    copyAll("copyAllAdBtn", "adsIdeas");

    // 광고 폼
    const adsForm = $("adsForm");
    if (adsForm) {
      adsForm.addEventListener("submit", (e) => {
        e.preventDefault();
        saveAdsFromForm();
      });
      adsForm.querySelectorAll("input").forEach((inp) => {
        inp.addEventListener("input", () => {
          renderAdsOutputs(readAdsForm());
          renderAdsDiag();
        });
      });
    }
    const calcBtn = $("adsCalcBtn");
    if (calcBtn) {
      calcBtn.addEventListener("click", () => {
        renderAdsOutputs(readAdsForm());
        renderAdsDiag();
        showToast("입력값으로 계산했어요 (저장 안 함)");
      });
    }
  }

  function init() {
    loadKeywords();
    renderKwChips();
    renderRankTable();
    renderHistSelect();
    renderCompeteSelect();
    renderChecklists();
    renderReviewTrend();
    renderHelper();
    renderAdsIdeas();

    const dateInput = $("adsDate");
    if (dateInput && !dateInput.value) dateInput.value = isoDateToday();
    renderAdsOutputs(readAdsForm());
    renderAdsRecords();
    renderAdsDiag();

    initEvents();
    renderHero();

    (async () => {
      await loadPlace(false);
      await sleep(1000);
      await loadFeeds(false);
      renderSeo();
      renderHelper();
      renderAdsDiag();
    })();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
