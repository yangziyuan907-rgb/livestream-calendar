/* Read-Only AES-256-GCM Encrypted Livestream Review Viewer
 * Matches livestream-calendar's exact Web Crypto PBKDF2-SHA256 + AES-256-GCM + gzip decryption
 * and shares remember-password SSO seamlessly when hosted on the same GitHub Pages origin!
 */
(() => {
  "use strict";

  const PASS_KEY = "livestream_review_pass_v1";
  const CAL_PASS_KEY = "livestream_cal_pass_v1"; // Shared calendar password key on same origin!
  const MANUAL_LOCK_KEY = "livestream_review_manual_lock";

  const BLINE_META = {
    pro_course: { label: "专业课", cls: "tag-blue" },
    group_supervision: { label: "团督", cls: "tag-purple" },
    platform_live: { label: "平台直播", cls: "tag-cyan" },
    nurture: { label: "督导/观摩(内容)", cls: "tag-green" },
    ignored: { label: "已忽略", cls: "" },
  };

  const state = {
    envelope: null,
    activePassword: "",
    meta: {},
    facets: null,
    sessions: [],
    details: {},
    analyticsByBline: {},
    transcripts: null,
    transcriptsLoading: false,
    transcriptsError: "",
    businessLineFilter: "",
    monthFilter: "__recent__",
    hostFilter: "",
    searchQuery: "",
    onlyLiveData: false,
    hasAutoPositioned: false,
    listVisibleLimit: 80,
    activeSessionId: null,
    activeDetailTab: "overview",
    renderedTabs: new Set(),
    analyticsBline: "",
    analyticsMonth: "__recent__",
    analyticsHost: "",
    analyticsTab: "speakers",
    monthlyOnlyWithData: false,
  };

  const HOST_ALIAS = { "艾琳": "陈琳", "陈琳(艾琳)": "陈琳", "陈琳（艾琳）": "陈琳", "小杨老师": "小杨" };
  function normalizeHost(h) {
    const s = String(h || "").trim();
    return HOST_ALIAS[s] || s;
  }
  function getPrevMonthStr() {
    const now = new Date();
    const prev = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    return `${prev.getFullYear()}-${String(prev.getMonth() + 1).padStart(2, "0")}`;
  }
  function getRecentMonths() {
    const now = new Date();
    const cur = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
    return [cur, getPrevMonthStr()];
  }
  function hostBadgeHtml(host) {
    const h = normalizeHost(host);
    if (!h) return "";
    let cls = "tag-host";
    if (h === "小杨") cls += " host-xiaoyang";
    else if (h === "陈琳") cls += " host-chenlin";
    else if (h === "小艺") cls += " host-xiaoyi";
    return `<span class="tag ${cls}">🎤 ${esc(h)}</span>`;
  }
  function fmtSecCn(sec) {
    const s = Math.round(Number(sec || 0));
    if (s <= 0) return "-";
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
    if (h > 0) return `${h}时${String(m).padStart(2, "0")}分`;
    if (m > 0) return `${m}分${String(r).padStart(2, "0")}秒`;
    return `${r}秒`;
  }
  function parsePct(v) {
    const n = parseFloat(String(v || "").replace("%", "").trim());
    return Number.isFinite(n) ? n : 0;
  }
  function parseDurSec(v) {
    const s = String(v || "").trim();
    if (!s || s === "/") return 0;
    let tot = 0;
    const mh = s.match(/(\d+)\s*(?:小时|时)/), mm = s.match(/(\d+)\s*分/), ms = s.match(/(\d+)\s*秒/);
    if (mh || mm || ms) {
      if (mh) tot += Number(mh[1]) * 3600;
      if (mm) tot += Number(mm[1]) * 60;
      if (ms) tot += Number(ms[1]);
      return tot;
    }
    const mc = s.match(/^(\d+):(\d{2})(?::(\d{2}))?$/);
    if (mc) return mc[3] !== undefined ? Number(mc[1]) * 3600 + Number(mc[2]) * 60 + Number(mc[3]) : Number(mc[1]) * 60 + Number(mc[2]);
    return 0;
  }
  function populateFacets() {
    const mMap = {}, hMap = {};
    let emptyH = 0;
    (state.sessions || []).forEach((s) => {
      const ym = String(s.date_str || "").slice(0, 7);
      if (/^\d{4}-\d{2}$/.test(ym)) mMap[ym] = (mMap[ym] || 0) + 1;
      const h = normalizeHost(s.host);
      if (!h) emptyH += 1;
      else hMap[h] = (hMap[h] || 0) + 1;
    });
    const months = Object.keys(mMap).sort().reverse().map((m) => ({ month: m, count: mMap[m] }));
    const hosts = Object.keys(hMap).sort((a, b) => hMap[b] - hMap[a] || a.localeCompare(b)).map((h) => ({ host: h, count: hMap[h] }));
    const recLbl = getRecentMonths().join(" + ");
    const mHtml = [
      `<option value="__recent__">📅 近两月 (${esc(recLbl)})</option>`,
      `<option value="">📅 全部月份</option>`,
      ...months.map((m) => `<option value="${esc(m.month)}">${esc(m.month)} (${m.count}场)</option>`),
    ].join("");
    const hHtml = [
      `<option value="">🎤 全部主持人</option>`,
      ...hosts.map((h) => `<option value="${esc(h.host)}">🎤 ${esc(h.host)}${h.host === "陈琳" ? "·含艾琳" : ""} (${h.count})</option>`),
      ...(emptyH > 0 ? [`<option value="__empty__">未标注主持人 (${emptyH})</option>`] : []),
    ].join("");
    if ($("monthFilter")) { $("monthFilter").innerHTML = mHtml; $("monthFilter").value = state.monthFilter; }
    if ($("hostFilter")) { $("hostFilter").innerHTML = hHtml; $("hostFilter").value = state.hostFilter; }
    if ($("analyticsMonthFilter")) { $("analyticsMonthFilter").innerHTML = mHtml; $("analyticsMonthFilter").value = state.analyticsMonth; }
    if ($("analyticsHostFilter")) { $("analyticsHostFilter").innerHTML = hHtml; $("analyticsHostFilter").value = state.analyticsHost; }
  }

  const $ = (id) => document.getElementById(id);

  function esc(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function getLocalTodayStr() {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  }

  function fmtPct(rate) {
    const r = Number(rate || 0);
    return r > 0 ? (r * 100).toFixed(1) + "%" : "0%";
  }

  function toast(msg, isErr = false) {
    const el = $("toast");
    el.textContent = msg;
    el.style.background = isErr ? "#dc2626" : "#0f172a";
    el.classList.remove("hidden");
    clearTimeout(toast._t);
    toast._t = setTimeout(() => el.classList.add("hidden"), 3200);
  }

  function refundAlertBadge(level, rate, count, prefix = "") {
    if (!count) return `<span class="alert-pill-green">🟢 ${prefix}0 退款</span>`;
    const pct = fmtPct(rate);
    if (level === "red") return `<span class="alert-pill-red">🔴 ${prefix}高退单 ${count}单 (${pct})</span>`;
    if (level === "yellow") return `<span class="alert-pill-yellow">🟡 ${prefix}退单预警 ${count}单 (${pct})</span>`;
    return `<span class="alert-pill-green">🟢 ${prefix}退款 ${count}单 (${pct})</span>`;
  }

  // ---------------- Web Crypto AES-256-GCM + gzip Decryption ----------------

  function b64ToBytes(b64) {
    const bin = atob(b64);
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return arr;
  }

  async function decryptEnvelope(envelope, password) {
    if (!window.crypto || !window.crypto.subtle) {
      throw new Error("当前浏览器环境不支持 Web Crypto 解密，请通过 HTTPS 网址或 localhost 打开");
    }
    const enc = new TextEncoder();
    const salt = b64ToBytes(envelope.salt);
    const iv = b64ToBytes(envelope.iv);
    const combined = b64ToBytes(envelope.ciphertext);
    const baseKey = await window.crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveKey"]);
    const aesKey = await window.crypto.subtle.deriveKey(
      { name: "PBKDF2", salt, iterations: Number(envelope.iterations) || 200000, hash: "SHA-256" },
      baseKey,
      { name: "AES-GCM", length: 256 },
      false,
      ["decrypt"]
    );
    const plainBuf = await window.crypto.subtle.decrypt({ name: "AES-GCM", iv }, aesKey, combined);
    if (envelope.compressed === "gzip") {
      if (typeof DecompressionStream !== "function") {
        throw new Error("当前浏览器版本过旧，不支持 gzip 解压，请升级至新版 Chrome/Safari/Edge");
      }
      const stream = new Blob([plainBuf]).stream().pipeThrough(new DecompressionStream("gzip"));
      const text = await new Response(stream).text();
      return JSON.parse(text);
    }
    return JSON.parse(new TextDecoder().decode(plainBuf));
  }

  function showLockScreen(errMsg = "") {
    $("bootSplash").classList.add("hidden");
    $("appShell").classList.add("hidden");
    $("lockScreen").classList.remove("hidden");
    const errEl = $("lockError");
    if (errMsg) {
      errEl.textContent = errMsg;
      errEl.classList.remove("hidden");
    } else {
      errEl.classList.add("hidden");
    }
    setTimeout(() => $("passwordInput") && $("passwordInput").focus(), 40);
  }

  async function fetchJsonWithRetry(url, fetchOpts = {}, retries = 2) {
    let lastErr = null;
    for (let i = 0; i <= retries; i++) {
      try {
        const resp = await fetch(url, fetchOpts);
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        return await resp.json();
      } catch (err) {
        lastErr = err;
        if (i < retries) {
          await new Promise((r) => setTimeout(r, 900 * (i + 1)));
        }
      }
    }
    throw lastErr || new Error("网络请求失败");
  }

  async function resolveDataVersionTag(forceFresh = false) {
    if (!forceFresh && state.dataVersionTag) return state.dataVersionTag;
    try {
      const info = await fetchJsonWithRetry(`./data/version.json?t=${Date.now()}`, { cache: "no-store" }, 1);
      if (info && info.v) {
        state.dataVersionTag = String(info.v);
        state.studioSizeKb = Number(info.studio_kb || 0);
        return state.dataVersionTag;
      }
    } catch (_) {}
    return "";
  }

  async function loadTranscriptsInBackground() {
    if (!state.meta.include_transcripts || state.transcripts || state.transcriptsLoading) return;
    state.transcriptsLoading = true;
    state.transcriptsError = "";
    try {
      const vTag = await resolveDataVersionTag(false);
      const q = vTag ? `?v=${encodeURIComponent(vTag)}` : "";
      const env = await fetchJsonWithRetry(`./data/transcripts.enc.json${q}`, { cache: "default" }, 2);
      const plain = await decryptEnvelope(env, state.activePassword);
      state.transcripts = plain.transcripts || {};
    } catch (err) {
      state.transcriptsError = String(err.message || err);
    } finally {
      state.transcriptsLoading = false;
      if (state.activeSessionId) {
        const full = state.details[String(state.activeSessionId)];
        if (full) renderMaterialsTab(full, state.activeSessionId);
      }
    }
  }

  function enterDashboard(data, password) {
    state.activePassword = password;
    state.meta = data.meta || {};
    state.sessions = data.sessions || [];
    state.details = data.details || {};
    state.analyticsByBline = data.analytics_by_bline || {};
    state.transcripts = null;
    state.transcriptsLoading = false;
    state.hasAutoPositioned = false;

    $("bootSplash").classList.add("hidden");
    $("lockScreen").classList.add("hidden");
    $("appShell").classList.remove("hidden");

    const pubTime = state.meta.published_at || "--";
    const trCnt = state.meta.transcript_sessions_count || 0;
    $("publishMetaLine").textContent = `视频号 × MK后台 × 腾讯会议 · 共 ${state.sessions.length} 场有效直播（含 ${trCnt} 场逐字稿）· 更新于 ${pubTime}`;

    populateFacets();
    renderSessionList();
    const tb = document.querySelector(".topbar");
    if (tb) document.documentElement.style.setProperty("--topbar-h", `${tb.offsetHeight}px`);
    // Kick off lazy background decryption of full transcripts so UI opens instantaneously!
    if (state.meta.include_transcripts) {
      setTimeout(() => loadTranscriptsInBackground(), 120);
    }
  }

  async function bootApp(forceRefetch = false) {
    if (forceRefetch || !state.envelope) {
      $("bootSplash").classList.remove("hidden");
      $("bootSplashHint").textContent = "正在检查最新版本并拉取 AES-256 加密数据包（首次加载约 3–8 秒，之后本地缓存秒开）...";
      try {
        const vTag = await resolveDataVersionTag(forceRefetch);
        const kbNote = state.studioSizeKb ? `（约 ${Math.round(state.studioSizeKb)} KB）` : "";
        $("bootSplashHint").textContent = `正在下载加密数据包${kbNote}并在本地浏览器解密...`;
        const q = vTag ? `?v=${encodeURIComponent(vTag)}` : forceRefetch ? `?t=${Date.now()}` : "";
        state.envelope = await fetchJsonWithRetry(`./data/studio.enc.json${q}`, { cache: "default" }, 2);
      } catch (err) {
        showLockScreen("加载数据包失败（GitHub Pages 国内网络偶发波动，请刷新重试）：" + String(err.message || err));
        return;
      }
    }

    const manualLocked = localStorage.getItem(MANUAL_LOCK_KEY) === "1";
    const candidates = [];
    if (!manualLocked) {
      const ownPwd = localStorage.getItem(PASS_KEY);
      const calPwd = localStorage.getItem(CAL_PASS_KEY);
      if (ownPwd) candidates.push({ pwd: ownPwd, src: "own" });
      if (calPwd && calPwd !== ownPwd) candidates.push({ pwd: calPwd, src: "calendar" });
    }

    for (const c of candidates) {
      try {
        const data = await decryptEnvelope(state.envelope, c.pwd);
        if (c.src === "calendar") {
          localStorage.setItem(PASS_KEY, c.pwd);
        }
        enterDashboard(data, c.pwd);
        return;
      } catch (_) {
        if (c.src === "own") localStorage.removeItem(PASS_KEY);
      }
    }
    showLockScreen("");
  }

  // ---------------- Sidebar & Filtering ----------------

  function sessionHasData(s) {
    return (
      (s.ch_watch || 0) > 0 ||
      (s.ch_max_online || 0) > 0 ||
      (s.mk_watch || 0) > 0 ||
      (s.mk_max_online || 0) > 0 ||
      (s.transcript_count || 0) > 0 ||
      (s.order_rows_count || 0) > 0 ||
      (s.product_count || 0) > 0
    );
  }

  function jumpSidebarToToday(smooth = true) {
    const wrap = $("sessionList");
    const anchor = document.getElementById("todayAnchor");
    if (!wrap || !anchor) return;
    const targetTop = Math.max(0, anchor.offsetTop - wrap.offsetTop - 6);
    wrap.scrollTo({ top: targetTop, behavior: smooth ? "smooth" : "auto" });
  }

  function highlightActiveSessionItem(id) {
    const wrap = $("sessionList");
    if (!wrap) return;
    const prev = wrap.querySelector(".session-item.active");
    if (prev && Number(prev.dataset.id) !== id) prev.classList.remove("active");
    const next = wrap.querySelector(`.session-item[data-id="${id}"]`);
    if (next) next.classList.add("active");
  }

  function matchMonthHost(s, monthVal, hostVal) {
    if (monthVal === "__recent__") {
      const rec = getRecentMonths();
      if (!rec.includes(String(s.date_str || "").slice(0, 7))) return false;
    } else if (monthVal) {
      if (String(s.date_str || "").slice(0, 7) !== monthVal) return false;
    }
    if (hostVal === "__empty__") {
      if (normalizeHost(s.host)) return false;
    } else if (hostVal) {
      if (normalizeHost(s.host) !== normalizeHost(hostVal)) return false;
    }
    return true;
  }

  function renderSessionList() {
    const wrap = $("sessionList");
    const todayStr = getLocalTodayStr();
    let list = state.sessions || [];
    if (state.businessLineFilter) {
      list = list.filter((s) => s.business_line === state.businessLineFilter);
    }
    const q = state.searchQuery.trim().toLowerCase();
    const qNorm = normalizeHost(state.searchQuery.trim()).toLowerCase();
    // When searching globally while on default __recent__, search across all months!
    const effMonth = q && state.monthFilter === "__recent__" ? "" : state.monthFilter;
    list = list.filter((s) => matchMonthHost(s, effMonth, state.hostFilter));
    if (q) {
      list = list.filter((s) => {
        const hay = `${s.title || ""} ${s.speaker || ""} ${normalizeHost(s.host)} ${s.course_name || ""} ${s.product_names || ""} ${s.channels_account || ""} ${s.mk_live_id || ""} ${s.date_str || ""} ${s.refund_reason || ""} ${s.notes || ""}`.toLowerCase();
        return hay.includes(q) || (qNorm && hay.includes(qNorm));
      });
    }
    if (state.onlyLiveData) {
      list = list.filter(sessionHasData);
    }
    const hintEl = $("sessionCountHint");
    if (hintEl) {
      const mHint = q && state.monthFilter === "__recent__" ? "全月搜索" : state.monthFilter === "__recent__" ? "默认近两月" : state.monthFilter || "全部月份";
      hintEl.textContent = `当前显示 ${list.length} 场（${mHint}${state.hostFilter ? ` · ${state.hostFilter === "__empty__" ? "未标注" : state.hostFilter}` : ""}）`;
    }
    if (!list.length) {
      wrap.innerHTML = `<div class="muted" style="padding:18px;text-align:center;">暂无符合条件的场次（可切换上方月份或主持人）</div>`;
      return;
    }

    let sliced = list;
    let remaining = 0;
    if (list.length > state.listVisibleLimit) {
      let todayIdx = list.findIndex((s) => (s.date_str || "") >= todayStr);
      if (todayIdx < 0) todayIdx = Math.max(0, list.length - 1);
      const half = Math.floor(state.listVisibleLimit / 2);
      const startIdx = Math.max(0, Math.min(todayIdx - half, list.length - state.listVisibleLimit));
      sliced = list.slice(startIdx, startIdx + state.listVisibleLimit);
      remaining = list.length - sliced.length;
    }

    let todayDividerInserted = false;
    let firstTodayId = null;
    let nearestPastOrTodayId = null;
    const chunks = [];

    sliced.forEach((s) => {
      const dStr = s.date_str || "";
      const isToday = dStr === todayStr;
      const isFuture = dStr !== "" && dStr > todayStr;

      if (!todayDividerInserted && dStr !== "" && dStr >= todayStr) {
        todayDividerInserted = true;
        chunks.push(`<div id="todayAnchor" class="today-divider">📍 今天 · ${todayStr}（往上=之前 · 往下=之后排期）</div>`);
      }
      if (isToday && firstTodayId === null) firstTodayId = s.id;
      if (dStr && dStr <= todayStr) nearestPastOrTodayId = s.id;

      const bm = BLINE_META[s.business_line] || { label: s.business_line, cls: "" };
      const isAct = s.id === state.activeSessionId;
      const hasMk = (s.mk_watch || 0) > 0 || (s.mk_max_online || 0) > 0;
      const hasCh = (s.ch_watch || 0) > 0 || (s.ch_max_online || 0) > 0 || (s.ch_orders || 0) > 0 || Boolean(s.channels_live_id);
      const hasTr = (s.transcript_count || 0) > 0;
      const hasTl = (s.timeline_count || 0) > 0 || (s.order_rows_count || 0) > 0;
      const prodCnt = s.product_count || 0;
      const isNurture = s.business_line === "nurture";
      const totalOrders = (s.ch_orders || 0) + (s.mk_orders || 0);
      const metricLine =
        isNurture && !hasCh
          ? `MK 观 ${s.mk_watch || 0} · 完看 ${esc(s.mk_finish_rate || "-")} · 讨论 ${s.mk_discuss || 0}${totalOrders > 0 ? ` · ${totalOrders}单` : ""}`
          : `视频号 ${s.ch_watch || 0}观/${s.ch_orders || 0}单 · MK ${s.mk_watch || 0}观/${s.mk_orders || 0}单`;

      let refundDot = "";
      if (s.ch_refund_alert === "red" || s.mk_refund_alert === "red") {
        const isCh = s.ch_refund_alert === "red";
        refundDot = `<span class="dot danger">🔴 ${isCh ? "视" : "MK"}退${fmtPct(isCh ? s.ch_refund_rate : s.mk_refund_rate)}</span>`;
      } else if (s.ch_refund_alert === "yellow" || s.mk_refund_alert === "yellow") {
        const isCh = s.ch_refund_alert === "yellow";
        refundDot = `<span class="dot warn">🟡 ${isCh ? "视" : "MK"}退${fmtPct(isCh ? s.ch_refund_rate : s.mk_refund_rate)}</span>`;
      }
      const tailDot =
        (s.mk_tail_gmv || 0) > 0 || (s.tail_order_count || 0) > 0
          ? `<span class="dot on">尾款${s.tail_order_count || 0}单${(s.mk_tail_gmv || 0) > 0 ? "/¥" + Math.round(s.mk_tail_gmv).toLocaleString() : ""}</span>`
          : "";

      const dayBadge = isToday
        ? `<span class="tag tag-today">今天</span>`
        : isFuture && !sessionHasData(s)
        ? `<span class="tag tag-future">排期</span>`
        : "";

      chunks.push(`
        <div class="session-item ${isAct ? "active" : ""} ${isToday ? "today-item" : isFuture && !sessionHasData(s) ? "future-item" : ""}" data-id="${s.id}">
          <div class="si-top">
            <div style="display:flex;gap:4px;align-items:center;flex-wrap:wrap;">
              <span class="tag ${bm.cls}">${bm.label}</span>
              ${hostBadgeHtml(s.host)}
              ${dayBadge}
            </div>
            <span class="muted">${esc(s.date_str || "未设日期")} ${esc(s.start_time || "")}</span>
          </div>
          <div class="si-title">${esc(s.title)}</div>
          <div class="si-meta">
            <span>讲师: ${esc(s.speaker || "-")}</span>
            <span>${metricLine}</span>
          </div>
          <div class="si-dots">
            ${isNurture && !hasCh ? "" : `<span class="dot ${hasCh ? "on" : ""}">视频号</span>`}
            <span class="dot ${hasMk ? "on" : ""}">MK</span>
            <span class="dot ${prodCnt > 0 ? "prod" : ""}">品(${prodCnt})</span>
            <span class="dot ${hasTr ? "on" : ""}">逐字稿(${s.transcript_count || 0})</span>
            <span class="dot ${hasTl ? "on" : ""}">曲线/单(${(s.timeline_count || 0) + (s.order_rows_count || 0)})</span>
            ${tailDot}
            ${refundDot}
          </div>
        </div>
      `);
    });

    if (!todayDividerInserted) {
      chunks.push(`<div id="todayAnchor" class="today-divider">📍 今天 · ${todayStr}</div>`);
    }
    if (remaining > 0) {
      chunks.push(`<button id="btnLoadMoreSessions" class="load-more-btn" type="button">展开更多场次（还有 ${remaining} 场）</button>`);
    }

    wrap.innerHTML = chunks.join("");

    if (!state.hasAutoPositioned && !q) {
      state.hasAutoPositioned = true;
      requestAnimationFrame(() => jumpSidebarToToday(false));
      const autoId = firstTodayId || nearestPastOrTodayId || (sliced[0] && sliced[0].id);
      if (!state.activeSessionId && autoId) selectSession(autoId);
    }
  }

  // ---------------- Session Detail (Zero Sidebar Rebuild + Lazy Tab Rendering) ----------------

  function statCell(label, val) {
    return `<div class="stat-cell"><div class="stat-label">${esc(label)}</div><div class="stat-val">${esc(val)}</div></div>`;
  }

  function ensureTabRendered(tabName, full, sid) {
    if (!full || state.renderedTabs.has(tabName)) return;
    state.renderedTabs.add(tabName);
    if (tabName === "timeline") renderTimelineTab(full);
    else if (tabName === "review") renderReviewTab(full);
    else if (tabName === "materials") renderMaterialsTab(full, sid);
  }

  function selectSession(id) {
    state.activeSessionId = id;
    highlightActiveSessionItem(id);
    const full = state.details[String(id)];
    if (!full) return;
    state.renderedTabs = new Set();
    $("emptyWorkspace").classList.add("hidden");
    $("detailPanel").classList.remove("hidden");
    renderDetail(full, id);
  }

  function renderDetail(full, sid) {
    const s = full.session || {};
    const mk = full.metrics_mk || {};
    const ch = full.metrics_channels || {};
    const prods = full.products || [];
    const bm = BLINE_META[s.business_line] || { label: s.business_line, cls: "" };
    const modeLabel =
      s.review_mode === "content"
        ? "内容培育主看（同时记录挂品与附带订单）"
        : s.review_mode === "hybrid"
        ? "双平台综合复盘"
        : "双平台转化 & 出单点复盘";

    let heroRefundTag = "";
    if (ch.refund_alert === "red" || ch.refund_alert === "yellow") {
      heroRefundTag += refundAlertBadge(ch.refund_alert, ch.refund_rate, ch.refund_count, "视频号");
    }
    if (mk.refund_alert === "red" || mk.refund_alert === "yellow") {
      heroRefundTag += refundAlertBadge(mk.refund_alert, mk.refund_rate, mk.refund_count, "MK ");
    }

    const isNurtureHero = s.business_line === "nurture";
    const hasChData = (ch.watch_count || 0) > 0 || (ch.max_online || 0) > 0 || (ch.order_count || 0) > 0 || Boolean(s.channels_live_id);
    const hideChCard = isNurtureHero && !hasChData;
    const mkTwinMatch = String(s.notes || "").match(/\[MK双房合并\][^\n|]*/);
    const mkTwinNote = mkTwinMatch ? mkTwinMatch[0].trim() : "";
    $("heroTags").innerHTML = `
      <span class="tag ${bm.cls}">${bm.label}</span>
      ${hostBadgeHtml(s.host)}
      <span class="tag tag-amber">${modeLabel}</span>
      ${!hideChCard && s.channels_account ? `<span class="tag tag-blue">📺 ${esc(s.channels_account)}</span>` : ""}
      ${s.mk_live_id ? `<span class="tag">MK ID: ${esc(s.mk_live_id)}</span>` : ""}
      ${mkTwinNote ? `<span class="tag tag-green">🔗 MK双房合并</span>` : ""}
      ${!hideChCard && s.channels_live_id ? `<span class="tag">视频号 ID: ${esc(s.channels_live_id)}</span>` : ""}
      ${heroRefundTag}
    `;
    $("heroTitle").textContent = s.title || "-";
    $("heroMeta").textContent = `${s.date_str || ""} ${s.weekday || ""} ${s.start_time || ""}${s.end_time ? "-" + s.end_time : ""} · 讲师：${s.speaker || "-"} · 主持人：${s.host || "-"} · 课程/挂品：${s.course_name || (prods[0] && prods[0].spu_name) || "-"}`;

    const isNurture = s.business_line === "nurture";
    $("nurtureBanner").classList.toggle("hidden", !isNurture);
    if ($("chMetricsCard")) $("chMetricsCard").classList.toggle("hidden", hideChCard);
    if ($("mkMetricsCard")) $("mkMetricsCard").style.gridColumn = hideChCard ? "1 / -1" : "";

    $("chMetricsGrid").innerHTML = [
      statCell("预约人数", ch.reserve_count || 0),
      statCell("最高在线", ch.max_online || 0),
      statCell("观看人数", ch.watch_count || 0),
      statCell("平均观看时长", ch.avg_watch_text || "-"),
      statCell("视频号订单", ch.order_count || 0),
      statCell("视频号 GMV", `¥${Number(ch.gmv || 0).toFixed(0)}`),
      statCell("曝光人数", ch.exposure_count || 0),
      statCell("新增关注", ch.new_followers || 0),
      statCell("商品点击", ch.click_count || 0),
    ].join("");
    const chCvr = ch.watch_count > 0 ? (((ch.order_count || 0) / ch.watch_count) * 100).toFixed(2) + "%" : "-";
    $("chCalcBar").innerHTML = `
      <span>视频号转化率：<strong>${chCvr}</strong></span>
      <span>双平台总订单：<strong>${(ch.order_count || 0) + (mk.order_count || 0)} 单</strong></span>
      ${refundAlertBadge(ch.refund_alert, ch.refund_rate, ch.refund_count || 0, "视频号")}
    `;

    $("mkMetricsGrid").innerHTML = [
      statCell("APP 预约", mk.reserve_count || 0),
      statCell("APP 最高在线", mk.max_online || 0),
      statCell("APP 观看人数", mk.watch_count || 0),
      statCell("平均观看时长", mk.avg_watch_text || "-"),
      statCell("APP 订单", mk.order_count || 0),
      statCell("直接流水", `¥${Number(mk.direct_gmv || 0).toFixed(0)}`),
      statCell("尾款流水", `¥${Number(mk.tail_gmv || 0).toFixed(0)}`),
      statCell("APP 退款单", mk.refund_count || 0),
      statCell("MK 直播 ID", mk.mk_live_id || s.mk_live_id || "-"),
    ].join("");
    const mkCvr = mk.watch_count > 0 ? (((mk.order_count || 0) / mk.watch_count) * 100).toFixed(2) + "%" : "-";
    const mkLiveOrders = (full.orders || []).filter((o) => o.platform === "mk" && !o.is_refund);
    const spilloverCount = Number(
      mk.popup_spillover_order_count ??
        mkLiveOrders.filter((o) => /同品直播归因|付款订单补漏/.test(String(o.channel_name || ""))).length
    );
    const reportedMkOrd = Number(mk.reported_order_count ?? mk.order_count ?? 0);
    const recDelta = Number(mk.reconciled_delta || 0);
    const attributedHtml = mkLiveOrders.length
      ? `<span>付款订单核对：<strong>${mkLiveOrders.length} 单 / ¥${Number(mk.reconciled_direct_gmv || 0).toFixed(0)}</strong>${
          recDelta > 0 ? ` <span class="tag tag-green">补漏 +${recDelta} 单（原报 ${reportedMkOrd} 单）</span>` : ""
        }${
          spilloverCount > 0 ? ` <span class="tag tag-spillover">含弹窗/非直播渠道 ${spilloverCount} 单</span>` : ""
        }</span>`
      : recDelta > 0
      ? `<span class="tag tag-green">已按购物袋明细校正（原报 ${reportedMkOrd} 单 → ${mk.order_count || 0} 单）</span>`
      : "";
    $("mkCalcBar").innerHTML = `
      <span>APP 转化率：<strong>${mkCvr}</strong></span>
      <span>APP 合计流水：<strong>¥${((mk.direct_gmv || 0) + (mk.tail_gmv || 0)).toFixed(0)}</strong></span>
      ${attributedHtml}
      ${refundAlertBadge(mk.refund_alert, mk.refund_rate, mk.refund_count || 0, "MK ")}
    `;
    $("mkNurtureStrip").innerHTML = `
      ${mkTwinNote ? `<span style="width:100%;color:#0f766e;font-weight:600;">🔗 ${esc(mkTwinNote)}</span>` : ""}
      <span>出勤率: <b>${esc(mk.attend_rate || "-")}</b></span>
      <span>完看率: <b>${esc(mk.finish_rate || "-")}</b></span>
      <span>整体完看: <b>${esc(mk.overall_finish_rate || "-")}</b></span>
      <span>回放: <b>${mk.replay_count || 0}</b></span>
      <span>讨论: <b>${mk.discuss_count || 0}</b></span>
      <span>提问: <b>${mk.question_count || 0}</b></span>
      <span>笔记: <b>${mk.note_count || 0}</b></span>
      <span>总结提交: <b>${mk.summary_count || 0} (${esc(mk.summary_rate || "-")})</b></span>
    `;

    $("productsCountBadge").textContent = `${prods.length} 个品`;
    $("productsTableBody").innerHTML = prods.length
      ? prods
          .map((p) => {
            const isLiveGoods = p.platform === "mk" && String(p.shop_name || "").includes("直播带货");
            const platTag = isLiveGoods
              ? `<span class="tag tag-green">MK 直播带货</span>`
              : p.platform === "mk"
              ? `<span class="tag tag-green">MK APP</span>`
              : `<span class="tag tag-blue">视频号</span>`;
            return `<tr>
              <td>${platTag}</td>
              <td><strong>${esc(p.spu_name)}</strong>${p.shop_name ? `<div class="muted">${esc(p.shop_name)}</div>` : ""}</td>
              <td>¥${Number(p.price || 0).toFixed(0)}</td>
              <td>${p.exposure_count || 0}</td>
              <td>${p.click_count || 0}</td>
              <td><strong>${p.pay_order_count || 0}</strong></td>
              <td><strong>¥${Number(p.gmv || 0).toFixed(0)}</strong></td>
              <td>${p.explain_start_at ? `<span class="tag tag-orange">🎙️ ${esc(p.explain_start_at.slice(11, 19))}</span>` : "-"}</td>
            </tr>`;
          })
          .join("")
      : `<tr><td colspan="8" class="muted" style="text-align:center;">暂无商品明细</td></tr>`;

    const tailOrders = Number(s.tail_order_count || 0);
    const storedTailRate = Number(s.tail_conv_rate || 0);
    const depOrders = isNurture ? Number(mk.order_count || 0) : Number(ch.order_count || 0) + Number(mk.order_count || 0);
    const effTailRate = storedTailRate > 0 ? storedTailRate : depOrders > 0 && tailOrders > 0 ? tailOrders / depOrders : 0;
    const campOrders = Number(s.camp_tail_orders || 0);
    const campGmv = Number(s.camp_tail_gmv || 0);
    const tailGmvVal = Number(mk.tail_gmv || 0);
    const liveSumGmv = (isNurture ? 0 : Number(ch.gmv || 0)) + Number(mk.direct_gmv || 0) + tailGmvVal + campGmv;
    const effTotalGmv = Number(s.total_conv_gmv || 0) > 0 ? Number(s.total_conv_gmv) : liveSumGmv;
    if ($("proConvGrid")) {
      $("proConvGrid").innerHTML = [
        statCell("尾款量(单)", tailOrders),
        statCell("尾款流水", `¥${tailGmvVal.toLocaleString("zh-CN", { maximumFractionDigits: 0 })}`),
        statCell("尾款转化率", effTailRate > 0 ? (effTailRate * 100).toFixed(1) + "%" : "-"),
        statCell("训练营长尾", `${campOrders}单 / ¥${campGmv.toLocaleString("zh-CN", { maximumFractionDigits: 0 })}`),
        statCell("顾问添加数", s.advisor_adds || 0),
        statCell("转化流水合计", `¥${effTotalGmv.toLocaleString("zh-CN", { maximumFractionDigits: 0 })}`),
      ].join("");
      $("proConvCalcBar").innerHTML = s.refund_reason
        ? `<span class="tag tag-red">退费原因备注：${esc(s.refund_reason)}</span>`
        : `<span class="muted">转化流水合计 = 直播流水 + 尾款 + 训练营长尾（导入《专业课直播汇总表》后自动更新）</span>`;
    }

    $("sessionMetaGrid").innerHTML = [
      statCell("讲师", s.speaker || "-"),
      statCell("主持人", normalizeHost(s.host) || "-"),
      statCell("运营/场控", s.ops || "-"),
      statCell("目标单数", s.order_target || "-"),
      statCell("课程单价", s.course_price ? `¥${s.course_price}` : "-"),
      statCell("内容策略", s.content_strategy || "-"),
      statCell("场次形式", s.live_form || "-"),
      statCell("备注", s.notes || "-"),
    ].join("");

    state.renderedTabs.add("overview");
    if (state.activeDetailTab && state.activeDetailTab !== "overview") {
      ensureTabRendered(state.activeDetailTab, full, sid);
    }
  }

  function renderTimelineTab(full) {
    const al = full.aligned || { curves: { channels: [], mk: [] }, deal_peaks: [], commodity_events: [] };
    const isMeasured = Boolean(al.latency_measured);
    $("latencyStatusBadge").textContent = isMeasured ? "✅ 已实测校准" : "⚠️ 未实测初值";
    $("latencyStatusBadge").className = isMeasured ? "tag tag-green" : "tag tag-amber";
    $("lagHintBox").className = `lag-hint ${isMeasured ? "measured" : "unmeasured"}`;
    $("lagHintBox").textContent = al.empirical_lag_hint || `视频号延迟 ${al.channels_delay_sec ?? 15}s / MK 延迟 ${al.mk_delay_sec ?? 45}s`;

    const chPts = (al.curves && al.curves.channels) || [];
    const mkPts = (al.curves && al.curves.mk) || [];
    const peaks = al.deal_peaks || [];
    const commEvs = al.commodity_events || [];
    const commStrip = $("commodityEventsStrip");

    if (commEvs.length) {
      commStrip.classList.remove("hidden");
      commStrip.innerHTML = commEvs
        .map((ev) => `<span class="orange-chip">${ev.kind === "start_explain" ? "🎙️" : "📦"} ${esc(ev.studio_time)} ${esc(ev.label)}</span>`)
        .join("");
    } else {
      commStrip.classList.add("hidden");
      commStrip.innerHTML = "";
    }

    const chartEl = $("timelineChart");
    if (!chPts.length && !mkPts.length && !peaks.length && !commEvs.length) {
      chartEl.innerHTML = `<div class="muted" style="padding:36px;text-align:center;">本场暂无曲线、商品讲解节点或带时间订单点。</div>`;
    } else {
      const toEpoch = (s) => {
        if (!s) return null;
        const d = new Date(s.replace(" ", "T"));
        return Number.isNaN(d.getTime()) ? null : d.getTime();
      };
      const allTimes = [];
      chPts.forEach((p) => { const t = toEpoch(p.studio_full || p.recorded_at); if (t) allTimes.push(t); });
      mkPts.forEach((p) => { const t = toEpoch(p.studio_full || p.recorded_at); if (t) allTimes.push(t); });
      peaks.forEach((p) => { const t = toEpoch(p.studio_trigger_iso); if (t) allTimes.push(t); });
      commEvs.forEach((e) => { const t = toEpoch(e.studio_full || e.recorded_at); if (t) allTimes.push(t); });
      const minT = Math.min(...allTimes);
      const maxT = Math.max(...allTimes, minT + 60000);
      const maxY = Math.max(10, ...chPts.map((p) => p.online_count || 0), ...mkPts.map((p) => p.online_count || 0));
      const W = 800, H = 256, padL = 44, padR = 20, padT = 42, padB = 30;
      const xOf = (t) => padL + ((t - minT) / (maxT - minT)) * (W - padL - padR);
      const yOf = (v) => padT + (1 - v / maxY) * (H - padT - padB);
      const buildSeries = (pts) => {
        const coords = [];
        for (const p of pts) {
          const t = toEpoch(p.studio_full || p.recorded_at);
          if (!t) continue;
          coords.push({
            x: xOf(t),
            y: yOf(p.online_count || 0),
            v: Number(p.online_count || 0),
            labelTime: (p.studio_time || (p.recorded_at || "").slice(11, 16) || "").slice(0, 5),
          });
        }
        if (!coords.length) return { line: "", area: "", peak: null };
        const line = coords
          .map((c, i) => `${i === 0 ? "M" : "L"}${c.x.toFixed(1)},${c.y.toFixed(1)}`)
          .join(" ");
        const baseY = (H - padB).toFixed(1);
        const area =
          coords.length >= 2
            ? `${line} L${coords[coords.length - 1].x.toFixed(1)},${baseY} L${coords[0].x.toFixed(1)},${baseY} Z`
            : "";
        let peak = coords[0];
        for (const c of coords) {
          if (c.v > peak.v) peak = c;
        }
        return { line, area, peak: peak && peak.v > 0 ? peak : null };
      };
      const chSer = buildSeries(chPts);
      const mkSer = buildSeries(mkPts);
      const peakHeaderLabels = [];
      if (chSer.peak) {
        peakHeaderLabels.push(
          `<circle cx="${padL + 6}" cy="15" r="3.5" fill="#2563eb"/><text x="${padL + 14}" y="18.5" fill="#1d4ed8" font-size="10.5" font-weight="700">视频号峰值 ${chSer.peak.v}人 (${esc(chSer.peak.labelTime)})</text>`
        );
      }
      if (mkSer.peak) {
        const mkX = chSer.peak ? padL + 195 : padL + 6;
        peakHeaderLabels.push(
          `<circle cx="${mkX}" cy="15" r="3.5" fill="#059669"/><text x="${mkX + 8}" y="18.5" fill="#047857" font-size="10.5" font-weight="700">MK峰值 ${mkSer.peak.v}人 (${esc(mkSer.peak.labelTime)})</text>`
        );
      }
      const renderPeakDot = (ser, color) => {
        if (!ser || !ser.peak) return "";
        const c = ser.peak;
        return `<circle cx="${c.x.toFixed(1)}" cy="${c.y.toFixed(1)}" r="4" fill="${color}" stroke="#fff" stroke-width="1.6"/>`;
      };
      const midYVal = Math.round(maxY / 2);
      const midYPos = yOf(midYVal).toFixed(1);
      const commPins = commEvs
        .map((ev, idx) => {
          const t = toEpoch(ev.studio_full || ev.recorded_at);
          if (!t) return "";
          const x = xOf(t).toFixed(1);
          const yBadge = padT + 22 + (idx % 2) * 16;
          return `<line x1="${x}" y1="${padT}" x2="${x}" y2="${H - padB}" stroke="#ea580c" stroke-width="1.6" stroke-dasharray="2,3" opacity="0.85"/>
            <rect x="${Number(x) - 14}" y="${yBadge - 9}" width="28" height="14" rx="4" fill="#ea580c"/>
            <text x="${x}" y="${yBadge + 1}" text-anchor="middle" fill="#fff" font-size="8.5" font-weight="700">${ev.kind === "start_explain" ? "开讲" : "上架"}</text>`;
        })
        .join("");
      const peakPins = peaks
        .map((pk) => {
          const t = toEpoch(pk.studio_trigger_iso);
          if (!t) return "";
          const x = xOf(t).toFixed(1);
          return `<line x1="${x}" y1="${padT}" x2="${x}" y2="${H - padB}" stroke="#dc2626" stroke-width="2" stroke-dasharray="4,3"/>
            <circle cx="${x}" cy="${padT + 6}" r="7" fill="#dc2626"/>
            <text x="${x}" y="${padT + 9.5}" text-anchor="middle" fill="#fff" font-size="9" font-weight="700">${pk.order_count}</text>`;
        })
        .join("");
      const fmtTick = (ms) => new Date(ms).toTimeString().slice(0, 5);
      const xTicks = [0, 0.25, 0.5, 0.75, 1]
        .map((r) => `<text x="${(padL + r * (W - padL - padR)).toFixed(1)}" y="${H - 8}" text-anchor="middle" fill="#64748b" font-size="10">${fmtTick(minT + (maxT - minT) * r)}</text>`)
        .join("");

      chartEl.innerHTML = `<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;background:#f8fafc;border-radius:9px;border:1px solid #e2e8f0;">
        ${peakHeaderLabels.join("")}
        <line x1="${padL}" y1="${padT}" x2="${W - padR}" y2="${padT}" stroke="#e2e8f0" stroke-dasharray="2,3"/>
        <line x1="${padL}" y1="${midYPos}" x2="${W - padR}" y2="${midYPos}" stroke="#e2e8f0" stroke-dasharray="2,3"/>
        <line x1="${padL}" y1="${H - padB}" x2="${W - padR}" y2="${H - padB}" stroke="#cbd5e1"/>
        <line x1="${padL}" y1="${padT}" x2="${padL}" y2="${H - padB}" stroke="#cbd5e1"/>
        <text x="6" y="${padT + 8}" fill="#64748b" font-size="10">${maxY}</text>
        <text x="6" y="${Number(midYPos) + 3}" fill="#94a3b8" font-size="9.5">${midYVal}</text>
        <text x="6" y="${H - padB}" fill="#64748b" font-size="10">0</text>
        ${xTicks}
        ${chSer.area ? `<path d="${chSer.area}" fill="#2563eb" opacity="0.08"/>` : ""}
        ${mkSer.area ? `<path d="${mkSer.area}" fill="#059669" opacity="0.11"/>` : ""}
        ${commPins}
        ${chSer.line ? `<path d="${chSer.line}" fill="none" stroke="#2563eb" stroke-width="2.2" stroke-linejoin="round"/>` : ""}
        ${mkSer.line ? `<path d="${mkSer.line}" fill="none" stroke="#059669" stroke-width="2.2" stroke-linejoin="round"/>` : ""}
        ${peakPins}
        ${renderPeakDot(chSer, "#2563eb")}
        ${renderPeakDot(mkSer, "#059669")}
      </svg>`;
    }

    $("dealPeaksList").innerHTML = peaks.length
      ? peaks
          .map((pk) => {
            const quotes = (pk.transcript_excerpt || [])
              .slice(0, 8)
              .map((q) => `<div class="quote-line"><code>${esc((q.wall_time || "").slice(11, 19))}${q.estimated ? "(估)" : ""}</code> <b>${esc(q.speaker || "发言")}:</b> ${esc(q.text)}</div>`)
              .join("");
            return `<div class="peak-card">
              <div class="peak-head">
                <strong>第 ${pk.peak_index} 波出单高峰 · 下单 ${esc(pk.order_time_range)} → 校准演播室触发 ${esc(pk.studio_trigger_range)}</strong>
                <div><span class="tag tag-red">${pk.order_count} 单 / ¥${pk.gmv}</span> <span class="tag">${esc((pk.platforms || []).join("+"))}</span></div>
              </div>
              <div class="muted">商品：${esc((pk.products || []).join(" / ") || "-")} · 渠道：${esc((pk.channels || []).join(" / ") || "-")}</div>
              ${
                quotes ||
                (pk.post_content_pitch_note
                  ? `<div class="quote-line" style="background:#fffbeb;border:1px solid #fcd34d;color:#92400e;">${esc(pk.post_content_pitch_note)}</div>`
                  : `<div class="muted" style="margin-top:6px;">该时间窗口暂未匹配到逐字稿。</div>`)
              }
            </div>`;
          })
          .join("")
      : `<div class="muted">本场暂无时间轴出单高峰记录。</div>`;
  }

  function renderReviewTab(full) {
    const revs = full.reviews || [];
    if (!revs.length) {
      $("reviewDealPoints").textContent = "本场暂未生成复盘摘要。";
      $("reviewFullMarkdown").textContent = "本场暂未生成完整复盘报告。";
      $("reviewEngineBadge").textContent = "未生成";
      $("complianceList").innerHTML = `<div class="muted">暂无合规扫描结果。</div>`;
      $("nextActionsList").innerHTML = "";
      return;
    }
    const latest = revs[0];
    $("reviewDealPoints").textContent = latest.deal_points_text || "（无摘要）";
    $("reviewFullMarkdown").textContent = latest.full_markdown || "（无正文）";
    $("reviewEngineBadge").textContent = `${latest.engine} · ${latest.model_name} · ${latest.created_at}`;
    const comp = latest.compliance || [];
    $("complianceList").innerHTML = comp.length
      ? comp.map((c) => `<div class="compliance-item"><b>[${esc(c.severity || "medium").toUpperCase()}] ${esc(c.category)}</b> (${esc(c.wall_time)})<br/>原话：${esc(c.quote)}<br/>建议：${esc(c.advice)}</div>`).join("")
      : `<div class="banner-green" style="margin:0;">未发现高危合规表述。</div>`;
    $("nextActionsList").innerHTML = (latest.next_actions || []).map((a) => `<li>${esc(a)}</li>`).join("");
  }

  function renderMaterialsTab(full, sid) {
    const od = full.orders || [];
    $("ordersMetaBadge").textContent = `${od.length} 笔订单`;
    $("ordersList").innerHTML = od.length
      ? od
          .map((o) => {
            const isSpill = String(o.channel_name || "").includes("同品直播归因");
            return `<div class="row-item ${isSpill ? "order-spillover" : ""}"><b>${esc(o.order_time)}</b> · <span class="tag ${
              o.platform === "mk" ? "tag-green" : "tag-blue"
            }">${esc(o.platform)}</span> ${isSpill ? `<span class="tag tag-spillover">同品直播归因</span>` : ""} · <b>¥${o.amount}</b> (${esc(
              o.pay_status
            )})<br/><span class="muted">${esc(o.product_name)} · ${esc(o.channel_name)} · ${esc(o.order_no)}</span></div>`;
          })
          .join("")
      : `<div class="muted">暂无订单下单明细。</div>`;

    if (!state.meta.include_transcripts) {
      $("transcriptMetaBadge").textContent = "精简版未包含全文";
      $("transcriptList").innerHTML = `<div class="muted">当前分享包为精简数据版，未包含全文逐字稿。</div>`;
      return;
    }
    if (!state.transcripts) {
      $("transcriptMetaBadge").textContent = state.transcriptsError ? "加载失败" : "解密中...";
      $("transcriptList").innerHTML = state.transcriptsError
        ? `<div class="muted">逐字稿解密失败：${esc(state.transcriptsError)}</div>`
        : `<div class="muted">正在本地浏览器解密逐字稿数据包，请稍候 1~2 秒...</div>`;
      loadTranscriptsInBackground();
      return;
    }

    const rawTuples = state.transcripts[String(sid)] || [];
    const tr = rawTuples.map((t) => ({ seq: t[0], speaker: t[1], wall_time: t[2], estimated: t[3], text: t[4] }));
    const hasExact = tr.some((x) => !x.estimated && x.wall_time);
    $("transcriptMetaBadge").textContent = tr.length ? `${tr.length} 段 (${hasExact ? "精确时间戳" : "对话稿"})` : "暂无逐字稿";

    const renderTr = (q = "") => {
      const kw = q.trim().toLowerCase();
      const list = kw ? tr.filter((x) => (x.text || "").toLowerCase().includes(kw) || (x.speaker || "").toLowerCase().includes(kw)) : tr;
      const hi = (txt) => {
        const safe = esc(txt);
        if (!kw) return safe;
        const re = new RegExp(esc(kw).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi");
        return safe.replace(re, (m) => `<mark>${m}</mark>`);
      };
      $("transcriptList").innerHTML = list.length
        ? list
            .slice(0, 500)
            .map((x) => `<div class="row-item"><code>${esc((x.wall_time || "").slice(11, 19) || "#" + x.seq)}${x.estimated ? "(估)" : ""}</code> <b>${hi(x.speaker)}</b>：${hi(x.text)}</div>`)
            .join("")
        : `<div class="muted">暂无匹配的逐字稿内容。</div>`;
    };
    renderTr($("transcriptSearch").value);
    $("transcriptSearch").oninput = (e) => renderTr(e.target.value);
  }

  // ---------------- Dynamic Client-Side Analytics & Personal Monthly Summary ----------------

  function classifyBucket(s) {
    const bl = s.business_line || "pro_course";
    if (bl === "pro_course") return ["pro_course", "专业课 / 训练营"];
    if (bl === "group_supervision") return ["group_supervision", "团督（团体督导）"];
    if (bl === "platform_live") return ["platform_live", "平台直播"];
    if (bl === "nurture") {
      const txt = `${s.title || ""} ${s.course_name || ""} ${s.notes || ""}`;
      if (/(观摩|连续咨询|单次咨询|成长团体|亚隆|咨询现场|解梦)/.test(txt)) {
        return ["nurture_observation", "咨询观摩"];
      }
      return ["nurture_supervision", "大咖督导"];
    }
    return [bl, bl];
  }

  function effectiveGmvOf(s) {
    if (Number(s.effective_total_gmv || 0) > 0) return Number(s.effective_total_gmv);
    if (Number(s.total_conv_gmv || 0) > 0) return Number(s.total_conv_gmv);
    return Number(s.ch_gmv || 0) + Number(s.mk_direct_gmv || 0) + Number(s.mk_tail_gmv || 0) + Number(s.camp_tail_gmv || 0);
  }

  function renderAnalytics() {
    let sessions = (state.sessions || []).filter((s) => matchMonthHost(s, state.analyticsMonth, state.analyticsHost));
    if (state.analyticsBline) {
      sessions = sessions.filter((s) => s.business_line === state.analyticsBline);
    }

    const bySpk = {};
    const byTopic = {};
    const alerts = [];
    let grandGmv = 0, grandTailGmv = 0, grandCampGmv = 0, grandTail = 0, grandCamp = 0;

    sessions.forEach((s) => {
      const watch = Number(s.mk_watch || 0) + Number(s.ch_watch || 0);
      const maxOn = Math.max(Number(s.mk_max_online || 0), Number(s.ch_max_online || 0));
      const orders = Number(s.mk_orders || 0) + Number(s.ch_orders || 0);
      const tailO = Number(s.tail_order_count || 0);
      const campO = Number(s.camp_tail_orders || 0);
      const tailG = Number(s.mk_tail_gmv || 0);
      const campG = Number(s.camp_tail_gmv || 0);
      const gmv = effectiveGmvOf(s);
      const refunds = Number(s.mk_refunds || 0) + Number(s.ch_refunds || 0);
      const fin = parsePct(s.mk_finish_rate) || parsePct(s.mk_overall_finish_rate);
      const discuss = Number(s.mk_discuss || 0);
      grandGmv += gmv;
      grandTailGmv += tailG;
      grandCampGmv += campG;
      grandTail += tailO;
      grandCamp += campO;

      if (s.ch_refund_alert === "red" || s.ch_refund_alert === "yellow" || s.mk_refund_alert === "red" || s.mk_refund_alert === "yellow") {
        alerts.push({
          id: s.id, date_str: s.date_str, host: normalizeHost(s.host), speaker: s.speaker, title: s.title, business_line: s.business_line,
          ch_orders: s.ch_orders || 0, ch_refunds: s.ch_refunds || 0,
          ch_refund_rate: s.ch_refund_rate || 0, ch_refund_alert: s.ch_refund_alert,
          mk_orders: s.mk_orders || 0, mk_refunds: s.mk_refunds || 0,
          mk_refund_rate: s.mk_refund_rate || 0, mk_refund_alert: s.mk_refund_alert,
          refund_reason: s.refund_reason || "", products: s.product_names || s.course_name || "",
        });
      }

      let spk = String(s.speaker || "").trim();
      if (!spk || /^\d+(?:\.\d+)?$/.test(spk)) spk = "未标注讲师";
      if (!bySpk[spk]) {
        bySpk[spk] = { speaker: spk, sessions: 0, with_transcript: 0, total_watch: 0, max_online_peak: 0, avg_online_sum: 0, fins: [], total_orders: 0, total_tail_orders: 0, total_tail_gmv: 0, total_gmv: 0, total_refunds: 0, products: new Set() };
      }
      const sp = bySpk[spk];
      sp.sessions += 1;
      if ((s.transcript_count || 0) > 0) sp.with_transcript += 1;
      sp.total_watch += watch;
      sp.max_online_peak = Math.max(sp.max_online_peak, maxOn);
      sp.avg_online_sum += maxOn;
      if (fin > 0) sp.fins.push(fin);
      sp.total_orders += orders;
      sp.total_tail_orders += tailO;
      sp.total_tail_gmv += tailG;
      sp.total_gmv += gmv;
      sp.total_refunds += refunds;
      if (s.product_names) String(s.product_names).split(" | ").forEach((p) => p.trim() && sp.products.add(p.trim().slice(0, 30)));

      let tags = String(s.tags || "").replace(/，/g, ",").split(",").map((t) => t.trim().replace(/^#/, "")).filter(Boolean);
      if (!tags.length) {
        const ts = s.title || "";
        ["青少年", "厌学", "家庭治疗", "精神分析", "心理动力学", "CBT", "短焦", "催眠", "人本", "叙事", "创伤", "伴侣", "抑郁", "焦虑", "伦理"].forEach((kw) => {
          if (ts.includes(kw)) tags.push(kw);
        });
      }
      if (!tags.length) tags = [s.content_strategy || "其他议题"];
      tags.slice(0, 3).forEach((tg) => {
        if (!byTopic[tg]) byTopic[tg] = { topic: tg, sessions: 0, total_watch: 0, max_online_peak: 0, fins: [], total_discuss: 0, total_orders: 0, total_tail_orders: 0, total_gmv: 0 };
        const tp = byTopic[tg];
        tp.sessions += 1;
        tp.total_watch += watch;
        tp.max_online_peak = Math.max(tp.max_online_peak, maxOn);
        if (fin > 0) tp.fins.push(fin);
        tp.total_discuss += discuss;
        tp.total_orders += orders;
        tp.total_tail_orders += tailO;
        tp.total_gmv += gmv;
      });
    });

    const spks = Object.values(bySpk)
      .map((sp) => ({
        ...sp,
        avg_watch: Math.round(sp.total_watch / Math.max(1, sp.sessions)),
        avg_max_online: Math.round(sp.avg_online_sum / Math.max(1, sp.sessions)),
        avg_finish_rate: sp.fins.length ? Number((sp.fins.reduce((a, b) => a + b, 0) / sp.fins.length).toFixed(1)) : 0,
        products: Array.from(sp.products).slice(0, 4),
      }))
      .sort((a, b) => b.total_gmv - a.total_gmv || b.avg_max_online - a.avg_max_online || b.avg_watch - a.avg_watch);

    const topics = Object.values(byTopic)
      .map((tp) => ({
        ...tp,
        avg_watch: Math.round(tp.total_watch / Math.max(1, tp.sessions)),
        avg_finish_rate: tp.fins.length ? Number((tp.fins.reduce((a, b) => a + b, 0) / tp.fins.length).toFixed(1)) : 0,
        avg_discuss: Math.round(tp.total_discuss / Math.max(1, tp.sessions)),
      }))
      .sort((a, b) => b.total_gmv - a.total_gmv || b.avg_watch - a.avg_watch);

    alerts.sort((a, b) => Math.max(b.ch_refund_rate, b.mk_refund_rate) - Math.max(a.ch_refund_rate, a.mk_refund_rate));

    $("analyticsKpiGrid").innerHTML = `
      <div class="kpi-box"><div class="kpi-label">统计场次总数</div><div class="kpi-val">${sessions.length}</div></div>
      <div class="kpi-box"><div class="kpi-label">真实转化流水合计</div><div class="kpi-val">¥${grandGmv.toLocaleString("zh-CN", { maximumFractionDigits: 0 })}</div></div>
      <div class="kpi-box"><div class="kpi-label">尾款流水 / 训练营长尾</div><div class="kpi-val" style="font-size:16px;">¥${grandTailGmv.toLocaleString("zh-CN", { maximumFractionDigits: 0 })} / ¥${grandCampGmv.toLocaleString("zh-CN", { maximumFractionDigits: 0 })}</div></div>
      <div class="kpi-box ${alerts.length ? "kpi-danger" : ""}"><div class="kpi-label">退单率红黄灯预警</div><div class="kpi-val">${alerts.length}</div></div>
    `;

    $("anPane-speakers").innerHTML = spks.length
      ? `<table class="data-table"><thead><tr><th>讲师</th><th>场次</th><th>均场观</th><th>峰值在线</th><th>均完看率</th><th>订金单</th><th>尾款量</th><th>尾款流水(¥)</th><th>真实流水(¥)</th><th>总退款</th><th>常带商品（品）</th></tr></thead><tbody>${spks
          .map(
            (r) => `<tr><td><strong>${esc(r.speaker)}</strong></td><td>${r.sessions}</td><td>${r.avg_watch}</td><td><strong>${r.max_online_peak}</strong></td><td>${r.avg_finish_rate ? r.avg_finish_rate + "%" : "-"}</td><td>${r.total_orders}</td><td>${r.total_tail_orders || 0}</td><td>¥${Number(r.total_tail_gmv || 0).toLocaleString("zh-CN", { maximumFractionDigits: 0 })}</td><td><strong>¥${Number(r.total_gmv || 0).toLocaleString("zh-CN", { maximumFractionDigits: 0 })}</strong></td><td>${r.total_refunds > 0 ? `<span class="tag tag-red">${r.total_refunds}</span>` : "0"}</td><td class="muted">${esc((r.products || []).join(" / ") || "-")}</td></tr>`
          )
          .join("")}</tbody></table>`
      : `<div class="muted" style="padding:18px;">当前筛选范围内暂无讲师对比数据。</div>`;

    $("anPane-refunds").innerHTML = alerts.length
      ? `<table class="data-table"><thead><tr><th>日期</th><th>主持人</th><th>讲师</th><th>直播主题（点击跳转）</th><th>业务线</th><th>视频号成交/退款</th><th>MK APP 成交/退款</th><th>退费原因 / 商品</th></tr></thead><tbody>${alerts
          .map((a) => {
            const bm = BLINE_META[a.business_line] || { label: a.business_line, cls: "" };
            return `<tr class="clickable-row" data-jump-sid="${a.id}"><td>${esc(a.date_str)}</td><td>${hostBadgeHtml(a.host) || "-"}</td><td><strong>${esc(a.speaker || "-")}</strong></td><td>${esc(a.title)}</td><td><span class="tag ${bm.cls}">${bm.label}</span></td><td>${a.ch_orders || 0}单 / ${refundAlertBadge(a.ch_refund_alert, a.ch_refund_rate, a.ch_refunds || 0)}</td><td>${a.mk_orders || 0}单 / ${refundAlertBadge(a.mk_refund_alert, a.mk_refund_rate, a.mk_refunds || 0)}</td><td class="muted">${a.refund_reason ? `<strong style="color:#b91c1c;">${esc(a.refund_reason)}</strong>` : esc(a.products || "-")}</td></tr>`;
          })
          .join("")}</tbody></table>`
      : `<div class="banner-green">当前筛选范围内暂无高退单预警场次。</div>`;

    $("anPane-refunds").querySelectorAll("[data-jump-sid]").forEach((tr) => {
      tr.addEventListener("click", () => {
        $("modalAnalytics").classList.add("hidden");
        selectSession(Number(tr.dataset.jumpSid));
      });
    });

    $("anPane-topics").innerHTML = topics.length
      ? `<table class="data-table"><thead><tr><th>议题 / 流派标签</th><th>场次</th><th>均场观</th><th>峰值在线</th><th>均完看率</th><th>均讨论</th><th>订金单</th><th>尾款量</th><th>真实流水(¥)</th></tr></thead><tbody>${topics
          .map(
            (t) => `<tr><td><strong>${esc(t.topic)}</strong></td><td>${t.sessions}</td><td>${t.avg_watch}</td><td><strong>${t.max_online_peak}</strong></td><td>${t.avg_finish_rate ? t.avg_finish_rate + "%" : "-"}</td><td>${t.avg_discuss}</td><td>${t.total_orders}</td><td>${t.total_tail_orders || 0}</td><td><strong>¥${Number(t.total_gmv || 0).toLocaleString("zh-CN", { maximumFractionDigits: 0 })}</strong></td></tr>`
          )
          .join("")}</tbody></table>`
      : `<div class="muted" style="padding:18px;">当前筛选范围内暂无议题标签统计数据。</div>`;

    if (state.analyticsTab === "monthly") renderMonthlySummary();
  }

  function renderMonthlySummary() {
    const wrap = $("anPane-monthly");
    if (!wrap) return;
    let sessions = (state.sessions || []).filter((s) => matchMonthHost(s, state.analyticsMonth, state.analyticsHost));
    if (state.monthlyOnlyWithData) sessions = sessions.filter(sessionHasData);

    const order = [
      ["pro_course", "专业课 / 训练营"],
      ["group_supervision", "团督（团体督导）"],
      ["nurture_supervision", "大咖督导"],
      ["nurture_observation", "咨询观摩"],
      ["platform_live", "平台直播"],
    ];
    const mkB = (k, lbl) => ({ key: k, label: lbl, sessions: 0, aired_sessions: 0, ch_watch: 0, mk_watch: 0, total_watch: 0, durNum: 0, durDen: 0, fins: [], deposit_orders: 0, tail_orders: 0, tail_gmv: 0, camp_tail_orders: 0, camp_tail_gmv: 0, refund_count: 0, total_conv_gmv: 0 });
    const buckets = {};
    order.forEach(([k, lbl]) => (buckets[k] = mkB(k, lbl)));
    const grand = mkB("total", "全业务线合计");
    const items = [];
    const refundNotes = [];

    sessions.forEach((s) => {
      const [bk, blbl] = classifyBucket(s);
      if (!buckets[bk]) buckets[bk] = mkB(bk, blbl);
      const chW = Number(s.ch_watch || 0), mkW = Number(s.mk_watch || 0), totW = chW + mkW;
      const depO = Number(s.ch_orders || 0) + Number(s.mk_orders || 0);
      const tailO = Number(s.tail_order_count || 0), tailG = Number(s.mk_tail_gmv || 0);
      const campO = Number(s.camp_tail_orders || 0), campG = Number(s.camp_tail_gmv || 0);
      const refC = Number(s.ch_refunds || 0) + Number(s.mk_refunds || 0);
      const totG = effectiveGmvOf(s);
      const aired = sessionHasData(s) || totG > 0;
      const chSec = Number(s.ch_avg_watch_sec || 0) || parseDurSec(s.ch_avg_watch);
      const mkSec = Number(s.mk_avg_watch_sec || 0) || parseDurSec(s.mk_avg_watch);
      const fin = parsePct(s.mk_finish_rate) || parsePct(s.mk_overall_finish_rate);

      items.push({ id: s.id, date_str: s.date_str || "", start_time: s.start_time || "", bucket: blbl, speaker: s.speaker || "", title: s.title || "", total_watch: totW, deposit_orders: depO, tail_orders: tailO, tail_gmv: tailG, camp_tail_orders: campO, camp_tail_gmv: campG, refund_count: refC, total_conv_gmv: totG });
      if (s.refund_reason) refundNotes.push(`- \`${s.date_str}\` **${s.title}**（退${refC}单）：${s.refund_reason}`);

      [buckets[bk], grand].forEach((b) => {
        b.sessions += 1;
        if (aired) b.aired_sessions += 1;
        b.ch_watch += chW; b.mk_watch += mkW; b.total_watch += totW;
        if (chSec > 0) { const w = chW > 0 ? chW : 1; b.durNum += chSec * w; b.durDen += w; }
        if (mkSec > 0) { const w = mkW > 0 ? mkW : 1; b.durNum += mkSec * w; b.durDen += w; }
        if (fin > 0) b.fins.push(fin);
        b.deposit_orders += depO; b.tail_orders += tailO; b.tail_gmv += tailG; b.camp_tail_orders += campO; b.camp_tail_gmv += campG;
        b.refund_count += refC; b.total_conv_gmv += totG;
      });
    });

    const finB = (b) => ({
      ...b,
      avg_watch_text: fmtSecCn(b.durDen > 0 ? b.durNum / b.durDen : 0),
      avg_finish_rate: b.fins.length ? Number((b.fins.reduce((a, c) => a + c, 0) / b.fins.length).toFixed(1)) : 0,
      tail_conv_rate: b.deposit_orders > 0 && b.tail_orders > 0 ? b.tail_orders / b.deposit_orders : 0,
    });
    const bucketRows = order.map(([k]) => finB(buckets[k])).filter((b) => b.sessions > 0);
    const tot = finB(grand);
    const monthLbl = state.analyticsMonth === "__recent__" ? "近两月" : state.analyticsMonth || "全部月份";
    const hostLbl = state.analyticsHost === "__empty__" ? "未标注主持人" : normalizeHost(state.analyticsHost) || "全部主持人";

    const mdLines = [
      `## ${monthLbl} · ${hostLbl} 直播复盘月度汇总`,
      "",
      `- **统计范围**：${monthLbl} ｜ 主持人：${hostLbl} ｜ 共 **${tot.sessions} 场**（已播有数据 ${tot.aired_sessions} 场）`,
      `- **总观看人次**：**${tot.total_watch.toLocaleString()}**（视频号 ${tot.ch_watch.toLocaleString()} + MK APP ${tot.mk_watch.toLocaleString()}） ｜ **加权人均停留**：${tot.avg_watch_text} ｜ **平均完看率**：${tot.avg_finish_rate ? tot.avg_finish_rate + "%" : "-"}`,
      `- **核心转化与流水**：直播订金/当场单 **${tot.deposit_orders} 单** ｜ 尾款 **${tot.tail_orders} 单 / ¥${Math.round(tot.tail_gmv).toLocaleString()}**（尾款率 ${(tot.tail_conv_rate * 100).toFixed(1)}%） ｜ 训练营长尾 **${tot.camp_tail_orders} 单 / ¥${Math.round(tot.camp_tail_gmv).toLocaleString()}** ｜ 退单 **${tot.refund_count} 单** ｜ **真实转化流水合计：¥${Math.round(tot.total_conv_gmv).toLocaleString()}**`,
      "",
      "### 一、分业务线核心指标汇总",
      "| 业务线 | 场次(已播) | 总观看(视+MK) | 人均停留 | 完看率 | 订金/当场单 | 尾款量(转化率) | 尾款流水 | 训练营长尾 | 退单 | 真实转化流水 |",
      "|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|",
      ...[...bucketRows, tot].map((r) => {
        const nm = r.key === "total" ? `**${r.label}**` : r.label;
        const tailS = r.tail_orders ? `${r.tail_orders}单 (${(r.tail_conv_rate * 100).toFixed(1)}%)` : "0";
        const campS = r.camp_tail_orders || r.camp_tail_gmv ? `${r.camp_tail_orders}单 / ¥${Math.round(r.camp_tail_gmv).toLocaleString()}` : "-";
        return `| ${nm} | ${r.sessions}(${r.aired_sessions}) | ${r.total_watch.toLocaleString()} (${r.ch_watch.toLocaleString()}+${r.mk_watch.toLocaleString()}) | ${r.avg_watch_text} | ${r.avg_finish_rate ? r.avg_finish_rate + "%" : "-"} | ${r.deposit_orders} | ${tailS} | ¥${Math.round(r.tail_gmv).toLocaleString()} | ${campS} | ${r.refund_count} | ¥${Math.round(r.total_conv_gmv).toLocaleString()} |`;
      }),
    ];
    if (items.length) {
      mdLines.push("", "### 二、场次明细清单", "| 日期 | 业务线 | 讲师 | 主题 | 总观看 | 订金/当场单 | 尾款(单/¥) | 长尾(单/¥) | 退单 | 转化流水 |", "|---|---|---|---|---:|---:|---:|---:|---:|---:|");
      items.forEach((it) => {
        const tS = it.tail_orders || it.tail_gmv ? `${it.tail_orders}单/¥${Math.round(it.tail_gmv).toLocaleString()}` : "0";
        const cS = it.camp_tail_orders || it.camp_tail_gmv ? `${it.camp_tail_orders}单/¥${Math.round(it.camp_tail_gmv).toLocaleString()}` : "-";
        mdLines.push(`| ${it.date_str} ${it.start_time} | ${it.bucket} | ${it.speaker || "-"} | ${it.title} | ${it.total_watch.toLocaleString()} | ${it.deposit_orders} | ${tS} | ${cS} | ${it.refund_count} | ¥${Math.round(it.total_conv_gmv).toLocaleString()} |`);
      });
    }
    if (refundNotes.length) mdLines.push("", "### 三、退费原因与异常备注", ...refundNotes);
    const mdText = mdLines.join("\n");

    wrap.innerHTML = `
      <div class="monthly-toolbar">
        <div><strong>📝 ${esc(monthLbl)} · ${esc(hostLbl)} 个人月度复盘一键汇总</strong></div>
        <div class="inline-group">
          <label class="inline-check" style="margin:0;font-size:12px;cursor:pointer;">
            <input type="checkbox" id="chkMonthlyOnlyData" ${state.monthlyOnlyWithData ? "checked" : ""} /> 仅统计已播/有数据场次
          </label>
          <button id="btnCopyMonthlyMd" class="btn btn-primary btn-xs" type="button">📋 一键复制 Markdown（用于月度要事）</button>
        </div>
      </div>
      <div class="monthly-kpi-grid">
        <div class="kpi-box"><div class="kpi-label">场次(已播)</div><div class="kpi-val">${tot.sessions} <span style="font-size:12px;color:#64748b;">(${tot.aired_sessions})</span></div></div>
        <div class="kpi-box"><div class="kpi-label">总观看人次</div><div class="kpi-val">${tot.total_watch.toLocaleString()}</div></div>
        <div class="kpi-box"><div class="kpi-label">加权停留 / 完看率</div><div class="kpi-val" style="font-size:15px;">${esc(tot.avg_watch_text)} / ${tot.avg_finish_rate ? tot.avg_finish_rate + "%" : "-"}</div></div>
        <div class="kpi-box"><div class="kpi-label">尾款单 / 尾款流水</div><div class="kpi-val" style="font-size:16px;">${tot.tail_orders}单 / ¥${Math.round(tot.tail_gmv).toLocaleString()}</div></div>
        <div class="kpi-box"><div class="kpi-label">长尾流水 / 退单</div><div class="kpi-val" style="font-size:16px;">¥${Math.round(tot.camp_tail_gmv).toLocaleString()} / <span style="color:#dc2626;">${tot.refund_count}退</span></div></div>
        <div class="kpi-box"><div class="kpi-label">真实转化流水合计</div><div class="kpi-val" style="color:#059669;">¥${Math.round(tot.total_conv_gmv).toLocaleString()}</div></div>
      </div>
      <div class="table-wrap" style="margin-bottom:12px;">
        <table class="data-table">
          <thead><tr><th>业务线</th><th>场次(已播)</th><th>总观看(视频号+MK)</th><th>人均停留</th><th>完看率</th><th>订金/当场单</th><th>尾款量(率)</th><th>尾款流水</th><th>训练营长尾</th><th>退单</th><th>真实转化流水</th></tr></thead>
          <tbody>${[...bucketRows, tot].map((r) => {
            const st = r.key === "total" ? ' style="background:#f8fafc;font-weight:700;"' : "";
            const tailTxt = r.tail_orders ? `${r.tail_orders}单 (${(r.tail_conv_rate * 100).toFixed(1)}%)` : "0";
            const campTxt = r.camp_tail_orders || r.camp_tail_gmv ? `${r.camp_tail_orders}单 / ¥${Math.round(r.camp_tail_gmv).toLocaleString()}` : "-";
            return `<tr${st}><td>${esc(r.label)}</td><td>${r.sessions} (${r.aired_sessions})</td><td><strong>${r.total_watch.toLocaleString()}</strong> <span class="muted">(${r.ch_watch.toLocaleString()}+${r.mk_watch.toLocaleString()})</span></td><td>${esc(r.avg_watch_text)}</td><td>${r.avg_finish_rate ? r.avg_finish_rate + "%" : "-"}</td><td>${r.deposit_orders}</td><td>${tailTxt}</td><td><strong>¥${Math.round(r.tail_gmv).toLocaleString()}</strong></td><td>${campTxt}</td><td>${r.refund_count > 0 ? `<span class="tag tag-red">${r.refund_count}</span>` : "0"}</td><td><strong style="color:#059669;">¥${Math.round(r.total_conv_gmv).toLocaleString()}</strong></td></tr>`;
          }).join("")}</tbody>
        </table>
      </div>
      <h4 style="margin:8px 0 6px;font-size:13px;">场次明细（共 ${items.length} 场 · 点击行直接跳转）</h4>
      <div class="table-wrap" style="max-height:220px;overflow-y:auto;margin-bottom:12px;">
        ${items.length ? `<table class="data-table"><thead><tr><th>日期</th><th>业务线</th><th>讲师</th><th>主题</th><th>总观看</th><th>订金单</th><th>尾款(单/¥)</th><th>长尾(单/¥)</th><th>退单</th><th>转化流水</th></tr></thead><tbody>${items.map((it) => `<tr class="clickable-row" data-jump-sid="${it.id}"><td>${esc(it.date_str)} ${esc(it.start_time)}</td><td>${esc(it.bucket)}</td><td>${esc(it.speaker || "-")}</td><td>${esc(it.title)}</td><td>${it.total_watch.toLocaleString()}</td><td>${it.deposit_orders}</td><td>${it.tail_orders || it.tail_gmv ? `${it.tail_orders}单 / ¥${Math.round(it.tail_gmv).toLocaleString()}` : "0"}</td><td>${it.camp_tail_orders || it.camp_tail_gmv ? `${it.camp_tail_orders}单 / ¥${Math.round(it.camp_tail_gmv).toLocaleString()}` : "-"}</td><td>${it.refund_count}</td><td><strong>¥${Math.round(it.total_conv_gmv).toLocaleString()}</strong></td></tr>`).join("")}</tbody></table>` : `<div class="muted" style="padding:12px;">暂无场次。</div>`}
      </div>
      <details><summary style="cursor:pointer;font-weight:600;font-size:12px;color:#334155;margin-bottom:6px;">预览 Markdown 原文</summary><pre class="markdown-box" style="max-height:240px;">${esc(mdText)}</pre></details>
    `;

    $("chkMonthlyOnlyData").addEventListener("change", (e) => {
      state.monthlyOnlyWithData = e.target.checked;
      renderMonthlySummary();
    });
    $("btnCopyMonthlyMd").addEventListener("click", () => {
      navigator.clipboard.writeText(mdText);
      toast(`已复制「${monthLbl} · ${hostLbl}」月度复盘 Markdown！`);
    });
    wrap.querySelectorAll("[data-jump-sid]").forEach((tr) => {
      tr.addEventListener("click", () => {
        $("modalAnalytics").classList.add("hidden");
        selectSession(Number(tr.dataset.jumpSid));
      });
    });
  }

  // ---------------- Event Bindings ----------------

  function bindEvents() {
    window.addEventListener("resize", () => {
      const tb = document.querySelector(".topbar");
      if (tb) document.documentElement.style.setProperty("--topbar-h", `${tb.offsetHeight}px`);
    });

    $("sessionList").addEventListener("click", (e) => {
      if (e.target.closest("#btnLoadMoreSessions")) {
        state.listVisibleLimit += 80;
        renderSessionList();
        return;
      }
      const item = e.target.closest(".session-item");
      if (item && item.dataset.id) selectSession(Number(item.dataset.id));
    });

    $("togglePwBtn").addEventListener("click", () => {
      const inp = $("passwordInput");
      const show = inp.type === "password";
      inp.type = show ? "text" : "password";
      $("togglePwBtn").textContent = show ? "隐藏" : "显示";
    });

    $("unlockForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const pwd = ($("passwordInput").value || "").trim();
      if (!pwd || !state.envelope) return;
      const btn = $("unlockBtn");
      btn.disabled = true;
      btn.textContent = "正在解密...";
      $("lockError").classList.add("hidden");
      try {
        const data = await decryptEnvelope(state.envelope, pwd);
        localStorage.removeItem(MANUAL_LOCK_KEY);
        if ($("rememberPw").checked) {
          localStorage.setItem(PASS_KEY, pwd);
        } else {
          localStorage.removeItem(PASS_KEY);
        }
        $("passwordInput").value = "";
        enterDashboard(data, pwd);
      } catch (_) {
        $("lockError").textContent = "密码错误或数据无法解密，请核对后重试";
        $("lockError").classList.remove("hidden");
        $("passwordInput").select();
      } finally {
        btn.disabled = false;
        btn.textContent = "解锁查看";
      }
    });

    $("btnLogout").addEventListener("click", () => {
      localStorage.removeItem(PASS_KEY);
      localStorage.setItem(MANUAL_LOCK_KEY, "1");
      state.activePassword = "";
      state.transcripts = null;
      showLockScreen("");
      toast("已退出并清除本机记住的密码");
    });

    $("btnReloadData").addEventListener("click", async () => {
      toast("正在拉取最新加密复盘数据...");
      state.envelope = null;
      await bootApp(true);
      toast("已刷新为最新数据");
    });

    $("blineTabs").querySelectorAll(".tab-pill").forEach((btn) => {
      btn.addEventListener("click", () => {
        $("blineTabs").querySelectorAll(".tab-pill").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        state.businessLineFilter = btn.dataset.bline;
        state.listVisibleLimit = 80;
        renderSessionList();
      });
    });

    let searchTimer = null;
    $("searchInput").addEventListener("input", (e) => {
      state.searchQuery = e.target.value;
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => { state.listVisibleLimit = 80; renderSessionList(); }, 150);
    });

    if ($("monthFilter")) {
      $("monthFilter").addEventListener("change", (e) => {
        state.monthFilter = e.target.value;
        state.listVisibleLimit = 80;
        renderSessionList();
      });
    }
    if ($("hostFilter")) {
      $("hostFilter").addEventListener("change", (e) => {
        state.hostFilter = e.target.value;
        state.listVisibleLimit = 80;
        renderSessionList();
      });
    }

    $("btnJumpToday").addEventListener("click", () => {
      const curYm = getLocalTodayStr().slice(0, 7);
      if (state.monthFilter && state.monthFilter !== "__recent__" && state.monthFilter !== curYm) {
        state.monthFilter = "__recent__";
        if ($("monthFilter")) $("monthFilter").value = "__recent__";
        renderSessionList();
      }
      requestAnimationFrame(() => jumpSidebarToToday(true));
      toast(`已定位到今天（${getLocalTodayStr()}）`);
    });

    $("chkOnlyLiveData").addEventListener("change", (e) => {
      state.onlyLiveData = e.target.checked;
      renderSessionList();
      requestAnimationFrame(() => jumpSidebarToToday(false));
    });

    $("detailTabs").querySelectorAll(".sub-tab").forEach((btn) => {
      btn.addEventListener("click", () => {
        $("detailTabs").querySelectorAll(".sub-tab").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        state.activeDetailTab = btn.dataset.tab;
        document.querySelectorAll(".tab-pane").forEach((p) => p.classList.add("hidden"));
        $("pane-" + btn.dataset.tab).classList.remove("hidden");
        if (state.activeSessionId) {
          const full = state.details[String(state.activeSessionId)];
          if (full) ensureTabRendered(btn.dataset.tab, full, state.activeSessionId);
        }
        if (btn.dataset.tab === "materials" && !state.transcripts && state.meta.include_transcripts) {
          loadTranscriptsInBackground();
        }
      });
    });

    $("btnCopyDealPoints").addEventListener("click", () => {
      navigator.clipboard.writeText($("reviewDealPoints").textContent || "");
      toast("已复制复盘摘要");
    });

    const switchAnalyticsTab = (tabName) => {
      state.analyticsTab = tabName;
      $("analyticsSubTabs").querySelectorAll(".sub-tab").forEach((b) => b.classList.toggle("active", b.dataset.antab === tabName));
      ["speakers", "refunds", "topics", "monthly"].forEach((k) => {
        const el = $("anPane-" + k);
        if (el) el.classList.toggle("hidden", k !== tabName);
      });
      if (tabName === "monthly") renderMonthlySummary();
    };

    $("btnAnalytics").addEventListener("click", () => {
      state.analyticsMonth = state.monthFilter;
      state.analyticsHost = state.hostFilter;
      if ($("analyticsMonthFilter")) $("analyticsMonthFilter").value = state.analyticsMonth;
      if ($("analyticsHostFilter")) $("analyticsHostFilter").value = state.analyticsHost;
      $("modalAnalytics").classList.remove("hidden");
      switchAnalyticsTab("speakers");
      renderAnalytics();
    });

    if ($("btnMonthlySummary")) {
      $("btnMonthlySummary").addEventListener("click", () => {
        state.analyticsMonth = state.monthFilter === "__recent__" ? getPrevMonthStr() : state.monthFilter;
        state.analyticsHost = state.hostFilter;
        if ($("analyticsMonthFilter")) $("analyticsMonthFilter").value = state.analyticsMonth;
        if ($("analyticsHostFilter")) $("analyticsHostFilter").value = state.analyticsHost;
        $("modalAnalytics").classList.remove("hidden");
        switchAnalyticsTab("monthly");
        renderAnalytics();
      });
    }

    if ($("analyticsMonthFilter")) {
      $("analyticsMonthFilter").addEventListener("change", (e) => {
        state.analyticsMonth = e.target.value;
        renderAnalytics();
      });
    }
    if ($("analyticsHostFilter")) {
      $("analyticsHostFilter").addEventListener("change", (e) => {
        state.analyticsHost = e.target.value;
        renderAnalytics();
      });
    }

    document.querySelectorAll("[data-close]").forEach((btn) => {
      btn.addEventListener("click", () => $(btn.dataset.close).classList.add("hidden"));
    });
    $("analyticsBlineFilters").querySelectorAll(".an-filter").forEach((btn) => {
      btn.addEventListener("click", () => {
        $("analyticsBlineFilters").querySelectorAll(".an-filter").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        state.analyticsBline = btn.dataset.bline;
        renderAnalytics();
      });
    });
    $("analyticsSubTabs").querySelectorAll(".sub-tab").forEach((btn) => {
      btn.addEventListener("click", () => switchAnalyticsTab(btn.dataset.antab));
    });
  }

  bindEvents();
  bootApp(true);
})();
