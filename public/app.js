/* 플레이스 레이더 — app.js (프레임워크 없음, 바닐라 JS · 전 업종·전 업체 지원) */
(() => {
  "use strict";

  // ---------------------------------------------------------------------------
  // 기본 정보 — 기본 매장은 그린네일 금천점(1918544219). 다른 업체는 상단에서 전환한다.
  // ---------------------------------------------------------------------------
  const DEFAULT_STORE = {
    id: "1918544219",
    name: "그린네일 금천점",
    road: "서울 금천구 독산로74길 6 1층 (독산동 1020-3)",
    hours: "매일 10:00~21:00",
    tel: "0507-1354-2861",
  };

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

  // localStorage 키를 place_id별로 분리한다(매장 전환 시 히스토리·광고 기록이 섞이지 않게).
  // 기본 매장(그린네일 금천점)은 이전 버전의 접두사 없는 키(gnpr_*_v1)도 함께 읽어 그대로 이어 쓴다.
  function scopedKey(base) {
    return `${base}:${state.placeId}`;
  }
  function storageGetScoped(base, fallback) {
    const scoped = storageGet(scopedKey(base), undefined);
    if (scoped !== undefined) return scoped;
    if (state.placeId === DEFAULT_STORE.id) {
      const legacy = storageGet(base, undefined);
      if (legacy !== undefined) return legacy;
    }
    return fallback;
  }
  function storageSetScoped(base, value) {
    return storageSet(scopedKey(base), value);
  }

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
    placeId: DEFAULT_STORE.id,
    place: null,
    placeMeta: { loaded: false, error: null, fromLast: false, lastTs: null },
    feeds: null,
    feedsMeta: { loaded: false, error: null, fromLast: false, lastTs: null },
    profile: null,
    keywords: [],
    defaultKeywords: [],
    goalKeywords: [],
    ranks: {}, // kw -> {status:'idle'|'loading'|'ok'|'error', data, error, checkedAt: ts, cached, age_label}
    checkingAll: false,
    compete: { kw: null, loading: false, competitors: {}, ranAt: null },
    diagnosis: null,
    seoCopyTexts: {},
    helper: {},
    search: { loading: false, items: [], query: "", error: null, total: null, searched: false },
  };

  // ---------------------------------------------------------------------------
  // 키워드 · 히스토리 (매장 place_id별로 분리 저장)
  // ---------------------------------------------------------------------------
  function loadKeywords() {
    const saved = storageGetScoped(LS.keywords, null);
    const list = Array.isArray(saved) ? saved.filter((k) => typeof k === "string" && k.trim()) : null;
    state.keywords = list && list.length ? list.slice(0, 20) : state.defaultKeywords.slice();
  }
  function saveKeywords() {
    storageSetScoped(LS.keywords, state.keywords);
  }
  function isDefaultKeyword(k) {
    return state.defaultKeywords.includes(k);
  }
  function renderGoalChips() {
    const box = $("goalChips");
    if (!box) return;
    const goals = state.goalKeywords || [];
    if (!goals.length) {
      box.innerHTML = `<span class="tiny">플레이스 정보를 불러오면 이 매장의 지역·업종에 맞는 목표 키워드를 만듭니다.</span>`;
      return;
    }
    box.innerHTML = goals.map((g) => {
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
    const goal = (state.goalKeywords || []).find((g) => g.kw === kw);
    if (goal) showToast(`목표 키워드 ‘${kw}’를 추적 목록에 추가했어요`);
  }

  function getHistory() {
    const h = storageGetScoped(LS.rankHistory, {});
    return h && typeof h === "object" ? h : {};
  }
  function getLastRankMap() {
    const h = storageGetScoped(LS.lastRank, {});
    return h && typeof h === "object" ? h : {};
  }
  function pushHistory(kw, entry) {
    const h = getHistory();
    const arr = Array.isArray(h[kw]) ? h[kw] : [];
    // 히스토리에는 가벼운 요약만 저장한다(용량 절약)
    arr.push({ ts: entry.ts, rank: entry.rank, found: !!entry.found, label: entry.label || "", total: entry.total != null ? entry.total : null, scanned: entry.scanned != null ? entry.scanned : null });
    h[kw] = arr.slice(-40);
    storageSetScoped(LS.rankHistory, h);
    if (entry.data) {
      const last = getLastRankMap();
      last[kw] = { ts: entry.ts, data: entry.data };
      storageSetScoped(LS.lastRank, last);
    }
  }
  function historyFor(kw) {
    const h = getHistory();
    return Array.isArray(h[kw]) ? h[kw] : [];
  }

  // ---------------------------------------------------------------------------
  // 플레이스 · 소식 불러오기 (현재 선택된 매장 state.placeId 기준)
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
    const j = await apiGet(`/api/place?id=${state.placeId}${force ? "&force=1" : ""}`);
    if (btn) btn.disabled = false;
    if (j.ok) {
      state.place = j.data;
      state.placeMeta = { loaded: true, error: null, fromLast: false, lastTs: Date.now() };
      storageSetScoped(LS.placeLast, { ts: Date.now(), fetched_at: j.fetched_at, data: j.data });
      setDataBadge(j.cached ? `캐시 기준 · ${j.age_label || "방금 전"}` : "실시간 조회 완료", "");
      $("heroError").classList.add("hidden");
      maybePushReviewSnapshot(j.data);
      renderAllFromPlace();
      return true;
    }
    const last = storageGetScoped(LS.placeLast, null);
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
    const j = await apiGet(`/api/feeds?id=${state.placeId}${force ? "&force=1" : ""}`);
    if (j.ok) {
      state.feeds = j.data;
      state.feedsMeta = { loaded: true, error: null, fromLast: false, lastTs: Date.now() };
      storageSetScoped(LS.feedsLast, { ts: Date.now(), fetched_at: j.fetched_at, data: j.data });
      return true;
    }
    const last = storageGetScoped(LS.feedsLast, null);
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

    $("storeName").textContent = p.name || DEFAULT_STORE.name;
    const metaParts = [];
    metaParts.push(p.roadAddress || DEFAULT_STORE.road);
    if (p.hoursSummary) metaParts.push(p.hoursSummary);
    if (p.tel) metaParts.push(p.tel);
    $("storeMeta").textContent = metaParts.join(" · ");
    $("placeBadge").textContent = `네이버 플레이스 ${p.id || state.placeId}`;
    const curBadge = $("currentStoreBadge");
    if (curBadge) curBadge.textContent = `현재 매장: ${p.name || p.id || state.placeId}`;
    try {
      document.title = `${p.name || "플레이스"} · 플레이스 레이더 | 네이버 플레이스 순위 · 경쟁 · SEO · 광고 진단`;
    } catch (e) {}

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
    setLink("openPlaceLink", p.placeUrl);
    setLink("openReviewLink", p.reviewUrl);
    setLink("openFeedLink", p.feedUrl);
    updateDynamicLinks(p);
  }

  // 현재 매장에 맞춰 빠른 이동 링크 · 예약 링크 · 기본 매장 전용 링크를 갱신한다.
  function updateDynamicLinks(p) {
    if (!p) return;
    const pid = String(p.id || state.placeId);
    const base = `https://pcmap.place.naver.com/place/${pid}`;
    const map = {
      qlPlacePc: `${base}/home`,
      qlPlaceMobile: `https://m.place.naver.com/place/${pid}/home`,
      qlReview: `${base}/review`,
      qlFeed: `${base}/feed`,
      qlPhoto: `${base}/photo`,
      qlPrice: `${base}/price`,
      qlSmartplace: `https://new-m.smartplace.naver.com/place/${pid}/home`,
      glPlace: `${base}/home`,
      glSmartplace: `https://new-m.smartplace.naver.com/place/${pid}/home`,
    };
    Object.keys(map).forEach((id) => {
      const a = $(id);
      if (a) a.href = map[id];
    });
    ["qlBooking", "glBooking"].forEach((id) => {
      const a = $(id);
      if (!a) return;
      if (p.bookingUrl) {
        a.href = p.bookingUrl;
        a.classList.remove("hidden");
      } else {
        a.classList.add("hidden");
      }
    });
    document.querySelectorAll("[data-default-only]").forEach((el) => {
      el.classList.toggle("hidden", pid !== DEFAULT_STORE.id);
    });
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
    const j = await apiGet(`/api/rank?keyword=${encodeURIComponent(kw)}&id=${state.placeId}${force ? "&force=1" : ""}`);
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
  // 경쟁 매장 비교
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

  // 사진 지표 — 네일처럼 스타일 사진 총수(stylesTotal)가 있으면 그 값을, 없으면 사진 총수(photoTotal)를 비교한다.
  function photoMetric(place) {
    if (!place) return 0;
    const st = Number(place.stylesTotal || 0);
    if (st > 0) return st;
    return Number(place.photoTotal || 0);
  }
  function photoMetricLabel(place) {
    return place && Number(place.stylesTotal || 0) > 0 ? "시술 스타일 사진" : "사진 수";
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
      head.innerHTML = "";
      body.innerHTML = `<tr><td colspan="7"><div class="empty">키워드를 고르고 ‘상위 5곳 비교 불러오기’를 눌러 주세요. 먼저 ‘대시보드’에서 순위 점검을 하면 순위 데이터가 준비됩니다.</div></td></tr>`;
      if (cardsBox) cardsBox.innerHTML = `<div class="empty">비교를 불러오면 경쟁 매장별 카드가 표시됩니다.</div>`;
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

    const usName = (us && us.name) || DEFAULT_STORE.name;
    const th = `<tr>
      <th style="position:sticky;left:0;background:var(--card);z-index:1">항목</th>
      <th style="background:var(--key-soft)">${esc(usName)}</th>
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
    // 사진(시술 스타일 · 일반 사진)
    rows.push(`<tr><td style="font-weight:700;position:sticky;left:0;background:var(--card)">${esc(photoMetricLabel(us))}</td>
      <td style="background:var(--key-soft)">${us ? fmtInt(photoMetric(us)) + "개" : "–"}</td>
      ${compCols.map((c) => compCell(c, (d) => fmtInt(photoMetric(d)) + "개")).join("")}</tr>`);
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
          <div class="row-top"><p class="row-title">${esc(us.name || DEFAULT_STORE.name)} <span class="badge b-key">우리 매장 · ${esc(ourRank)}</span></p>
          <a class="copy-btn" href="${esc(us.placeUrl || `https://pcmap.place.naver.com/place/${state.placeId}/home`)}" target="_blank" rel="noopener" style="text-decoration:none">플레이스 열기</a></div>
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
          inner = `<p class="row-sub">방문자 리뷰 ${fmtInt(d.visitorReviews)} · 블로그 리뷰 ${fmtInt(d.blogReviews)} · 평점 ${d.visitorScore != null ? Number(d.visitorScore).toFixed(2) : "–"} · 쿠폰 ${d.couponCount}개 · 사진 ${fmtInt(photoMetric(d))}</p>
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
      box.innerHTML = `<div class="empty"><span class="spin"></span> 경쟁 매장 정보를 불러오면 상위 5곳과의 숫자 격차가 표시됩니다.</div>`;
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
    addNum(photoMetricLabel(us), photoMetric(us), loaded.map((d) => photoMetric(d)), "장");
    addNum("메뉴 수", (us.menus || []).length, loaded.map((d) => (d.menus || []).length), "개");
    {
      const k = loaded.filter((d) => d.feedExist).length;
      const badge = us.feedExist
        ? `<span class="badge b-ok">운영 중 ✓</span>`
        : k > 0
        ? `<span class="badge b-warn">+ 소식 등록 필요</span>`
        : `<span class="badge b-idle">경쟁 매장도 미운영</span>`;
      rows.push(gapRowHtml("소식(피드) 운영", us.feedExist ? "운영 중" : "없음", `상위 ${n}곳 중 ${k}곳 운영`, badge));
    }
    {
      const k = loaded.filter((d) => Number(d.couponCount || 0) > 0).length;
      const ours = Number(us.couponCount || 0);
      const badge = ours > 0
        ? `<span class="badge b-ok">쿠폰 ${ours}개 ✓</span>`
        : k > 0
        ? `<span class="badge b-warn">+ 쿠폰 등록 필요</span>`
        : `<span class="badge b-idle">경쟁 매장도 없음</span>`;
      rows.push(gapRowHtml("쿠폰", ours > 0 ? `${ours}개` : "없음", `상위 ${n}곳 중 ${k}곳 보유`, badge));
    }
    {
      const k = comps.filter((c) => c.reservation).length;
      const badge = us.bookingUrl
        ? `<span class="badge b-ok">예약 연결 ✓</span>`
        : k > 0
        ? `<span class="badge b-warn">+ 예약 링크 필요</span>`
        : `<span class="badge b-idle">경쟁 매장도 없음</span>`;
      rows.push(gapRowHtml("네이버 예약", us.bookingUrl ? "예약 연결" : "없음", `상위 ${comps.length}곳 중 ${k}곳 연결`, badge));
    }
    const behind = rows.filter((r) => r.includes("b-warn")).length;
    box.innerHTML = `<p class="card-note tiny" style="margin:0 0 8px">비교 가능한 경쟁 매장 <b>${n}곳</b>의 평균과 비교했어요. <b>+N 필요</b>는 평균에 도달하려면 더 필요한 숫자입니다.${behind === 0 ? " 지금은 모든 항목이 상위 5곳 평균 이상이에요." : ""}</p><div class="gap-list">${rows.join("")}</div>`;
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
    { id: "kw5", title: "대표 키워드 5개를 지역+업종·서비스 조합으로 채웠다", desc: "예: 지역명 + 업종/대표 서비스 (한 줄에 키워드 1개)" },
    { id: "intro", title: "소개글 첫 문단에 지역명·업종/서비스를 자연스럽게 넣었다", desc: "첫 2줄 안에 ‘지역 + 업종’이 읽히게" },
    { id: "road", title: "오시는 길에 도보 시간·랜드마크·주차 안내를 적었다", desc: "가까운 역·랜드마크·주차장 이름과 도보 시간을 함께" },
    { id: "feed", title: "이번 주 소식(새 메뉴·소식·사진)을 올렸다", desc: "플레이스 소식 탭에 사진 1장 이상과 함께" },
    { id: "coupon", title: "쿠폰(첫 방문·리뷰 이벤트)을 등록하고 기간을 갱신했다", desc: "기간이 지난 쿠폰은 내리고 새 쿠폰으로 교체" },
    { id: "menu", title: "메뉴·가격표를 최신으로 정리하고 메뉴 사진을 넣었다", desc: "가격이 비어 있는 메뉴가 없는지 확인" },
    { id: "style", title: "대표 사진·사진을 주 2회 이상 올렸다", desc: "사진을 모아 두고 꾸준히 업로드" },
    { id: "reply", title: "방문자 리뷰에 48시간 안에 답글을 달았다", desc: "미답글 리뷰 관리 체크리스트와 함께 확인" },
    { id: "bloglink", title: "블로그 후기를 플레이스에 연결했다", desc: "블로그 글을 플레이스 ‘블로그 리뷰’에 연결" },
    { id: "booking", title: "네이버 예약을 켜고 예약 메뉴를 정리했다", desc: "예약 버튼이 플레이스 첫 화면에 보이는지 확인" },
  ];

  const REPLY_CHECKLIST = [
    { id: "r1", title: "새 방문자 리뷰 확인", desc: "플레이스 리뷰 탭을 ‘최신순’으로 보고 새 리뷰를 확인했어요" },
    { id: "r2", title: "사진 리뷰에 감사 답글", desc: "사진 속 메뉴·서비스·분위기를 한 가지 언급해 답글을 달았어요" },
    { id: "r3", title: "3점 이하 리뷰에 정중한 답글", desc: "사과 + 보수·재방문 안내를 남겼어요" },
    { id: "r4", title: "질문형 리뷰에 답글", desc: "예약·가격·영업시간 질문에 답하고 소개글을 보강했어요" },
    { id: "r5", title: "오래된 미답글 0건", desc: "7일 이상 지난 미답글이 없는지 확인했어요" },
    { id: "r6", title: "답글에 대표 키워드 1회", desc: "지역+업종/서비스 키워드를 자연스럽게 한 번 넣었어요" },
  ];

  const CAT_META = {
    cat1: { title: "대표 키워드 5개 적합도", max: 25 },
    cat2: { title: "소개글 · 오시는 길 키워드 밀도", max: 20 },
    cat3: { title: "소식 · 쿠폰 최신성", max: 20 },
    cat4: { title: "메뉴 · 가격표 · 사진", max: 20 },
    cat5: { title: "리뷰 기반 (방문자+블로그+평점)", max: 15 },
  };

  const normText = (s) => String(s || "").replace(/\s+/g, "").toLowerCase();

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

  // ---------------------------------------------------------------------------
  // 매장 프로필 — 지역·업종·서비스를 플레이스 실측 데이터에서 동적으로 추출
  // (네일 전용 고정 단어 없이 모든 업종에 같은 규칙을 적용한다)
  // ---------------------------------------------------------------------------
  const CITY_SUFFIX_RE = /(특별시|광역시)$/;
  const DISTRICT_RE = /[가-힣]+(구|군)$/;
  const NEIGHBORHOOD_RE = /[가-힣]+(동|읍|면)$/;
  const CATEGORY_SUFFIX_RE = /(아트|샵|점|전문점|식당|구이|집|카페|베이커리|미용실)$/u;
  const GENERIC_CAT_SUFFIX_RE = /(아트|샵|점|전문점|구이)$/u;
  const AMENITY_STOP = [
    "예약", "무선 인터넷", "와이파이", "대기공간", "간편결제", "제로페이", "지역화폐", "카드", "현금영수증",
    "남/녀 화장실 구분", "단체 이용 가능", "주차", "발렛파킹", "반려동물 동반", "유아의자", "유아전용의자",
    "유아시설", "유아시설 (놀이방)", "놀이방", "휠체어", "출입구 휠체어 이용가능", "화장실 휠체어 이용가능",
    "좌석 휠체어 이용가능", "장애인 주차구역", "포장", "배달", "심야영업", "흡연", "금연", "예약 우선제",
  ];
  const TEXT_STOP = [
    "예약", "가능", "있습니다", "없습니다", "합니다", "입니다", "안내", "문의", "이용", "고객", "매장", "방문",
    "시간", "주소", "영업", "영업시간", "때문", "그리고", "또는", "에서", "으로", "주차장", "가까운", "편하게",
    "감사합니다", "진행", "운영", "준비", "있는", "위해", "통해", "대한", "모든", "매번", "함께", "위치",
  ];
  const MENU_STOP = ["첫방문", "best", "이달의", "추천", "세트", "할인", "이벤트", "신규", "단품", "옵션", "기본", "고급", "한정", "신상", "특별", "보통"];
  const FALSE_DONG = ["운동", "행동", "활동", "변동", "자동", "수동", "공동", "노동", "감동", "합동", "이동", "진동", "부동", "소동", "유동", "시동", "작동", "구동", "대동", "폭동", "충동", "반려동", "전지역", "지역"];

  function buildPlaceProfile(place) {
    const p = place || {};
    const NT = (s) => normText(s);
    const clean = (s) => String(s == null ? "" : s).replace(/^[\s\-–—•·*※]+|[\s\-–—•·*※]+$/g, "").replace(/\s+/g, " ").trim();
    const isStop = (t, list) => list.some((x) => NT(x) === NT(t));

    // 1) 주소에서 시·구·동
    const addrTokens = String(p.address || "").replace(/[(),]/g, " ").split(/\s+/).filter(Boolean);
    const roadTokens = String(p.roadAddress || "").replace(/[(),]/g, " ").split(/\s+/).filter(Boolean);
    const pick = (tokens, re) => tokens.find((t) => re.test(t)) || "";
    const city = pick(addrTokens, CITY_SUFFIX_RE) || pick(roadTokens, CITY_SUFFIX_RE);
    const district = pick(addrTokens, DISTRICT_RE) || pick(roadTokens, DISTRICT_RE);
    const neighborhood = pick(addrTokens, NEIGHBORHOOD_RE) || pick(roadTokens, NEIGHBORHOOD_RE);

    const contexts = [p.description, p.roadText, p.parkingText].map((x) => String(x || "")).join("\n");
    const kwList = (p.keywordList || []).map((k) => String(k || "").trim()).filter(Boolean).slice(0, 5);

    // 2) 지역 후보 — 동네 → 구 → 역 → 인근 동·구
    const regions = [];
    const VERB_END_RE = /(다면|하면|시면|되면|으면|면서|는데|지만|니다)$/;
    const pushRegion = (raw) => {
      const t = clean(raw).replace(/(에서|으로|로|에|은|는|이|가|도|와|과|까지|부터)$/, "");
      if (t.length < 2 || t.length > 8) return;
      if (!/^[가-힣0-9]+$/.test(t)) return;
      if (FALSE_DONG.includes(t) || VERB_END_RE.test(t)) return;
      if (regions.some((x) => NT(x) === NT(t))) return;
      regions.push(t);
    };
    if (neighborhood) pushRegion(neighborhood);
    if (district && district !== neighborhood) pushRegion(district);

    const stations = [];
    const kwStations = [];
    const stationRe = /([가-힣0-9]{2,8}역)/g;
    let sm;
    while ((sm = stationRe.exec(contexts)) !== null && stations.length < 1) {
      const st = sm[1];
      if (/지하철역|기차역/.test(st) || stations.includes(st)) continue;
      stations.push(st);
    }
    kwList.forEach((k) => {
      const m = String(k).match(/^([가-힣0-9]{2,8}역)/);
      if (m && !stations.some((s) => NT(s) === NT(m[1])) && !kwStations.some((s) => NT(s) === NT(m[1]))) kwStations.push(m[1]);
    });
    stations.slice(0, 1).forEach(pushRegion);

    // 업종·메뉴명은 지명이 아니다 (예: 소고기구이 → '소고기구', 짬뽕냉면)
    const nonRegionText = [String(p.category || ""), ...(p.menus || []).map((m) => String((m && m.name) || ""))].join(" ");
    const dongFrom = (text) => {
      String(text || "")
        .split(/[\s,./()\[\]{}:;!?~|·‘’"'\-]+/)
        .forEach((tok) => {
          if (regions.length >= 6) return;
          const m = String(tok).match(/^([가-힣]{2,5}(?:동|읍|면|구))/);
          if (!m) return;
          const t = m[1];
          if (t && nonRegionText.includes(t)) return;
          if (FALSE_DONG.includes(t) || VERB_END_RE.test(t) || /(전지역|지역|지구|구청|구민)$/.test(t)) return;
          if (district === t || neighborhood === t) return;
          pushRegion(t);
        });
    };
    dongFrom(p.description);
    dongFrom(p.roadText);
    dongFrom(p.parkingText);
    kwList.forEach((k) => {
      if (regions.length >= 6) return;
      const m = String(k).match(/^([가-힣]{2,5}(?:동|구))/);
      if (m && !/(구청|구민)$/.test(m[1]) && !FALSE_DONG.includes(m[1]) && !VERB_END_RE.test(m[1])) pushRegion(m[1]);
    });
    // 대표 키워드에서만 나온 역 이름은 인근 동 이름 뒤에 붙인다
    kwStations.slice(0, 2).forEach((st) => { if (regions.length < 6) pushRegion(st); });
    const regionList = regions.slice(0, 6);
    const regionStems = [];
    regionList.forEach((r) => {
      if (!regionStems.includes(r)) regionStems.push(r);
      const stem = r.replace(/(동|읍|면|구|군|역)$/, "");
      if (stem.length >= 2 && !regionStems.includes(stem)) regionStems.push(stem);
    });
    const hasRegionIn = (kw) => {
      const nk = NT(kw);
      return regionStems.some((r) => r && nk.includes(NT(r)));
    };
    // 대표 키워드에서 지역 접두어를 떼고 서비스 부분만 남긴다 (예: 독산동네일 → 네일)
    const stripRegion = (kw) => {
      let s = String(kw || "").trim();
      const m = s.match(/^[가-힣0-9]{2,8}(?:구청|동|읍|면|구|역)/);
      if (m && m[0].length >= 2 && m[0].length < s.length) return s.slice(m[0].length).trim();
      const all = regionList.concat(regionStems).filter(Boolean).sort((a, b) => b.length - a.length);
      for (const r of all) {
        if (NT(s).startsWith(NT(r)) && s.length > r.length) return s.slice(r.length).trim();
      }
      return s;
    };

    // 3) 업종·서비스 단어
    const categories = String(p.category || "").trim().split(/[,/>|]+/).map((s) => s.trim()).filter(Boolean);
    const nameTokens = String(p.name || "").split(/\s+/).map((x) => NT(x)).filter(Boolean);
    const serviceTerms = [];
    const addService = (raw) => {
      const t = clean(raw).replace(/\(.*?\)/g, " ").replace(/\s+/g, " ").trim();
      if (t.length < 2 || t.length > 20) return;
      const n = NT(t);
      if (!n || /\d/.test(t)) return;
      if (isStop(t, AMENITY_STOP) || isStop(t, MENU_STOP) || isStop(t, TEXT_STOP)) return;
      if (regionStems.some((r) => r && NT(r) === n)) return;
      if (nameTokens.includes(n)) return;
      if (serviceTerms.some((x) => NT(x) === n)) return;
      serviceTerms.push(t);
    };
    const catStems = [];
    categories.forEach((c) => {
      addService(c);
      const stem = c.replace(CATEGORY_SUFFIX_RE, "");
      if (stem.length >= 2 && stem !== c) {
        addService(stem);
        if (!catStems.includes(stem)) catStems.push(stem);
      } else if (c.length >= 2 && !catStems.includes(c)) {
        catStems.push(c);
      }
    });
    if (categories.length >= 2) {
      let pre = categories[0];
      for (let i = 1; i < categories.length; i++) {
        while (pre && !categories[i].startsWith(pre)) pre = pre.slice(0, -1);
      }
      if (pre.length >= 2) addService(pre);
    }

    const kwSuffixes = [];
    kwList.forEach((k) => {
      const suffix = stripRegion(k);
      if (suffix.length >= 2 && !kwSuffixes.some((s) => NT(s) === NT(suffix))) kwSuffixes.push(suffix);
      if (hasRegionIn(k)) addService(suffix);
    });
    kwList.forEach((k) => {
      if (hasRegionIn(k)) return;
      const nk = NT(k);
      const related = categories.some((c) => NT(c).includes(nk) || nk.includes(NT(c))) || serviceTerms.some((s) => { const ns = NT(s); return ns === nk || ns.includes(nk); });
      if (related) addService(k);
    });

    const menus = Array.isArray(p.menus) ? p.menus : [];
    const menuGroups = [];
    const menuNames = [];
    menus.forEach((m) => {
      const g = clean(m && m.group);
      if (g && !menuGroups.some((x) => NT(x) === NT(g))) menuGroups.push(g);
      const nm = clean(m && m.name);
      if (nm) menuNames.push(nm);
      if (nm && m && m.group) {
        const gg = clean(m.group);
        if (gg && !menuGroups.some((x) => NT(x) === NT(gg))) menuGroups.push(gg);
      }
    });
    menuGroups.forEach((g) => {
      if (g.length >= 2) addService(g);
      g.split(/\s+/).forEach((t) => { if (t.length >= 2) addService(t); });
    });
    const MENU_NOISE_RE = /(첫방문|할인|포토리뷰|결제|이벤트|쿠폰|리뷰)/;
    menuNames.forEach((nm) => {
      nm.split(/[|/·,()\[\]\-–—]+/).map((t) => clean(t)).forEach((t) => {
        if (t.length < 2 || t.length > 12 || /\d/.test(t)) return;
        if (MENU_NOISE_RE.test(t) || /^[A-Za-z0-9\s+]+$/.test(t)) return;
        addService(t);
      });
    });

    const features = [];
    const addFeature = (raw) => {
      const t = clean(raw);
      if (t.length < 2 || isStop(t, AMENITY_STOP)) return;
      if (!features.some((x) => NT(x) === NT(t))) features.push(t);
      addService(t);
      t.split(/\s+/).forEach((w) => { if (w.length >= 2) addService(w); });
    };
    (p.themes || []).forEach(addFeature);
    (p.facilities || []).forEach(addFeature);
    const coreServices = serviceTerms.slice();

    // 소개글 낱말 보강 — 이미 찾은 서비스 단어를 포함하는 낱말만 (조사 꼬리 제거)
    const descTokens = [];
    const descSeen = {};
    String(p.description || "")
      .split(/[\s,.;:!?()[\]{}<>"'‘’“”~|·/\\+\-–—]+/)
      .forEach((tokRaw) => {
        const t = clean(tokRaw).replace(/(부터|까지|에서|으로|처럼|보다|같이|하고|에는|에도|입니다|이다|로|을|를|이|가|은|는|의|에|도|와|과|만)$/, "");
        if (t.length < 2 || t.length > 10 || !/^[가-힣A-Za-z0-9]+$/.test(t)) return;
        if (isStop(t, TEXT_STOP) || isStop(t, AMENITY_STOP) || isStop(t, MENU_STOP)) return;
        if (descSeen[NT(t)]) return;
        descSeen[NT(t)] = true;
        descTokens.push(t);
      });
    const rootTokens = descTokens
      .filter((tok) => {
        const n = NT(tok);
        return coreServices.some((r) => { const nr = NT(r); return nr.length >= 2 && n.includes(nr); });
      })
      .sort((x, y) => NT(x).length - NT(y).length);
    rootTokens.forEach((tok) => addService(tok));
    const serviceTermsAll = serviceTerms.slice(0, 32);

    // 4) 지역+서비스 조합에 쓸 서비스 단어 (카테고리 → 대표 키워드 → 특징 순)
    const comboSeeds = [];
    const seedAdd = (raw) => {
      const t = clean(raw);
      if (t.length < 2 || t.replace(/\s+/g, "").length > 6) return;
      if (!/^[가-힣A-Za-z]+$/.test(t.replace(/\s+/g, " "))) return;
      const n = NT(t);
      if (comboSeeds.some((x) => NT(x) === n)) return;
      comboSeeds.push(t);
    };
    catStems.forEach(seedAdd);
    const rootBase = catStems[0] || categories[0] || "";
    const rootNorm = NT(rootBase);
    // 대표 키워드의 서비스 부분을 빈도순으로
    const freq = {};
    kwList.forEach((k) => {
      const s = stripRegion(k);
      if (s.length >= 2 && s.length <= 8) freq[s] = (freq[s] || 0) + 1;
    });
    Object.keys(freq)
      .sort((a, b) => freq[b] - freq[a])
      .forEach((s) => { if (!GENERIC_CAT_SUFFIX_RE.test(s)) seedAdd(s); });
    // 카테고리 뿌리를 포함하는 서비스 단어(예: 젤네일, 웨딩네일)
    serviceTermsAll.forEach((t) => {
      if (rootNorm.length >= 2 && NT(t).includes(rootNorm) && !GENERIC_CAT_SUFFIX_RE.test(t)) seedAdd(t);
    });
    // 특징·메뉴 묶음 등 나머지
    coreServices.forEach((t) => { if (/^[가-힣]+(\s[가-힣]+)?$/.test(t)) seedAdd(t); });
    const comboServices = comboSeeds.slice(0, 5);
    const comboServiceRoot = comboServices[0] || categories[0] || "";

    // 5) 운영 정보
    const conveniences = Array.isArray(p.conveniences) ? p.conveniences.map((x) => String(x)) : [];
    const hasWeekend = (p.hours || []).some((h) => /토|일/.test(String((h && h.day) || "")));
    const prices = menus
      .map((m) => String((m && m.price) || "").replace(/,/g, "").match(/(\d{3,})/))
      .filter(Boolean)
      .map((m) => Number(m[1]))
      .filter((n) => Number.isFinite(n) && n > 0);
    const priceMin = prices.length ? Math.min(...prices) : null;
    const priceMax = prices.length ? Math.max(...prices) : null;

    const stylesTotalNum = Number(p.stylesTotal || 0);
    const photoTotalNum = Number(p.photoTotal || 0);
    const photoMetricNum = stylesTotalNum > 0 ? stylesTotalNum : photoTotalNum;

    const strongPoints = (p.votedKeywords || [])
      .map((v) => String((v && v.name) || "").trim())
      .filter(Boolean)
      .slice(0, 4);

    return {
      city,
      cityShort: city.replace(CITY_SUFFIX_RE, ""),
      district,
      neighborhood,
      regions: regionList,
      regionStems,
      stations,
      categories,
      categoryRaw: String(p.category || "").trim(),
      serviceTerms: serviceTermsAll,
      coreServices,
      kwSuffixes,
      comboServices,
      primaryService: comboServiceRoot,
      features,
      menus,
      menuGroups,
      menuNames,
      priceMin,
      priceMax,
      conveniences,
      hasWeekend,
      hasReservation: conveniences.includes("예약") || !!p.bookingUrl,
      parkingFree: !!p.parkingFree,
      hasBasicParking: !!p.hasBasicParking,
      nearbyParking: !!p.nearbyParking,
      parkingText: String(p.parkingText || ""),
      stylesTotal: stylesTotalNum,
      photoTotal: photoTotalNum,
      photoMetric: photoMetricNum,
      strongPoints,
      kwList,
    };
  }

  // 키워드가 ‘지역’을 포함하는지 / ‘서비스·업종’ 단어를 포함하는지 (프로필 기준)
  function profileKeywordHasRegion(prof, kw) {
    const nk = normText(kw);
    return prof.regionStems.some((r) => r && nk.includes(normText(r)));
  }
  function profileKeywordHasService(prof, kw) {
    const nk = normText(kw);
    return (
      prof.serviceTerms.some((s) => { const ns = normText(s); return ns.length >= 2 && nk.includes(ns); }) ||
      prof.categories.some((c) => nk.includes(normText(c)))
    );
  }

  // 이 매장의 기본 추적 키워드 4개 — 지역 우선순위(동네·구·역·인근) × 대표 서비스
  function buildDefaultKeywords(place) {
    const prof = buildPlaceProfile(place);
    const svc = prof.comboServices[0] || prof.categories[0] || "";
    if (!svc) return [];
    const out = [];
    prof.regions.slice(0, 4).forEach((r) => {
      const kw = `${r} ${svc}`.replace(/\s+/g, " ").trim();
      if (kw && !out.some((x) => normText(x) === normText(kw))) out.push(kw);
    });
    return out.slice(0, 4);
  }

  // 이 매장의 목표(롱테일) 키워드 6개 — 다른 서비스 조합·인근 지역·운영 특징 연결
  function buildGoalKeywords(place) {
    const prof = buildPlaceProfile(place);
    const services = prof.comboServices;
    const primary = services[0] || "";
    const svc2 = services[1] || primary;
    const svc3 = services[2] || svc2;
    const regions = prof.regions;
    if (!primary || !regions.length) return [];
    const out = [];
    const defaults = buildDefaultKeywords(place).map((k) => normText(k));
    const add = (kw, note) => {
      const k = String(kw || "").replace(/\s+/g, " ").trim();
      if (!k) return;
      const nk = normText(k);
      if (defaults.includes(nk)) return; // 이미 기본 추적 키워드에 있으면 목표에서 제외
      if (out.some((x) => normText(x.kw) === nk)) return;
      out.push({ kw: k, note: note || "" });
    };
    add(`${regions[0]} ${svc2}`, "서비스·메뉴 확장 1순위");
    if (regions[1]) add(`${regions[1]} ${svc2}`, `${regions[1]} 전체 검색`);
    const extraRegion = regions.slice(4)[0];
    if (extraRegion) add(`${extraRegion} ${primary}`, "인접 지역");
    if (regions[1]) add(`${regions[1]} ${svc3}`, "롱테일 조합");
    if (regions[2]) add(`${regions[2]} ${svc2}`, "역세권 + 서비스 조합");
    if (prof.features[0] && regions[0]) add(`${regions[0]} ${prof.features[0]}`, `${prof.features[0]} 운영 연결`);
    for (let i = 3; i < services.length && out.length < 6; i++) add(`${regions[0]} ${services[i]}`, "서비스 확장");
    for (let j = 2; j < regions.length && out.length < 6; j++) add(`${regions[j]} ${primary}`, "지역 확장");
    return out.slice(0, 6);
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
    "|": " ", "/": "/", "~": "~",
  };
  const PRIVATE_NAME_GUARD = ["김종천"];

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
    return s.replace(/[ \t]+\n/g, "\n").replace(/[ \t]{2,}/g, " ").replace(/\n{3,}/g, "\n\n").trim();
  }

  function smartPlaceCharCount(text) {
    return Array.from(String(text == null ? "" : text)).length;
  }

  function escapeRegExp(s) {
    return String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  // 글자 수 제한에 맞춰 문단 → 문장 순서로 자연스럽게 자른다.
  function fitText(text, max) {
    const s = String(text == null ? "" : text).trim();
    if (max == null || smartPlaceCharCount(s) <= max) return s;
    const paras = s.split("\n");
    const kept = [];
    for (const para of paras) {
      const cand = kept.concat(para).join("\n");
      if (smartPlaceCharCount(cand) <= max) {
        kept.push(para);
        continue;
      }
      const sentences = para.match(/[^.!?]+[.!?]?/g) || [para];
      let cur = kept.join("\n");
      for (const sent of sentences) {
        const next = cur ? cur + "\n" + sent.trim() : sent.trim();
        if (smartPlaceCharCount(next) <= max) cur = next;
        else if (!cur) cur = Array.from(sent.trim()).slice(0, max).join("").trim();
        else break;
      }
      return cur.trim();
    }
    const joined = kept.join("\n").trim();
    if (!joined) return Array.from(s).slice(0, max).join("").trim();
    return joined;
  }

  // 문장 단위로 나눈다 (소수점 "1.5km" 같은 마침표는 자르지 않음).
  function splitSentences(text) {
    const out = [];
    String(text || "").split(/\n+/).forEach((line) => {
      let buf = "";
      const chars = Array.from(line);
      for (let i = 0; i < chars.length; i++) {
        const ch = chars[i];
        buf += ch;
        if (/[.!?]/.test(ch)) {
          const next = chars[i + 1];
          if (next == null || /\s/.test(next)) {
            const t = buf.trim();
            if (t) out.push(t);
            buf = "";
          }
        }
      }
      const rest = buf.trim();
      if (rest) out.push(rest);
    });
    return out;
  }

  // 플레이스 실측값(주소·오시는 길 원문·주차 안내)에서 문구에 넣을 값을 뽑는다.
  function buildPlaceCopyContext(place, profArg) {
    const p = place || {};
    const prof = profArg || buildPlaceProfile(p);
    const clean = (s) => String(s == null ? "" : s).replace(/\s+/g, " ").trim();
    const name = clean(p.name);

    let roadLine = clean(p.roadAddress);
    if (name) roadLine = roadLine.replace(new RegExp("\\s*" + escapeRegExp(name) + "\\s*$"), "").trim();
    roadLine = roadLine.replace(/([^,\s])\s+(?=\d+층(?:\s|$))/, "$1, ").trim();
    const addrTokens = String(p.address || "").split(/\s+/).filter(Boolean);
    const jibunNum = addrTokens.find((t) => /^\d+(?:-\d+)?$/.test(t)) || "";
    const jibunLine = jibunNum && prof.neighborhood ? `${prof.neighborhood} ${jibunNum}` : "";
    const hours = clean(p.hoursSummary);
    const roadText = String(p.roadText || "");
    const parkingText = String(p.parkingText || "");

    // 역·출구·도보 시간
    let stationExit = "";
    let stationMin = "";
    let stationKm = "";
    const st = roadText.match(/([가-힣0-9]+역)\s*(\d+번\s*출구)?에서?\s*도보\s*(?:약\s*)?([0-9.]+)\s*분(?:\s*\(\s*([0-9.]+\s*km)\s*\))?/);
    if (st) {
      stationExit = `${st[1]}${st[2] ? " " + st[2].replace(/\s+/g, " ") : ""}`.trim();
      stationMin = st[3];
      if (st[4]) stationKm = st[4].replace(/\s+/g, "");
    }
    // 우체국 등 랜드마크 도보 시간
    let landmarkPlace = "";
    let landmarkMin = "";
    const po = roadText.match(/([가-힣]{2,10}\s?(?:우체국|은행|마트|학교|병원|약국|공원))에서?\s*도보\s*(?:약\s*)?([0-9.]+)\s*분/);
    if (po) {
      landmarkPlace = po[1];
      landmarkMin = po[2];
    }

    const roadLines = roadText.split(/\n+/).map((l) => clean(l)).filter(Boolean);
    // 랜드마크 문장 (오시는 길 원문에서 첫 번째 위치 설명 문장)
    const landmarkRe = /(맞은편|옆|건너편|건물입니다|층입니다|층에 있습니다|내 위치|지하\s*\d)/;
    let landmark = "";
    for (const line of roadLines) {
      if (/주차/.test(line)) continue;
      if (roadLine && normText(line) === normText(roadLine)) continue;
      if (name && normText(line).includes(normText(name)) && normText(line).includes(normText(roadLine))) continue;
      if (landmarkRe.test(line)) {
        landmark = line.replace(/^[\-•·※\s]+/, "").trim();
        break;
      }
    }

    // 주차 관련 문장 — 줄바꿈과 " / " 구분을 모두 줄로 보고, 문장 중 '주차'가 있는 것만
    const parkingSentences = [];
    [parkingText, roadText].forEach((txt) => {
      const flat = String(txt || "").replace(/\s+\/\s+/g, "\n");
      splitSentences(flat).forEach((raw) => {
        const line = raw.replace(/^[\-•·*※@\s]+/, "").trim();
        if (!line || !/주차/.test(line)) return;
        if (parkingSentences.some((x) => normText(x) === normText(line))) return;
        parkingSentences.push(line);
      });
    });
    const noDedicatedParking = /전용\s*주차장(?:은|이)?\s*없|주차\s*불가|주차\s*안\s*됩|매장\s*앞\s*주차\s*절대\s*금지/.test(parkingText + "\n" + roadText);
    const pkSource = parkingText + "\n" + roadText;
    const pk = pkSource.match(/([가-힣0-9]+(?:공영)?주차장)\s*(?:\(([^)\n]{1,60})\))?/);
    let parkingName = pk ? pk[1] : "";
    let parkingAddr = pk && pk[2] ? pk[2].trim() : "";
    let parkingMin = "";
    if (parkingAddr) {
      const m2 = parkingAddr.match(/(.*?)[,\s]*도보\s*(?:약\s*)?([0-9.]+)\s*분/);
      if (m2) {
        parkingAddr = m2[1].trim();
        parkingMin = m2[2];
      }
    }
    if (parkingName && !parkingMin) {
      const after = pkSource.slice(pkSource.indexOf(parkingName) + parkingName.length, pkSource.indexOf(parkingName) + parkingName.length + 60);
      const m3 = after.match(/도보\s*(?:약\s*)?([0-9.]+)\s*분/);
      if (m3) parkingMin = m3[1];
    }
    const parkingAvailable = prof.hasBasicParking || (p.conveniences || []).some((c) => String(c).includes("주차")) || prof.parkingFree;
    const parkingArea = parkingName.replace(/공영주차장$/, "").trim();

    // 방향 안내 문장(버스·자가용 등) — 주소·키워드 오염 줄은 뺀다
    const directionLines = [];
    let stopFrom = -1;
    roadLines.forEach((line, idx) => {
      if (/대표\s*키워드/.test(line)) stopFrom = idx;
    });
    roadLines.forEach((line, idx) => {
      if (stopFrom >= 0 && idx >= stopFrom) return;
      if (line.length < 2) return;
      if (roadLine && (normText(line) === normText(roadLine) || normText(line).includes(normText(roadLine)))) return;
      if (landmark && normText(line) === normText(landmark)) return;
      if (/주차/.test(line)) return;
      if (/(찾고 계시다면|예약 및 문의|도보\s*(?:약\s*)?[0-9.]+\s*분)/.test(line)) return;
      if (prof.kwList.some((k) => normText(k) === normText(line))) return;
      if (directionLines.some((x) => normText(x) === normText(line))) return;
      directionLines.push(line.replace(/\s+/g, " "));
    });

    // 소개글에 넣을 서비스 예시(짧은 것 우선)
    const serviceExamples = prof.comboServices.slice(0, 4);
    const extraServices = prof.serviceTerms.filter((s) => !serviceExamples.some((x) => normText(x) === normText(s)) && s.length <= 8).slice(0, 4);

    return {
      prof,
      name,
      roadLine,
      jibunLine,
      hours,
      tel: clean(p.tel),
      roadText,
      parkingText,
      stationExit,
      stationMin,
      stationKm,
      landmarkPlace,
      landmarkMin,
      landmark,
      parkingName,
      parkingAddr,
      parkingMin,
      parkingArea,
      noDedicatedParking,
      parkingAvailable,
      parkingSentences,
      directionLines,
      serviceExamples,
      extraServices,
    };
  }

  // ① 대표 키워드 5개 — 현재 대표 키워드에서 지역 없는 일반명을 감지해 지역+서비스 조합으로 채운다.
  function buildKeywordReplacePlan(place) {
    const prof = buildPlaceProfile(place);
    const rawList = ((place && place.keywordList) || []).map((k) => String(k || "").trim()).filter(Boolean).slice(0, 5);
    const isEmpty = rawList.length === 0;
    const kwList = rawList;
    const hasReg = (k) => profileKeywordHasRegion(prof, k);
    const hasSvc = (k) => profileKeywordHasService(prof, k);
    const generic = kwList.filter((k) => !hasReg(k) || !hasSvc(k));
    const flat = kwList.some((k) => hasReg(k) && !/\s/.test(k));
    const joinKw = (r, s) => (flat ? `${r}${s}` : `${r} ${s}`);

    const services = prof.comboServices.slice(0, 4);
    const regions = prof.regions.slice(0, 5);
    const pool = [];
    regions.forEach((r) => {
      services.forEach((s) => {
        const k = joinKw(r, s);
        if (k && !pool.some((x) => normText(x) === normText(k))) pool.push(k);
      });
    });

    let basic = [];
    kwList.forEach((k) => {
      if (hasReg(k) && hasSvc(k) && !basic.some((x) => normText(x) === normText(k))) basic.push(k);
    });
    pool.forEach((k) => {
      if (basic.length >= 5) return;
      if (!basic.some((x) => normText(x) === normText(k))) basic.push(k);
    });
    basic = basic.slice(0, 5);
    if (!basic.length) basic = pool.slice(0, 5);
    return { kwList, generic, basic, hasGeneric: generic.length > 0, isEmpty, flat, prof, services, regions, pool };
  }

  // 상세설명 — 실측 데이터(주소·메뉴·리뷰 평가·편의·위치·영업시간)로 만든 소개글
  function buildDetailCopy(p, ctx) {
    const prof = ctx.prof;
    const lines = [];
    const dist = [prof.district, prof.neighborhood].filter(Boolean).join(" ");
    const catText = prof.categories.join(", ");
    const r0 = prof.regions[0] || prof.regions[1] || "";
    // 첫 문단: 지역+업종 결합 표현이 자연스럽게 들어가게
    const openBits = [];
    if (dist && catText) openBits.push(`${dist} ${catText} ${ctx.name}입니다.`);
    else if (dist && prof.primaryService) openBits.push(`${dist} ${prof.primaryService} ${ctx.name}입니다.`);
    else if (ctx.name) openBits.push(`${ctx.name}입니다.`);
    else if (catText) openBits.push(`${catText} 매장입니다.`);
    const svcList = prof.comboServices.filter((s) => normText(s) !== normText(prof.primaryService)).slice(0, 4);
    if (svcList.length) openBits.push(`주요 서비스는 ${svcList.join(", ")}입니다.`);
    else if (prof.extraServicesList && prof.extraServicesList.length) openBits.push(`주요 서비스는 ${prof.extraServicesList.join(", ")}입니다.`);
    if (prof.hasReservation) openBits.push("예약을 받고 운영합니다.");
    lines.push(openBits.join(" "));

    // 대표 메뉴
    const menus = prof.menus.slice(0, 8);
    if (menus.length) {
      const menuLines = menus
        .map((m) => {
          const nm = String((m && m.name) || "").replace(/\|/g, " ").replace(/\s+/g, " ").trim();
          const pr = String((m && m.price) || "").trim();
          return nm ? `- ${nm}${pr ? ` ${pr}` : ""}` : "";
        })
        .filter(Boolean);
      if (menuLines.length) lines.push(`[대표 메뉴]\n${menuLines.join("\n")}`);
    }

    // 고객 평가 · 리뷰
    const evalBits = [];
    if (prof.strongPoints.length) evalBits.push(`방문자 리뷰에서 ${prof.strongPoints.slice(0, 3).map((s) => `'${s}'`).join(", ")} 평가를 가장 많이 받았습니다.`);
    const vr = p.visitorReviews != null ? fmtInt(p.visitorReviews) : "";
    const sc = p.visitorScore != null ? Number(p.visitorScore).toFixed(2) : "";
    const br = p.blogReviews != null ? fmtInt(p.blogReviews) : "";
    if (vr || sc || br) {
      const parts = [];
      if (vr) parts.push(`방문자 리뷰 ${vr}개`);
      if (sc) parts.push(`평점 ${sc} / 5`);
      if (br) parts.push(`블로그 리뷰 ${br}개`);
      evalBits.push(`네이버 ${parts.join(", ")}.`);
    }
    if (evalBits.length) lines.push(`[고객 평가]\n${evalBits.join(" ")}`);

    // 운영·편의 정보
    const opBits = [];
    if (prof.features.length) opBits.push(`운영 서비스: ${prof.features.slice(0, 5).join(", ")}`);
    if (prof.conveniences.length) opBits.push(`편의 정보: ${prof.conveniences.slice(0, 6).join(", ")}`);
    if (prof.hasWeekend) opBits.push("주말 영업");
    if (prof.parkingFree) opBits.push("주차 가능(무료)");
    else if (ctx.parkingAvailable) opBits.push("주차 가능");
    if (opBits.length) lines.push(`[운영 안내]\n${opBits.join(". ")}.`);

    // 위치
    const locBits = [];
    const roadPart = [ctx.roadLine, ctx.jibunLine ? `(${ctx.jibunLine})` : ""].filter(Boolean).join(" ");
    if (roadPart) locBits.push(`위치: ${roadPart}`);
    if (ctx.landmark) locBits.push(ctx.landmark.replace(/[.]$/, "") + ".");
    if (ctx.stationExit && ctx.stationMin) locBits.push(`${ctx.stationExit}에서 도보 약 ${ctx.stationMin}분${ctx.stationKm ? `(${ctx.stationKm})` : ""}.`);
    if (ctx.landmarkPlace && ctx.landmarkMin) locBits.push(`${ctx.landmarkPlace}에서 도보 약 ${ctx.landmarkMin}분.`);
    if (ctx.parkingName) locBits.push(`${ctx.parkingName}${ctx.parkingAddr ? `(${ctx.parkingAddr})` : ""}${ctx.parkingMin ? ` 도보 약 ${ctx.parkingMin}분` : ""}.`);
    else if (ctx.noDedicatedParking) locBits.push("매장 전용 주차장은 없습니다.");
    if (locBits.length) lines.push(`[위치 및 주차]\n${locBits.join(" ")}`);

    // 영업 · 예약
    const bizBits = [];
    if (ctx.hours) bizBits.push(`영업시간 ${ctx.hours}`);
    if (p.bookingUrl) bizBits.push("예약: 네이버 예약");
    if (ctx.tel) bizBits.push(`문의: ${ctx.tel}`);
    if (bizBits.length) lines.push(`[영업, 예약]\n${bizBits.join(", ")}`);

    // 마무리 — 인근 지역 + 서비스
    const regs = prof.regions.slice(0, 4);
    const svcNames = prof.comboServices.slice(0, 3);
    if (regs.length && svcNames.length) {
      lines.push(`${regs.join(", ")} 인근에서 ${svcNames.join(", ")}을 찾고 계시다면 ${ctx.name || r0}에 편하게 방문해 주세요.`);
    }

    let text = lines.filter(Boolean).join("\n\n");
    text = sanitizeSmartPlaceText(text);
    return fitText(text, 2000);
  }

  // 더 자세히 소개하고 싶다면? 설명 (최대 600자) — 짧게 압축한 소개
  function buildDetailShortCopy(p, ctx) {
    const prof = ctx.prof;
    const lines = [];
    const dist = [prof.district, prof.neighborhood].filter(Boolean).join(" ");
    const catText = prof.categories.join(", ");
    const openBits = [];
    if (dist && catText) openBits.push(`${dist} ${catText} ${ctx.name}입니다.`);
    else if (ctx.name) openBits.push(`${ctx.name}입니다.`);
    const svcList = prof.comboServices.slice(0, 3).filter(Boolean);
    if (svcList.length) openBits.push(`${svcList.join(", ")}을 운영합니다.`);
    if (prof.strongPoints.length) openBits.push(`방문자 리뷰에서 '${prof.strongPoints[0]}' 평가를 가장 많이 받았습니다.`);
    if (ctx.hours) openBits.push(`영업시간은 ${ctx.hours}입니다.`);
    lines.push(openBits.join(" "));

    const menus = prof.menus.slice(0, 3);
    if (menus.length) {
      const menuText = menus
        .map((m) => `${String((m && m.name) || "").replace(/\|/g, " ").replace(/\s+/g, " ").trim()}${m && m.price ? ` ${m.price}` : ""}`)
        .filter((x) => x.trim());
      if (menuText.length) lines.push(`대표 메뉴: ${menuText.join(", ")}`);
    }
    const locBits = [];
    const roadPart = [ctx.roadLine, ctx.jibunLine ? `(${ctx.jibunLine})` : ""].filter(Boolean).join(" ");
    if (roadPart) locBits.push(roadPart);
    if (ctx.landmark) locBits.push(ctx.landmark.replace(/[.]$/, ""));
    if (ctx.stationExit && ctx.stationMin) locBits.push(`${ctx.stationExit} 도보 약 ${ctx.stationMin}분${ctx.stationKm ? `(${ctx.stationKm})` : ""}`);
    if (ctx.parkingName) locBits.push(`${ctx.parkingName}${ctx.parkingMin ? ` 도보 약 ${ctx.parkingMin}분` : ""}`);
    if (locBits.length) lines.push(`위치: ${locBits.join(", ")}.`);
    if (p.bookingUrl || ctx.tel) lines.push(`${p.bookingUrl ? "예약: 네이버 예약" : ""}${p.bookingUrl && ctx.tel ? ", " : ""}${ctx.tel ? `문의: ${ctx.tel}` : ""}`);
    let text = lines.filter(Boolean).join("\n");
    text = sanitizeSmartPlaceText(text);
    return fitText(text, 600);
  }

  // 홍보문구 (최소 7자 · 최대 50자)
  function buildPromoCopy(p, ctx) {
    const prof = ctx.prof;
    const r0 = prof.regions[0] || prof.regions[1] || "";
    const svc = prof.comboServices[0] || prof.categories[0] || "";
    const parts = [];
    if (r0 && svc) parts.push(`${r0} ${svc}`);
    else if (svc) parts.push(svc);
    const extraSvc = prof.comboServices.filter((s) => normText(s) !== normText(svc)).slice(0, 2);
    if (extraSvc.length) parts.push(extraSvc.join(", "));
    const tags = [];
    if (prof.hasReservation) tags.push("예약제");
    if (prof.parkingFree) tags.push("무료주차");
    else if (ctx.parkingName) tags.push(`${ctx.parkingName}${ctx.parkingMin ? ` 도보 ${ctx.parkingMin}분` : ""}`);
    if (prof.hasWeekend) tags.push("주말 영업");
    if (p.visitorScore != null) tags.push(`평점 ${Number(p.visitorScore).toFixed(2)}`);
    tags.forEach((t) => parts.push(t));

    let out = "";
    parts.forEach((part) => {
      const next = out ? `${out}, ${part}` : part;
      if (smartPlaceCharCount(next) <= 50) out = next;
      else if (!out) out = fitText(part, 50);
    });
    if (smartPlaceCharCount(out) < 7 && ctx.name) {
      const next = out ? `${out} ${ctx.name}` : ctx.name;
      out = smartPlaceCharCount(next) <= 50 ? next : fitText(next, 50);
    }
    out = sanitizeSmartPlaceText(out).replace(/, (?=[^ ]*$)/, ", ");
    return fitText(out, 50);
  }

  // 더 자세히 소개하고 싶다면? 제목 (최소 3자 · 최대 40자)
  function buildDetailTitleCopy(p, ctx) {
    const prof = ctx.prof;
    const r0 = prof.regions[0] || prof.regions[1] || "";
    const svc1 = prof.comboServices[0] || prof.categories[0] || "";
    const svc2 = prof.comboServices[1] || "";
    const name = ctx.name || "";
    const cands = [
      [r0, svc1, svc2, name].filter(Boolean).join(" "),
      [r0, svc1, name].filter(Boolean).join(" "),
      [r0, svc1, svc2].filter(Boolean).join(" "),
      [r0, svc1].filter(Boolean).join(" "),
      name,
    ].map((s) => s.replace(/\s+/g, " ").trim());
    let pick = cands.find((s) => s && smartPlaceCharCount(s) <= 40);
    if (!pick) pick = fitText(cands[cands.length - 1] || svc1 || name, 40);
    pick = sanitizeSmartPlaceText(pick);
    if (smartPlaceCharCount(pick) < 3 && name) pick = sanitizeSmartPlaceText(fitText(name, 40));
    return pick;
  }

  // 찾아오는 길 설명이 필요하신가요? (최대 400자)
  function buildRoadCopy(p, ctx) {
    const prof = ctx.prof;
    const bits = [];
    const addrPart = [ctx.roadLine, ctx.name].filter(Boolean).join(" ");
    if (addrPart) bits.push(addrPart);
    if (ctx.landmark) bits.push(ctx.landmark.replace(/[.]$/, "") + ".");
    if (ctx.stationExit && ctx.stationMin) bits.push(`${ctx.stationExit}에서 도보 약 ${ctx.stationMin}분${ctx.stationKm ? `(${ctx.stationKm})` : ""} 거리입니다.`);
    if (ctx.landmarkPlace && ctx.landmarkMin) bits.push(`${ctx.landmarkPlace}에서 도보 약 ${ctx.landmarkMin}분 거리입니다.`);
    (ctx.directionLines || []).slice(0, 5).forEach((ln) => bits.push(/[.!?]$/.test(ln) ? ln : ln + "."));
    const regs = prof.regions.slice(0, 4);
    const svcs = prof.comboServices.slice(1, 4).length ? prof.comboServices.slice(1, 4) : prof.comboServices.slice(0, 3);
    if (regs.length && svcs.length) bits.push(`${regs.join(", ")} 인근에서 ${svcs.join(", ")}을 찾고 계시다면 편하게 방문해 주세요.`);
    if (p.bookingUrl) bits.push("예약 및 문의는 네이버 예약으로 이용해 주세요.");
    else if (ctx.tel) bits.push(`예약 및 문의는 전화(${ctx.tel})로 해 주세요.`);
    let text = sanitizeSmartPlaceText(bits.join(" "));
    return fitText(text, 400);
  }

  // 주차 위치 등 상세 안내 (최대 400자)
  function buildParkingCopy(p, ctx) {
    const prof = ctx.prof;
    const head = [];
    if (prof.parkingFree) head.push("주차 가능(매장 이용 시 무료)");
    else if (ctx.parkingAvailable) head.push("주차 가능");
    if (ctx.noDedicatedParking) head.push("매장 전용 주차장 없음");
    if (ctx.parkingName) head.push(`가까운 주차장: ${ctx.parkingName}${ctx.parkingAddr ? `(${ctx.parkingAddr})` : ""}${ctx.parkingMin ? ` 도보 약 ${ctx.parkingMin}분` : ""}`);
    if (prof.nearbyParking && !ctx.parkingName) head.push("주변 주차장 이용 가능");
    const lines = [];
    if (head.length) lines.push(head.join(", ") + ".");
    (ctx.parkingSentences || []).forEach((s) => {
      const line = /[.!?]$/.test(s) ? s : s + ".";
      if (!lines.some((x) => normText(x) === normText(line))) lines.push(line);
    });
    if (!lines.length) lines.push("매장 전용 주차장은 없습니다. 가까운 공영주차장을 이용해 주시면 됩니다.");
    let text = sanitizeSmartPlaceText(lines.join("\n"));
    return fitText(text, 400);
  }

  // 완성 문구 7종 — 실제 스마트플레이스 입력 항목 이름·글자 수 제한과 1:1로 맞춘다.
  function buildSmartPlaceCopy(place) {
    const p = place || {};
    const prof = buildPlaceProfile(p);
    const ctx = buildPlaceCopyContext(p, prof);
    const kwPlan = buildKeywordReplacePlan(p);
    const items = [];

    const genericNote = kwPlan.hasGeneric
      ? `현재 대표 키워드의 일반명(${kwPlan.generic.map((k) => "'" + k + "'").join(", ")})을 지역+서비스 조합으로 바꾼 5개입니다. 스마트플레이스 → 정보 탭 → 대표 키워드에 한 줄씩 넣어 주세요.`
      : kwPlan.isEmpty
        ? "플레이스 대표 키워드가 비어 있어 지역+서비스 조합 5개를 제안합니다. 스마트플레이스 → 정보 탭 → 대표 키워드에 한 줄씩 넣어 주세요."
        : "현재 대표 키워드가 모두 지역+서비스 조합이에요. 그대로 유지하면 됩니다.";
    items.push({
      id: "keywords",
      title: "대표 키워드",
      kind: "keywords",
      text: kwPlan.basic.join("\n"),
      countLimit: 5,
      min: null,
      max: null,
      note: genericNote,
      patch: { keywordList: kwPlan.basic },
    });

    const detail = buildDetailCopy(p, ctx);
    const promo = buildPromoCopy(p, ctx);
    const detailTitle = buildDetailTitleCopy(p, ctx);
    const detailDesc = buildDetailShortCopy(p, ctx);
    const road = buildRoadCopy(p, ctx);
    const parking = buildParkingCopy(p, ctx);

    items.push({
      id: "promo",
      title: "홍보문구",
      kind: "text",
      text: promo,
      min: 7,
      max: 50,
      note: "스마트플레이스 → 정보 탭 → 홍보문구에 붙여넣으세요. 최소 7자 ~ 최대 50자입니다.",
      patch: null,
    });
    items.push({
      id: "detail",
      title: "상세설명",
      kind: "text",
      text: detail,
      min: 20,
      max: 2000,
      note: "업체 정보 소개글 칸에 붙여넣으세요. 최소 20자 ~ 최대 2000자입니다.",
      patch: { description: detail },
    });
    items.push({
      id: "detailTitle",
      title: "더 자세히 소개하고 싶다면? 제목",
      kind: "text",
      text: detailTitle,
      min: 3,
      max: 40,
      note: "스마트플레이스 ‘더 자세히 소개하고 싶다면?’ 제목 칸에 붙여넣으세요. 최소 3자 ~ 최대 40자입니다.",
      patch: null,
    });
    items.push({
      id: "detailDesc",
      title: "더 자세히 소개하고 싶다면? 설명",
      kind: "text",
      text: detailDesc,
      min: 4,
      max: 600,
      note: "스마트플레이스 ‘더 자세히 소개하고 싶다면?’ 설명 칸에 붙여넣으세요. 최소 4자 ~ 최대 600자입니다.",
      patch: null,
    });
    items.push({
      id: "road",
      title: "찾아오는 길 설명이 필요하신가요?",
      kind: "text",
      text: road,
      min: null,
      max: 400,
      note: "스마트플레이스 → 정보 탭 → 찾아오는 길 설명에 붙여넣으세요. 최대 400자입니다.",
      patch: { roadText: road },
    });
    items.push({
      id: "parking",
      title: "주차 위치 등 상세 안내",
      kind: "text",
      text: parking,
      min: null,
      max: 400,
      note: "주차 가능/불가 여부와 주변 공영주차장·오시는 길을 반영했습니다. 최대 400자입니다.",
      patch: { parkingText: parking },
    });

    return { ctx, prof, kwPlan, items };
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

  function containsPrivateInfo(text, place) {
    const pid = String((place && place.id) || state.placeId || "");
    const s = String(text || "");
    if (pid && s.indexOf(pid) >= 0) return true;
    if (/\d{9,}/.test(s)) return true;
    if (/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.test(s)) return true;
    if (PRIVATE_NAME_GUARD.some((nm) => s.includes(nm))) return true;
    return false;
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
      const overMax = it.max != null && len > it.max;
      const belowMin = it.min != null && len < it.min;
      const overCount = it.countLimit != null && kwCount != null && kwCount > it.countLimit;
      const hasId = containsPrivateInfo(text, p);
      let sim = null, after = null, delta = null;
      if (it.patch) {
        sim = simulateDiagnosisWith(it.patch);
        if (sim) {
          after = sim.total;
          delta = after - base;
        }
      }
      let note = it.note || "";
      const combining = diagnosisItemOk(sim, "cat2", "지역+서비스 결합 표현");
      if ((it.id === "detail" || it.id === "detailDesc") && combining === false) {
        note += ` 이 문구에는 '지역+서비스 결합 표현'(예: ${(copy.prof.regions[0] || "")}${copy.prof.primaryService || ""})이 없어 그 항목은 그대로 남아요. 첫 문장에 한 번 넣으면 보완됩니다.`;
      }
      return Object.assign({}, it, { text, bad, len, count: kwCount, over: overMax || belowMin || overCount, overMax, belowMin, overCount, hasId, sim, after, delta, note });
    });

    let disallowedTotal = 0, limitBadTotal = 0, idTotal = 0;
    rows.forEach((r) => {
      disallowedTotal += r.bad.length;
      if (r.over) limitBadTotal++;
      if (r.hasId) idTotal++;
    });
    const okAll = disallowedTotal === 0 && limitBadTotal === 0 && idTotal === 0;
    if (badge) {
      badge.textContent = okAll ? "허용문자 OK · 비허용 0건" : `비허용 ${disallowedTotal}건 · 제한 위반 ${limitBadTotal}건`;
      badge.className = `badge ${okAll ? "b-ok" : "b-bad"}`;
    }

    // 모두 적용(대표 키워드 + 상세설명 + 찾아오는 길 + 주차 안내) 시 실제 점수 재계산
    const combined = {};
    ["keywords", "detail", "road", "parking"].forEach((id) => {
      const r = rows.find((x) => x.id === id);
      if (r && r.patch) Object.assign(combined, r.patch);
    });
    const allSim = simulateDiagnosisWith(combined);
    const allAfter = allSim ? allSim.total : null;
    const allDelta = allAfter != null ? allAfter - base : null;
    if (summary) {
      const dTxt = allDelta == null ? "" : allDelta > 0 ? ` (+${allDelta}점)` : allDelta < 0 ? ` (${allDelta}점)` : " (변화 없음)";
      summary.innerHTML = `<div>현재 <b>${base}점</b> → 완성 문구 모두 적용 시 <b>${allAfter != null ? allAfter + "점" : "–"}</b>${dTxt} <span class="sf">· 자체 추정 · 대표 키워드 기본형 기준</span></div><div class="sf">실측 기준: 대표 키워드 ${copy.kwPlan.kwList.length}개 · 메뉴 ${(p.menus || []).length}개 · ${copy.ctx.hours ? `영업시간 ${esc(copy.ctx.hours)} · ` : ""}주소 ${esc(copy.ctx.roadLine || "–")}</div>`;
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
        } else if (r.max != null) {
          const rangeTxt = r.min != null ? `최소 ${r.min}자 ~ 최대 ${r.max}자` : `최대 ${r.max}자`;
          const stateTxt = r.overMax ? "최대 초과" : r.belowMin ? `최소 ${r.min}자 미달` : "✓";
          lenBadge = `<span class="badge ${r.over ? "b-bad" : "b-ok"}">${r.len}/${r.max}자 · ${rangeTxt} ${stateTxt}</span>`;
        } else {
          lenBadge = `<span class="badge b-idle">${r.len}자</span>`;
        }
        const allowedBadge = r.bad.length
          ? `<span class="badge b-bad">비허용 ${r.bad.reduce((a, x) => a + x.count, 0)}건 (${r.bad.map((x) => esc(x.ch) + " " + x.code).join(", ")})</span>`
          : `<span class="badge b-ok">허용문자 OK</span>`;
        const idBadge = r.hasId ? `<span class="badge b-bad">플레이스 ID·개인정보 포함</span>` : "";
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
      audit.textContent = `자동 검증 — 복사 문구 ${rows.length}종: 비허용 문자 ${disallowedTotal}건 · 글자수 최소~최대 제한 위반 ${limitBadTotal}건 · 플레이스 ID·개인정보 노출 ${idTotal}건 · ${rows.map((r) => `${r.id} ${r.len}자`).join(" · ")}`;
    }
  }

  // ---------------------------------------------------------------------------
  // SEO 진단 100점 — 조회된 매장의 지역·업종·서비스 단어로 업종 맞춤 채점
  // ---------------------------------------------------------------------------
  function computeDiagnosis(place, feeds) {
    if (!place) return null;
    const prof = buildPlaceProfile(place);
    const desc = place.description || "";
    const road = place.roadText || "";
    const park = place.parkingText || "";
    const nDesc = normText(desc);
    const nRoad = normText(road);
    const nAllRoad = normText(road + " " + park);
    const regions = prof.regions;
    const svcTerms = prof.serviceTerms;
    const cats = [];

    const regionHitsIn = (ntext) => regions.filter((r) => ntext.includes(normText(r)));
    const kwHasRegion = (kw) => profileKeywordHasRegion(prof, kw);
    const kwHasService = (kw) => profileKeywordHasService(prof, kw);
    const suggestReplacement = (existingList) => {
      const taken = existingList.map((k) => normText(k));
      const prof2 = prof;
      const svc = prof2.comboServices[0] || prof2.categories[0] || "";
      if (!svc) return [];
      const out = [];
      prof2.regions.forEach((r) => {
        if (out.length >= 2) return;
        const k = `${r} ${svc}`;
        if (!taken.includes(normText(k)) && !out.some((x) => normText(x) === normText(k))) out.push(k);
      });
      return out.slice(0, 2);
    };

    // ---------- cat1: 대표 키워드 5개 적합도 (25) ----------
    const kwList = (place.keywordList || []).slice(0, 5);
    let c1 = 0;
    const c1Items = [];
    const exampleR = regions[0] || "";
    const exampleS = prof.comboServices[0] || prof.categories[0] || "서비스";
    for (let i = 0; i < 5; i++) {
      const kw = kwList[i];
      if (!kw) {
        c1Items.push({
          label: `대표 키워드 슬롯 ${i + 1}`,
          ok: false,
          note: "비어 있음 · 플레이스 정보 탭에서 추가 필요",
          fix: "플레이스 정보 탭의 대표 키워드를 5개 모두 채워 주세요. '지역+서비스' 조합이 가장 좋아요.",
          effort: "5분",
          quick: true,
          where: "스마트플레이스 → 정보 탭 → 대표 키워드",
        });
        continue;
      }
      const hasReg = kwHasRegion(kw);
      const hasSvc = kwHasService(kw);
      let pts = 1;
      let type = "기타";
      let ok = false;
      if (hasReg && hasSvc) {
        pts = 5;
        type = "지역+서비스 조합";
        ok = true;
      } else if (hasSvc) {
        pts = 2;
        type = "일반명(지역 없음)";
      } else if (hasReg) {
        pts = 3;
        type = "지역만(서비스 없음)";
      }
      c1 += pts;
      const nk = normText(kw);
      const where = [];
      if (nDesc.includes(nk)) where.push("소개글");
      else if (hasReg && hasSvc && regionHitsIn(nDesc).length && svcTerms.some((s) => nDesc.includes(normText(s)))) where.push("소개글(지역·서비스어)");
      if (nAllRoad.includes(nk)) where.push("오시는 길");
      else if (hasReg && regionHitsIn(nAllRoad).length) where.push("오시는 길(지역어)");
      if (normText(place.name).includes(nk)) where.push("상호");

      let fix = null;
      let effort = null;
      if (!ok) {
        const rec = suggestReplacement(kwList);
        const recText = rec.length ? rec.map((r) => `'${r}'`).join(" 또는 ") : `'${exampleR} ${exampleS}'`;
        if (hasSvc && !hasReg) {
          fix = `'${kw}' 키워드는 지역이 없는 일반명이라 검색 범위가 넓어 경쟁이 불리해요. → ${recText} 같은 지역+서비스 조합으로 교체 추천`;
        } else {
          fix = `'${kw}' 키워드에는 업종·서비스 단어가 없어요. → ${recText}처럼 서비스명을 붙인 조합으로 교체 추천`;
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
      fix: a < 3 ? "소개글을 150자 이상으로, 주요 서비스·특징·찾아오시는 길 순서로 정리해 주세요." : null,
      effort: a < 3 ? "10분" : null,
      quick: a < 3,
      where: a < 3 ? "스마트플레이스 → 정보 탭 → 소개글" : null,
    });

    const regionHits = regionHitsIn(nDesc);
    const b = regionHits.length >= 3 ? 4 : regionHits.length === 2 ? 3 : regionHits.length === 1 ? 1 : 0;
    c2 += b;
    c2Items.push({
      label: "소개글 지역 키워드",
      ok: b >= 3,
      note: regionHits.length ? `${regionHits.join(" · ")} (${regionHits.length}개 · 3개 이상이면 만점)` : "없음",
      fix: b < 3 ? `소개글에 ${regions.slice(0, 5).join(", ") || "지역명"} 중 3개 이상을 자연스럽게 넣어 주세요.` : null,
      effort: b < 3 ? "10분" : null,
      quick: b < 3,
      where: b < 3 ? "스마트플레이스 → 정보 탭 → 소개글" : null,
    });

    // 서비스 키워드 — 긴 단어부터 겹치지 않게 세어 서로 다른 서비스 종류 수를 본다
    const sortedSvc = svcTerms.slice().sort((x, y) => normText(y).length - normText(x).length);
    let restForSvc = nDesc;
    const serviceHits = [];
    sortedSvc.forEach((s) => {
      const ns = normText(s);
      if (ns.length < 2) return;
      if (restForSvc.includes(ns)) {
        serviceHits.push(s);
        restForSvc = restForSvc.split(ns).join(" ");
      }
    });
    const c = Math.min(3, serviceHits.length);
    c2 += c;
    const svcExamples = (prof.comboServices.length ? prof.comboServices : prof.categories).slice(0, 4).join(", ");
    c2Items.push({
      label: "소개글 서비스 키워드",
      ok: c >= 3,
      note: serviceHits.length ? `${serviceHits.slice(0, 5).join(" · ")} (${serviceHits.length}개 · 3개 이상이면 만점)` : "없음",
      fix: c < 3 ? `실제로 하는 서비스·메뉴(${svcExamples || "대표 서비스"})를 소개글에 적어 주세요.` : null,
      effort: c < 3 ? "10분" : null,
      quick: c < 3,
      where: c < 3 ? "스마트플레이스 → 정보 탭 → 소개글" : null,
    });

    // 지역+서비스 결합 표현(붙여 쓴 형태)
    const combinedHits = [];
    regions.slice(0, 5).forEach((r) => {
      const nr = normText(r);
      svcTerms.slice(0, 24).forEach((s) => {
        const ns = normText(s);
        if (ns.length < 2 || ns.length > 8) return;
        const comb = nr + ns;
        if (nDesc.includes(comb) && !combinedHits.some((x) => x.comb === comb)) combinedHits.push({ comb, region: r, svc: s });
      });
    });
    const comb = combinedHits.length ? 2 : 0;
    c2 += comb;
    c2Items.push({
      label: "지역+서비스 결합 표현",
      ok: comb > 0,
      note: combinedHits.length ? `소개글에 '${combinedHits[0].comb}' 형태 포함` : `'${exampleR}${exampleS}'처럼 붙여 쓴 표현 없음`,
      fix: comb === 0 ? `소개글 첫 문단에 '${exampleR}${exampleS}'처럼 지역+서비스를 붙여 쓴 표현을 한 번 넣어 주세요.` : null,
      effort: comb === 0 ? "5분" : null,
      quick: comb === 0,
      where: comb === 0 ? "스마트플레이스 → 정보 탭 → 소개글" : null,
    });

    let restDesc = nDesc;
    let serviceOcc = 0;
    sortedSvc.forEach((s) => {
      const ns = normText(s);
      if (ns.length < 2) return;
      const k = countOcc(restDesc, ns);
      if (k) {
        serviceOcc += k;
        restDesc = restDesc.split(ns).join(" ");
      }
    });
    const regionOcc = regions.reduce((sum, r) => sum + countOcc(nDesc, normText(r)), 0);
    const dens = dl > 0 ? ((regionOcc + serviceOcc) / dl) * 100 : 0;
    const densPts = dl === 0 ? 0 : dens >= 1 && dens <= 5 ? 2 : dens < 0.5 ? 0 : 1;
    c2 += densPts;
    c2Items.push({
      label: "소개글 키워드 밀도",
      ok: densPts >= 2,
      note: `${dens.toFixed(1)}회/100자 (지역 ${regionOcc}회 · 서비스 ${serviceOcc}회) · 권장 1~5회`,
      fix: densPts < 2 ? (dens > 5 ? "같은 키워드가 너무 자주 반복돼 광고성 문구로 보일 수 있어요. 문장을 자연스럽게 다듬어 주세요." : "지역·서비스 키워드가 부족해요. 첫 문단과 마지막 문단에 한 번씩 자연스럽게 넣어 주세요.") : null,
      effort: densPts < 2 ? "10분" : null,
      quick: densPts < 2,
      where: densPts < 2 ? "스마트플레이스 → 정보 탭 → 소개글" : null,
    });

    const roadRegion = prof.regionStems.some((r) => r && nAllRoad.includes(normText(r)));
    const roadLandmark = ["도보", "역", "출구", "맞은편", "옆", "건너편", "앞", "층", "건물"].some((x) => nAllRoad.includes(x));
    const d = roadRegion && roadLandmark ? 3 : roadRegion || roadLandmark ? 1 : 0;
    c2 += d;
    c2Items.push({
      label: "오시는 길 지역·랜드마크",
      ok: d >= 3,
      note: road || park ? `${roadRegion ? "지역 ✓" : "지역 ✗"} · ${roadLandmark ? "도보/랜드마크 ✓" : "도보/랜드마크 ✗"}` : "오시는 길 정보 없음",
      fix: d < 3 ? "오시는 길에 '지역명 + 랜드마크 도보 N분'처럼 지역명과 랜드마크를 함께 적어 주세요." : null,
      effort: d < 3 ? "5분" : null,
      quick: d < 3,
      where: d < 3 ? "스마트플레이스 → 정보 탭 → 찾아오는 길 설명" : null,
    });
    const e = nAllRoad.includes("주차") ? 2 : 0;
    c2 += e;
    c2Items.push({
      label: "오시는 길 주차 안내",
      ok: e > 0,
      note: e ? "주차 안내 있음" : "주차 안내 없음",
      fix: e < 2 ? "주차 가능 여부와 주변 공영주차장 이름·도보 거리를 한 줄 넣어 주세요." : null,
      effort: e < 2 ? "5분" : null,
      quick: e < 2,
      where: e < 2 ? "스마트플레이스 → 정보 탭 → 주차 위치 등 상세 안내" : null,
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

    // ---------- cat4: 메뉴 · 가격표 · 사진 (20) ----------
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
      fix: m1 < 4 ? `대표 메뉴가 ${mn}개예요. 실제로 판매·제공하는 대표 메뉴·서비스를 5개 이상 등록해 주세요.` : null,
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
      fix: m3 < 3 && mn > 0 ? "대표 메뉴 3개의 사진을 메뉴 사진으로 등록해 주세요(플레이스가 메뉴 사진 누락으로 표시하고 있어요)." : null,
      effort: m3 < 3 && mn > 0 ? "10분" : null,
      quick: m3 < 3 && mn > 0,
      where: m3 < 3 && mn > 0 ? "스마트플레이스 → 메뉴 → 메뉴별 사진 등록" : null,
    });
    const isStyleMetric = Number(place.stylesTotal || 0) > 0;
    const imgCnt = Number(place.stylesTotal || 0) > 0 ? Number(place.stylesTotal || 0) : Number(place.photoTotal || 0);
    const imgLabel = isStyleMetric ? "시술 스타일 사진 수" : "사진 수";
    const m4 = isStyleMetric
      ? imgCnt >= 50 ? 4 : imgCnt >= 20 ? 3 : imgCnt >= 10 ? 2 : imgCnt > 0 ? 1 : 0
      : imgCnt >= 150 ? 4 : imgCnt >= 70 ? 3 : imgCnt >= 30 ? 2 : imgCnt > 0 ? 1 : 0;
    c4 += m4;
    c4Items.push({
      label: imgLabel,
      ok: m4 >= 3,
      note: `${fmtInt(imgCnt)}장 (${m4}점) · ${isStyleMetric ? "50장" : "70장"} 이상이면 만점`,
      fix: m4 < 3 ? "대표 사진과 서비스 사진을 꾸준히 올려 주세요. 주 2회 이상이 목표예요." : null,
      effort: m4 < 3 ? "주 1회" : null,
      quick: false,
      where: m4 < 3 ? "스마트플레이스 → 사진" : null,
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
      fix: m5 < 2 ? "최근 30일 안에 새 사진을 올려 플레이스가 살아 있음을 보여 주세요." : null,
      effort: m5 < 2 ? "10분" : null,
      quick: m5 < 2 && photoDays != null,
      where: m5 < 2 ? "스마트플레이스 → 사진" : null,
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
      fix: m6 < 3 ? "매장 내부·메뉴 사진을 업체 사진으로 올리고, 방문자 사진 리뷰를 유도해 주세요." : null,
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
      fix: r1 < 4 ? `방문자 리뷰를 150개 이상으로 늘려 보세요(+${fmtInt(Math.max(0, 150 - vr))}개). 이용 후 사진 리뷰 작성을 자연스럽게 안내해 주세요.` : null,
      effort: r1 < 4 ? "꾸준히" : null,
      quick: false,
      where: r1 < 4 ? "이용 후 리뷰 안내" : null,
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
      fix: r3 < 3 ? "블로그 후기를 쓰는 고객에게 사진과 함께 플레이스 ‘블로그 리뷰’ 연결을 안내해 보세요." : null,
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
      fix: r4 < 2 ? "사진 리뷰를 유도해 플레이스 첫 화면에 사진이 보이게 해 주세요." : null,
      effort: r4 < 2 ? "꾸준히" : null,
      quick: false,
      where: null,
    });
    cats.push({ key: "cat5", title: CAT_META.cat5.title, score: c5, max: CAT_META.cat5.max, items: c5Items });

    const total = cats.reduce((acc, c) => acc + c.score, 0);
    const grade = total >= 85 ? "매우 좋음" : total >= 70 ? "좋음" : total >= 55 ? "보통" : total >= 40 ? "보완 필요" : "기초 보강";
    const gradeCls = total >= 85 ? "b-ok" : total >= 70 ? "b-key" : total >= 55 ? "b-mid" : total >= 40 ? "b-warn" : "b-bad";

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
    fixes.sort((a, b2) => b2.gap - a.gap);

    const effortRank = (ef) => (ef === "5분" ? 0 : ef === "10분" ? 1 : 2);
    const quickFixes = fixes.filter((x) => x.quick).sort((a, b2) => effortRank(a.effort) - effortRank(b2.effort) || b2.gap - a.gap);
    const steadyFixes = fixes.filter((x) => !x.quick);

    return { total, grade, gradeCls, cats, fixes, quickFixes, steadyFixes, profile: prof };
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
    const saved = storageGetScoped(storageKey, {}) || {};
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
        const st = storageGetScoped(key, {}) || {};
        st[id] = inp.checked;
        storageSetScoped(key, st);
        renderChkList(containerId, defs, storageKey);
        if (storageKey === LS.seoChecklist) renderSeoChecklistProgress();
      });
    });
  }

  function renderSeoChecklistProgress() {
    const el = $("seoChecklistProgress");
    if (!el) return;
    const saved = storageGetScoped(LS.seoChecklist, {}) || {};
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
    const a = storageGetScoped(LS.reviewHistory, []);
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
      storageSetScoped(LS.reviewHistory, arr.slice(-60));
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
    storageSetScoped(LS.reviewHistory, arr.slice(-60));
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
    const prof = buildPlaceProfile(pl);
    const score = pl.visitorScore != null ? Number(pl.visitorScore).toFixed(2) : "–";
    const vr = fmtInt(pl.visitorReviews != null ? pl.visitorReviews : 0);
    const img = fmtInt(photoMetric(pl));
    const hours = pl.hoursSummary || "";
    const addr = pl.roadAddress || "";
    const lines = [];
    if (prof.categories.length) lines.push(`업종: ${prof.categories.join(", ")}`);
    if (prof.hasReservation) lines.push("예약 가능");
    if (prof.hasWeekend) lines.push("주말 영업");
    lines.push(`네이버 방문자 리뷰 ${vr}개 · 평점 ${score} / 5`);
    lines.push(`${prof.stylesTotal > 0 ? "시술 스타일" : "등록"} 사진 ${img}장`);
    if (hours) lines.push(`영업시간 ${hours}`);
    if (addr) lines.push(`위치 ${addr}`);
    return { score, vr, img, hours, addr, lines, prof };
  }

  function buildHelperContent() {
    const p = state.place || {};
    const feeds = state.feeds || {};
    const prof = buildPlaceProfile(p);
    const ctx = buildPlaceCopyContext(p, prof);
    const kwPlan = buildKeywordReplacePlan(p);
    const name = p.name || "";
    const addr = p.roadAddress || "";
    const hours = p.hoursSummary || "";
    const tel = p.tel || "";
    const strengths = buildStrengthSummary(p);
    const score = strengths.score;
    const vr = strengths.vr;
    const img = strengths.img;
    const kwList = kwPlan.kwList.length ? kwPlan.kwList : kwPlan.basic;
    const tagOf = (k) => "#" + String(k || "").replace(/[\s#]+/g, "");
    const tags = Array.from(new Set((kwList.length ? kwList : state.keywords || []).concat(prof.comboServices).map(tagOf))).filter((t) => t.length > 1).slice(0, 6).join(" ");
    const tags3 = Array.from(new Set(kwList.slice(0, 2).concat(prof.comboServices, [name]).map(tagOf))).filter((t) => t.length > 1).slice(0, 5).join(" ");
    const r0 = prof.regions[0] || "";
    const svc = prof.comboServices[0] || prof.categories[0] || "서비스";
    const days = feeds.latestFeedDaysAgo;
    const feedGap = days == null || days > 7;
    const diag = state.diagnosis || null;
    const menuTop = prof.menus
      .slice(0, 3)
      .map((m) => `${String((m && m.name) || "").replace(/\|/g, " ").replace(/\s+/g, " ").trim()}${m && m.price ? ` ${m.price}` : ""}`)
      .filter((x) => x.trim());
    const priceLine = prof.priceMin != null ? `${fmtInt(prof.priceMin)}원${prof.priceMax && prof.priceMax !== prof.priceMin ? `~${fmtInt(prof.priceMax)}원` : "부터"}` : "";
    const resvLine = prof.hasReservation ? "예약은 네이버 예약으로!" : "문의·예약은 전화로 부탁드립니다";

    const feedIdeas = [];
    feedIdeas.push({
      id: "f1",
      title: `대표 ${prof.categories[0] || "서비스"} 소개 소식`,
      text: `📣 ${name} ${prof.categories[0] || "대표 서비스"} 안내\n\n${r0 ? `${r0} ` : ""}${name}에서 ${prof.comboServices.slice(0, 3).join(", ") || svc}를 안내해 드려요.${menuTop.length ? `\n\n${menuTop.map((m) => `- ${m}`).join("\n")}` : ""}${priceLine ? `\n\n가격 ${priceLine}` : ""}\n\n📍 ${addr}\n⏰ ${hours}\n💬 ${resvLine}\n\n${tags3}`,
      reason: "대표 서비스와 가격을 실제 플레이스 정보 그대로 담은 기본 소식 글감입니다. 사진 1장과 함께 올리면 좋아요.",
    });
    feedIdeas.push({
      id: "f2",
      title: "새 메뉴·새 서비스 소식",
      text: `✨ 새로운 ${svc} 소식\n\n${name}에 새 ${prof.comboServices[1] || svc}가 준비되었어요.\n이번 주 사진으로 먼저 만나보세요.\n\n📍 ${addr}\n⏰ ${hours}\n💌 문의: ${tel || "플레이스 톡톡"}\n\n${tags3}`,
      reason: `새 메뉴·서비스 소식은 사진 1장과 함께 올리면 저장·공유가 잘 됩니다. 평점 ${score}·사진 ${img}장 같은 실제 강점을 한 번씩 언급하면 신뢰에 도움이 돼요.`,
    });
    feedIdeas.push({
      id: "f3",
      title: "이번 주 사진·후기 소식",
      text: `📸 이번 주 ${name}\n\n이번 주 ${name}에서 만난 순간을 사진으로 소개해요.\n${prof.strongPoints.length ? `방문자 리뷰에서 '${prof.strongPoints[0]}' 평가를 가장 많이 받았습니다.` : ""}\n\n👉 마음에 드는 사진은 저장해 두고 ${prof.hasReservation ? "예약할 때 보여 주세요!" : "문의할 때 보여 주세요!"}\n📍 ${addr}\n⏰ ${hours}\n\n${tags}`,
      reason: `사진을 소식에 꾸준히 올리면 검색에 도움이 됩니다. 지금 사진 ${img}장 보유.`,
    });
    if (feedGap) {
      feedIdeas.push({
        id: "f4",
        title: "예약·운영 안내 (주간)",
        text: `🗓️ 이번 주 운영 안내\n\n${hours ? `${hours} 운영 중이에요.\n` : ""}${prof.hasReservation ? "예약 후 방문해 주시면 시간에 맞춰 준비해 드려요." : "편하게 방문해 주세요."}\n\n📍 ${addr}\n💬 ${tel ? `전화 ${tel}` : "플레이스 톡톡"}${prof.hasReservation ? " · 네이버 예약" : ""}\n\n${tags}`,
        reason: `최근 소식이 ${days == null ? "오래" : days + "일"} 지났어요. 운영 안내 소식으로 최신성을 채워 보세요.`,
      });
    }
    if (Number(p.couponCount || 0) === 0) {
      feedIdeas.push({
        id: "f5",
        title: "첫 방문·리뷰 이벤트 쿠폰 안내",
        text: `🎁 첫 방문 고객님께\n\n${name}을 처음 찾아 주신 분께 첫 방문 혜택을 준비했어요.\n방문 후 리뷰를 남겨 주시면 더 정성껏 모시겠습니다.\n\n📍 ${addr}\n⏰ ${hours}\n\n${tags3}`,
        reason: "등록된 쿠폰이 없어요. 쿠폰을 만들고 소식으로도 알려 보세요.",
      });
    } else {
      feedIdeas.push({
        id: "f5",
        title: "운영 중인 쿠폰 다시 알리기",
        text: `🎁 진행 중인 쿠폰 안내\n\n지금 ${name}에서 진행 중인 혜택을 다시 알려 드려요.\n방문자 리뷰 ${vr}개·평점 ${score}에 감사드리는 마음으로 준비했어요.\n쿠폰은 플레이스 첫 화면에서도 확인할 수 있어요.\n\n📍 ${addr}\n⏰ ${hours}\n💬 ${resvLine}\n\n${tags3}`,
        reason: `쿠폰 ${p.couponCount}개가 운영 중이에요. 쿠폰이 있다는 사실을 소식으로도 알려 보세요.`,
      });
    }
    feedIdeas.push({
      id: "f6",
      title: "오시는 길 · 주차 안내",
      text: `📍 오시는 길\n\n${addr}\n${ctx.landmark ? `${ctx.landmark}\n` : ""}${ctx.stationExit && ctx.stationMin ? `${ctx.stationExit} 도보 약 ${ctx.stationMin}분${ctx.stationKm ? `(${ctx.stationKm})` : ""}\n` : ""}${ctx.parkingName ? `주차: ${ctx.parkingName}${ctx.parkingMin ? ` 도보 약 ${ctx.parkingMin}분` : ""}\n` : ctx.noDedicatedParking ? "주차: 매장 전용 주차장 없음\n" : ""}\n⏰ ${hours}\n💬 ${tel ? `전화 ${tel}` : "플레이스 톡톡"}\n\n${tags3}`,
      reason: "오시는 길과 주차 안내는 실제 방문을 결정하는 고객이 가장 많이 보는 정보입니다.",
    });
    feedIdeas.push({
      id: "f7",
      title: "리뷰·평점 감사 소식 (실제 강점 강조)",
      text: `💚 방문자 리뷰 ${vr}개 · 평점 ${score} 감사합니다\n\n${name}을 찾아 주신 덕분에 네이버 평점 ${score}점을 유지하고 있어요.\n${prof.strongPoints.length ? `'${prof.strongPoints.slice(0, 2).join("', '")}' 같은 평가를 가장 많이 받았습니다.` : ""}\n\n📸 지금까지 쌓인 사진 ${img}장도 플레이스에서 만나보세요.\n📍 ${addr}\n⏰ ${hours}\n💬 ${resvLine}\n\n${tags3}`,
      reason: "실제 수치(리뷰 " + vr + "개·평점 " + score + "·사진 " + img + "장)를 근거로 보여 주는 감사 소식은 신뢰와 재방문을 함께 챙깁니다.",
    });
    if (prof.features.length) {
      feedIdeas.push({
        id: "f8",
        title: `${prof.features[0]} 안내 소식`,
        text: `✨ ${prof.features[0]} 안내\n\n${name}에서 운영 중인 서비스·시설: ${prof.features.slice(0, 3).join(", ")}.\n자세한 내용은 플레이스 정보 탭에서 확인해 주세요.\n\n📍 ${addr}\n⏰ ${hours}\n\n${tags3}`,
        reason: `플레이스에 등록된 운영 특징(${prof.features.slice(0, 2).join(", ")})을 소식으로 연결해 볼 수 있어요.`,
      });
    }

    const kwIdeas = [];
    const ordered = kwPlan.basic.join(" · ") || kwList.slice(0, 5).join(" · ");
    const defaultKws = state.defaultKeywords && state.defaultKeywords.length ? state.defaultKeywords : buildDefaultKeywords(p);
    const goalKws = (state.goalKeywords && state.goalKeywords.length ? state.goalKeywords : buildGoalKeywords(p)).map((g) => g.kw);
    kwIdeas.push({
      id: "k1",
      title: "대표 키워드 5개 (지역+서비스 조합)",
      text: kwPlan.basic.join("\n"),
      reason: kwPlan.hasGeneric
        ? `지금 대표 키워드에 지역이 없거나 서비스 단어가 없는 키워드(${kwPlan.generic.map((k) => "'" + k + "'").join(", ")})가 들어 있어요. 위 조합으로 바꿔 보세요.`
        : "플레이스 정보 탭의 대표 키워드는 '지역+서비스' 조합 5개가 가장 좋아요.",
    });
    kwIdeas.push({
      id: "k2",
      title: "지역+서비스 추천 조합 8개 (기본 4 + 목표 4)",
      text: defaultKws.concat(goalKws).slice(0, 8).join(" · "),
      reason: "앞쪽은 기본 추적 키워드, 뒤쪽은 중장기 목표(롱테일) 조합입니다. 상호·소개글·소식에 자연스럽게 녹여 주세요.",
    });
    kwIdeas.push({
      id: "k3",
      title: "상호 + 키워드 조합 (소개글 제목·소식 제목용)",
      text: `${name} | ${defaultKws.slice(0, 2).join(" · ")}\n${defaultKws[0] || svc} ${name}\n${prof.regions[1] || r0} ${svc} 추천 — 평점 ${score} ${name}`,
      reason: "상호와 핵심 키워드를 함께 쓰면 지역 검색에서 이름이 함께 노출될 가능성이 올라갑니다.",
    });
    kwIdeas.push({
      id: "k4",
      title: "플레이스 소개글 첫 문단 (부족 항목 보강)",
      text: (buildDetailShortCopy(p, ctx).split("\n")[0] || "").trim(),
      reason: "실측 데이터로 만든 소개글 첫 문단입니다. 고객 노출용 문구에는 내부 플레이스 ID(숫자)를 넣지 마세요.",
    });
    kwIdeas.push({
      id: "k5",
      title: "오시는 길 문장",
      text: buildRoadCopy(p, ctx),
      reason: "오시는 길에도 지역명과 도보 시간을 넣으면 지역 검색에 도움이 됩니다.",
    });
    kwIdeas.push({
      id: "k6",
      title: "블로그 글 연계 제목 3개",
      text: `${defaultKws[0] || ""} ${name} 방문 후기\n${prof.regions[1] || r0} ${svc} 이용 후기 — ${name}\n${prof.regions[1] || r0} ${prof.comboServices[1] || svc} 정보 — ${name}`,
      reason: "블로그 후기는 플레이스의 ‘블로그 리뷰’로 연결될 수 있어요. 제목에 지역+서비스를 넣어 보세요. 지금 블로그 리뷰 " + fmtInt(p.blogReviews || 0) + "개 · 목표 30개.",
    });
    if (kwPlan.hasGeneric) {
      const recs = kwPlan.pool.filter((x) => !kwList.some((k) => normText(k) === normText(x))).slice(0, 3);
      kwIdeas.push({
        id: "k7",
        title: "일반명 키워드 교체 제안 (바로 수정)",
        text: `현재 대표 키워드: ${kwList.join(" · ")}\n바꿀 키워드: ${kwPlan.generic.map((k) => "'" + k + "'").join(", ")}\n추천 교체: ${recs.map((r) => "'" + r + "'").join(" 또는 ")}\n예시: ${ordered}`,
        reason: "지역이 없는 일반명은 전국 단위 경쟁이 됩니다. 스마트플레이스 → 정보 탭 → 대표 키워드에서 지역+서비스 조합으로 교체해 보세요.",
      });
    }

    const replies = [
      {
        id: "r1",
        title: "사진 리뷰 감사 답글",
        text: `사진까지 남겨 주셔서 정말 감사합니다! 📸\n${name}에서 정성껏 준비해 드렸는데 사진으로 남겨 주시니 정말 기뻐요.\n궁금한 점이 있으면 언제든 편하게 문의해 주세요.\n다음에 방문하실 때도 정성껏 모시겠습니다. 감사합니다! — ${name}`,
        reason: "사진 리뷰는 플레이스 첫 화면에 보여요. 사진 속 메뉴·서비스 이름을 한 가지 넣으면 더 자연스럽습니다.",
      },
      {
        id: "r2",
        title: "첫 방문 리뷰 감사 답글",
        text: `첫 방문으로 ${name}을 찾아 주셔서 진심으로 감사합니다.\n만족하셨다니 저도 기뻐요.\n${r0 ? `${r0}에서 ` : ""}${prof.hasReservation ? "예약 후 " : ""}편하게 방문해 주세요.\n주소: ${addr}${hours ? `\n영업시간: ${hours}` : ""}`,
        reason: "첫 방문 리뷰 답글에 지역 단어를 한 번 넣으면 검색에도 도움이 됩니다.",
      },
      {
        id: "r3",
        title: "재방문 리뷰 답글",
        text: `다시 찾아 주셔서 감사합니다! 🙏\n매번 만족하실 수 있도록 정성껏 준비하겠습니다.\n이번에도 마음에 드셨다니 정말 기뻐요.\n다음 방문 때도 편안하게 모시겠습니다!`,
        reason: "재방문 리뷰는 단골 고객의 신뢰를 보여 줍니다. 이용한 메뉴를 한 가지만 언급하면 더 좋아요.",
      },
      {
        id: "r4",
        title: "질문형 리뷰(예약·가격·운영) 답글",
        text: `문의해 주셔서 감사합니다!\n${prof.hasReservation ? "예약은 네이버 예약 · 톡톡" : "문의는 네이버 톡톡"}${tel ? ` · 전화(${tel})` : ""}로 편하게 하실 수 있어요.\n${hours ? `영업시간은 ${hours}입니다.` : ""}\n가격과 이용 방법은 플레이스 메뉴·정보 탭에서 확인하실 수 있어요.\n궁금한 점이 있으면 언제든 문의해 주세요!`,
        reason: "질문에 답하면 같은 질문을 하는 다른 고객에게도 정보가 됩니다.",
      },
      {
        id: "r5",
        title: "아쉬웠던 점(3점 이하) 답글",
        text: `불편을 드려 정말 죄송합니다.\n말씀해 주신 부분을 꼭 기억하고 더 나은 서비스로 보답하겠습니다.\n이용 후 가까운 시일 안에 사진과 함께 연락 주시면 보수·재방문 안내를 도와드리고 있습니다.\n편하게 연락 주시면 최대한 정성껏 케어해 드리겠습니다. 다시 한 번 죄송합니다.`,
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
    { id: "a1", title: "대표 사진을 결과가 잘 보이는 사진으로 교체했다", desc: "어두운 사진·글자 많은 이미지보다 대상이 선명한 사진" },
    { id: "a2", title: "한 줄 소구점에 지역+업종·서비스 키워드와 혜택을 넣었다", desc: "예: ‘지역 + 대표 서비스 · 예약 안내 매장명’" },
    { id: "a3", title: "쿠폰 또는 예약 버튼을 광고 소재와 연결했다", desc: "광고를 보고 들어온 고객이 바로 예약할 수 있게" },
    { id: "a4", title: "입찰 키워드를 실제 업종·서비스와 일치시켰다", desc: "예: 지역+업종 키워드, 대표 메뉴·서비스 키워드" },
    { id: "a5", title: "7일마다 CTR·평균 순위(avgRnk)를 기록했다", desc: "위 시뮬레이터의 ‘기록 저장’으로 쌓아 두기" },
    { id: "a6", title: "평균 순위가 5위 밖이면 입찰가를 10~20%씩 조정해 7일 비교했다", desc: "한 번에 크게 올리기보다 작게 바꾸고 기간을 두고 비교" },
    { id: "a7", title: "예산 한도를 정하고 하루 소진 시간을 확인했다", desc: "너무 빨리 소진되면 노출 시간대가 짧아질 수 있어요" },
    { id: "a8", title: "광고 소재와 플레이스 첫 화면(사진·소개글)의 메시지가 같다", desc: "클릭 후 이탈을 줄이는 가장 쉬운 방법" },
  ];

  // 한 줄 소구점 예시 — 현재 매장의 지역·업종·특징에서 동적으로 만든다.
  function buildAdsIdeas() {
    const p = state.place || {};
    const prof = buildPlaceProfile(p);
    const ctx = buildPlaceCopyContext(p, prof);
    const name = p.name || "";
    const r0 = prof.regions[0] || "";
    const svc = prof.comboServices[0] || prof.categories[0] || "";
    const svc2 = prof.comboServices[1] || "";
    const ideas = [];
    const add = (id, title, text, reason) => {
      const t = String(text || "").replace(/\s+/g, " ").trim();
      if (t) ideas.push({ id, title, text: t, reason });
    };
    add("i1", "기본형 — 지역+서비스", `${r0} ${svc} · ${prof.hasReservation ? "예약 안내 " : ""}${name}`, "지역명과 업종·서비스를 앞에 두면 광고 한 줄만 보고도 업종·지역을 바로 알 수 있어요.");
    if (svc2) add("i2", "대표 서비스 강조형", `${prof.regions[1] || r0} ${svc2}, ${name}`, `‘${svc2}’는 이 매장의 대표 서비스입니다. 실제 운영하는 서비스만 넣어 주세요.`);
    if (ctx.landmark || ctx.stationExit) {
      const loc = ctx.stationExit && ctx.stationMin ? `${ctx.stationExit} 도보 ${ctx.stationMin}분` : ctx.landmark.replace(/[.]$/, "");
      add("i3", "위치 강조형", `${loc} · ${name}`, "실제 오시는 길 정보와 일치하는 문구로 신뢰를 높입니다.");
    }
    if (Number(p.couponCount || 0) > 0) add("i4", "혜택 강조형", `쿠폰 ${p.couponCount}개 확인하고 예약하기 — ${r0} ${name}`, "쿠폰을 운영 중일 때만 사용하세요. 쿠폰 내용과 다른 과장 문구는 피해야 해요.");
    else if (prof.strongPoints.length) add("i4", "리뷰 평가 강조형", `방문자 리뷰에서 '${prof.strongPoints[0]}' 평가 — ${name}`, "플레이스 방문자 리뷰에서 실제로 가장 많이 받은 평가만 넣어 주세요.");
    if (prof.features.length) add("i5", "특징 강조형", `${prof.features.slice(0, 2).join("·")} 한 곳에서, ${prof.regions[1] || r0} ${name}`, "실제로 운영하는 특징·서비스만 넣어 주세요.");
    else if (prof.menus.length) {
      const topMenus = prof.menus.slice(0, 2).map((m) => String((m && m.name) || "").replace(/\|/g, " ").replace(/\s+/g, " ").trim()).filter(Boolean);
      if (topMenus.length) add("i5", "대표 메뉴 강조형", `${topMenus.join(", ")} — ${r0} ${name}`, "플레이스 메뉴에 등록된 실제 대표 메뉴만 넣어 주세요.");
    }
    if (p.hoursSummary) add("i6", "운영 안내형", `${prof.hasReservation ? "예약 가능" : "방문 안내"} · ${p.hoursSummary} · ${r0} ${svc} ${name}`, "영업시간·예약 가능 여부는 실제 운영 정보와 같을 때만 쓰세요.");
    if (!ideas.length) add("i1", "기본형", name, "플레이스 정보를 불러오면 이 매장에 맞는 소구점을 만듭니다.");
    return ideas.slice(0, 6);
  }

  function getAdsRecords() {
    const a = storageGetScoped(LS.adsRecords, []);
    return Array.isArray(a) ? a : [];
  }
  function saveAdsRecords(a) {
    storageSetScoped(LS.adsRecords, a.slice(-200));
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
      const stl = photoMetric(p);
      const isStyle = Number(p.stylesTotal || 0) > 0;
      const a = isStyle
        ? stl >= 50 ? 8 : stl >= 20 ? 6 : stl >= 10 ? 3 : 0
        : stl >= 150 ? 8 : stl >= 70 ? 6 : stl >= 30 ? 3 : 0;
      creative += a;
      cNotes.push(`${isStyle ? "시술 스타일 사진" : "사진"} ${fmtInt(stl)}개`);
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
      guide: creative < 14 ? "대표 사진을 대상이 선명한 사진으로 바꾸고, 최근 30일 안에 새 사진을 올려 주세요." : null,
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
      guide: kwScore < 14 ? "대표 키워드를 ‘지역+서비스’ 조합 5개로 채우고, 입찰 키워드도 같은 조합으로 맞춰 주세요." : null,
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
    if (kwScore < 14) guide.push("입찰 키워드와 플레이스 대표 키워드를 ‘지역+서비스’ 조합으로 맞춰 주세요. 키워드가 다르면 광고와 플레이스의 관련도가 떨어집니다.");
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
      const saved = storageGetScoped(LS.adsChecklist, {}) || {};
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
          const st = storageGetScoped(LS.adsChecklist, {}) || {};
          st[inp.getAttribute("data-chk-id")] = inp.checked;
          storageSetScoped(LS.adsChecklist, st);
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
    const ideas = buildAdsIdeas();
    state.helper.adsIdeas = ideas;
    renderCopyList("adsCopyIdeas", ideas, "ads");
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
  // 매장 전환 — 매장명 검색 · 네이버 플레이스 URL/ID 입력 (모든 업종·모든 업체)
  // ---------------------------------------------------------------------------
  function extractPlaceId(raw) {
    const s = String(raw || "").trim();
    if (!s) return "";
    if (/^[\d\s-]+$/.test(s)) return s.replace(/\D/g, "").slice(0, 20);
    const pats = [
      /\/(?:place|restaurant|cafe|hairshop|beauty|nail|hospital|accommodation|store|spot|attraction|school|gym)\/[^\d]{0,8}(\d{5,20})/i,
      /(?:^|[/?#&=])(\d{7,20})(?:[/?#&]|$)/,
      /(\d{7,20})/,
    ];
    for (const re of pats) {
      const m = s.match(re);
      if (m) return m[1].replace(/\D/g, "").slice(0, 20);
    }
    return "";
  }

  function renderStoreSearch() {
    const box = $("storeSearchResults");
    if (!box) return;
    const st = state.search;
    if (!st || !st.searched) {
      box.innerHTML = "";
      return;
    }
    if (st.loading) {
      box.innerHTML = `<div class="empty"><span class="spin"></span> ‘${esc(st.query)}’ 검색 중…</div>`;
      return;
    }
    if (st.error) {
      box.innerHTML = `<div class="notice-box">${esc(st.error)}</div>`;
      return;
    }
    if (!st.items.length) {
      box.innerHTML = `<div class="empty">‘${esc(st.query)}’에 해당하는 매장을 찾지 못했어요. 다른 매장명으로 검색하거나 네이버 플레이스 URL·ID를 직접 입력해 보세요.</div>`;
      return;
    }
    box.innerHTML =
      `<p class="tiny" style="margin:0">‘${esc(st.query)}’ 검색 결과 ${st.items.length}곳${st.total != null ? ` (전체 ${fmtInt(st.total)}곳 중 상위 ${st.items.length}곳)` : ""} — 매장을 누르면 전환합니다.</p>` +
      st.items
        .map(
          (it) => `<button type="button" class="store-result" data-pick-place="${esc(it.id)}">
        <span class="sr-name">${esc(it.name)}${String(it.id) === String(state.placeId) ? ` <span class="badge b-ok">현재 매장</span>` : it.isDefault ? ` <span class="badge b-key">기본 매장</span>` : ""}</span>
        <span class="sr-meta">${esc(it.category || "업종 정보 없음")} · ${esc(it.roadAddress || it.address || "")}</span>
      </button>`
        )
        .join("");
    box.querySelectorAll("[data-pick-place]").forEach((b) => {
      b.addEventListener("click", () => switchPlace(b.getAttribute("data-pick-place")));
    });
  }

  async function searchStores(rawQuery) {
    const query = String(rawQuery || "").trim();
    if (!query) {
      showToast("매장명을 입력해 주세요");
      return;
    }
    state.search = { loading: true, query, items: [], error: null, total: null, searched: true };
    renderStoreSearch();
    const j = await apiGet(`/api/search?q=${encodeURIComponent(query)}`);
    if (j.ok && j.data) {
      state.search = { loading: false, query, items: j.data.items || [], error: null, total: j.data.totalCount, searched: true };
    } else {
      state.search = { loading: false, query, items: [], error: j.error || "매장 검색에 실패했어요.", total: null, searched: true };
    }
    renderStoreSearch();
  }

  function setupKeywordsForPlace() {
    const p = state.place;
    state.profile = p ? buildPlaceProfile(p) : null;
    state.defaultKeywords = p ? buildDefaultKeywords(p) : [];
    state.goalKeywords = p ? buildGoalKeywords(p) : [];
    loadKeywords();
  }

  function resetPlaceState() {
    state.place = null;
    state.placeMeta = { loaded: false, error: null, fromLast: false, lastTs: null };
    state.feeds = null;
    state.feedsMeta = { loaded: false, error: null, fromLast: false, lastTs: null };
    state.profile = null;
    state.keywords = [];
    state.defaultKeywords = [];
    state.goalKeywords = [];
    state.ranks = {};
    state.checkingAll = false;
    state.compete = { kw: null, loading: false, competitors: {}, ranAt: null };
    state.diagnosis = null;
    state.helper = {};
    state.seoCopyTexts = {};
    const chips = $("kwChips");
    if (chips) chips.innerHTML = "";
    const goals = $("goalChips");
    if (goals) goals.innerHTML = "";
    const rankBody = $("rankBody");
    if (rankBody) rankBody.innerHTML = `<tr><td colspan="6"><div class="empty">‘핵심 키워드 전체 순위 점검’을 누르면 키워드별 순위가 이곳에 표시됩니다.</div></td></tr>`;
    const rankBadge = $("rankStatusBadge");
    if (rankBadge) {
      rankBadge.className = "badge b-idle";
      rankBadge.textContent = "점검 전";
    }
    const progCard = $("rankProgressCard");
    if (progCard) progCard.classList.add("hidden");
    const progBar = $("rankProgressBar");
    if (progBar) progBar.style.width = "0%";
    renderHistSelect();
    renderCompeteSelect();
    renderCompeteTable();
    renderReviewTrend();
    renderHero();
    renderSeo();
    renderHelper();
    renderAdsDiag();
    renderAdsOutputs(readAdsForm());
    renderAdsRecords();
    renderAdsIdeas();
  }

  function setStoreSwitchMsg(text) {
    const el = $("storeSwitchMsg");
    if (el) el.textContent = text || "";
  }

  async function loadCurrentPlace() {
    const ok = await loadPlace(false);
    setupKeywordsForPlace();
    renderKwChips();
    renderRankTable();
    renderHistSelect();
    renderCompeteSelect();
    renderChecklists();
    renderReviewTrend();
    renderHero();
    renderSeo();
    await sleep(900);
    await loadFeeds(false);
    renderSeo();
    renderHelper();
    renderAdsDiag();
    renderAdsOutputs(readAdsForm());
    renderAdsRecords();
    renderAdsIdeas();
    updateDynamicLinks(state.place);
    return ok;
  }

  async function switchPlace(rawId, opts) {
    const o = opts || {};
    const pid = extractPlaceId(rawId);
    if (!pid) {
      if (!o.silent) showToast("플레이스 URL이나 숫자 ID를 확인해 주세요");
      setStoreSwitchMsg("URL에서 플레이스 ID를 찾지 못했어요. place/숫자 형태의 주소나 숫자 ID를 입력해 주세요.");
      return false;
    }
    state.placeId = pid;
    try {
      const url = new URL(location.href);
      if (pid === DEFAULT_STORE.id) url.searchParams.delete("id");
      else url.searchParams.set("id", pid);
      url.searchParams.delete("url");
      history.replaceState(null, "", url.pathname + (url.search || "") + (url.hash || ""));
    } catch (e) {}
    resetPlaceState();
    setStoreSwitchMsg(`네이버 플레이스 ${pid} 정보를 불러오는 중…`);
    const ok = await loadCurrentPlace();
    if (ok) {
      const nm = (state.place && state.place.name) || pid;
      setStoreSwitchMsg(`‘${nm}’(플레이스 ${pid})로 전환했어요. 키워드·히스토리·광고 기록은 이 매장 전용으로 저장됩니다.`);
      showToast(`‘${nm}’ 매장으로 전환했어요`);
    } else {
      setStoreSwitchMsg(`플레이스 ${pid} 정보를 불러오지 못했어요. ${state.placeMeta.error || ""}`);
    }
    renderStoreSearch();
    return ok;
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

    const storeSearchForm = $("storeSearchForm");
    if (storeSearchForm) {
      storeSearchForm.addEventListener("submit", (e) => {
        e.preventDefault();
        searchStores($("storeSearchInput").value);
      });
    }
    const placeRefForm = $("placeRefForm");
    if (placeRefForm) {
      placeRefForm.addEventListener("submit", (e) => {
        e.preventDefault();
        const raw = $("placeRefInput").value;
        if (!extractPlaceId(raw)) {
          setStoreSwitchMsg("URL에서 플레이스 ID를 찾지 못했어요. place/숫자 형태의 주소나 숫자 ID를 입력해 주세요.");
          showToast("플레이스 URL·ID를 확인해 주세요");
          return;
        }
        switchPlace(raw);
      });
    }
    const resetBtn = $("resetDefaultPlaceBtn");
    if (resetBtn) resetBtn.addEventListener("click", () => switchPlace(DEFAULT_STORE.id));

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
    // 주소의 ?id= 또는 ?url= 로 처음 매장을 정한다 (기본값: 그린네일 금천점).
    try {
      const sp = new URL(location.href).searchParams;
      const fromUrl = extractPlaceId(sp.get("id") || sp.get("url") || "");
      if (fromUrl) state.placeId = fromUrl;
    } catch (e) {}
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
    renderSeo();
    loadCurrentPlace();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
