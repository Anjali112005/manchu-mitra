/* Manchu Mitra dashboard: shared code for every page.
   Builds the sidebar and top bar, loads data from dashboard_api, and provides
   charts, menus, the alert popup, CSV export and map helpers. */
(function () {
  const CFG = Object.assign({ API_URL: "", BOT_USERNAME: "", GITHUB_URL: "", REFRESH_SECONDS: 15 }, window.MM_CONFIG || {});
  const BOT_URL = CFG.BOT_USERNAME ? "https://t.me/" + CFG.BOT_USERNAME : "";

  const CROPS = {
    paddy:     { en: "Paddy",     te: "వరి",       icon: "🌾" },
    groundnut: { en: "Groundnut", te: "వేరుశనగ",   icon: "🥜" },
    chickpea:  { en: "Chickpea",  te: "శనగ",       icon: "🫘" },
    maize:     { en: "Maize",     te: "మొక్కజొన్న", icon: "🌽" },
    tomato:    { en: "Tomato",    te: "టమాటా",     icon: "🍅" },
    chilli:    { en: "Chilli",    te: "మిరప",      icon: "🌶️" },
  };
  const LANGS = { te: "Telugu", hi: "Hindi", en: "English" };
  const PALETTE = ["#f7931e", "#ffcb3d", "#18181b", "#a1a1aa", "#ffb547", "#d4d4d8"];
  const AV = [["#fff1e0", "#c26a00"], ["#fff8d6", "#8a6a00"], ["#f1f1f3", "#18181b"], ["#eaf1ff", "#2563eb"]];

  const $ = (s, root) => (root || document).querySelector(s);
  const $$ = (s, root) => [...(root || document).querySelectorAll(s)];
  const esc = (t) => String(t ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const cropName = (k) => (CROPS[k] || { en: k || "Unknown" }).en;
  const cropIcon = (k) => (CROPS[k] || { icon: "🌱" }).icon;
  const langName = (k) => LANGS[k] || k || "–";
  const fmtT = (v) => v == null ? "–" : Number(v).toFixed(1) + "°C";
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) {} },
  };

  function ago(ts) {
    const s = Math.max(0, Math.floor(Date.now() / 1000) - ts);
    if (s < 60) return "just now"; if (s < 3600) return Math.floor(s / 60) + "m ago";
    if (s < 86400) return Math.floor(s / 3600) + "h ago"; return Math.floor(s / 86400) + "d ago";
  }
  function when(ts) { return new Date(ts * 1000).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }); }
  function statusOf(a) { return !a.delivered ? "failed" : a.simulated ? "demo" : "delivered"; }
  function statusBadge(a) {
    const s = statusOf(a);
    return s === "failed" ? '<span class="badge b-fail">Failed</span>' : s === "demo" ? '<span class="badge b-demo">Demo</span>' : '<span class="badge b-ok">Delivered</span>';
  }
  function firstTip(a) {
    const lines = (a.message || "").split("\n");
    return (lines.find(l => l.trim().startsWith("•")) || lines[0] || "").replace("•", "").trim();
  }

  // ---------------- Toast ----------------
  let toastTimer;
  function toast(msg) {
    let t = $(".toast"); if (!t) { t = document.createElement("div"); t.className = "toast"; document.body.appendChild(t); }
    t.textContent = msg; t.classList.add("show"); clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove("show"), 2200);
  }

  // ---------------- CSV ----------------
  function downloadCSV(name, rows) {
    if (!rows.length) { toast("Nothing to export yet"); return; }
    const cols = Object.keys(rows[0]);
    const cell = (v) => { v = v == null ? "" : String(v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
    const csv = "\uFEFF" + [cols.join(","), ...rows.map(r => cols.map(c => cell(r[c])).join(","))].join("\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const a = Object.assign(document.createElement("a"), { href: url, download: name });
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast("Downloaded " + name);
  }
  const alertRows = (alerts) => alerts.map(a => ({
    time: new Date(a.created_at * 1000).toISOString(), crop: cropName(a.crop), language: langName(a.language),
    min_temp_c: a.min_temp, forecast_time: a.min_time || "", status: statusOf(a), lat: a.lat, lon: a.lon, message: a.message,
  }));
  const farmerRows = (farmers) => farmers.map(f => ({ crop: cropName(f.crop), language: langName(f.language), alerts_on: f.active ? "yes" : "no", lat: f.lat, lon: f.lon }));
  function exportAlerts(list) { downloadCSV("manchu-mitra-alerts.csv", alertRows(list || (MM.data ? MM.data.alerts : []))); }
  function exportFarmers(list) { downloadCSV("manchu-mitra-farms.csv", farmerRows(list || (MM.data ? MM.data.farmers : []))); }

  // ---------------- Menus ----------------
  function closeMenus(except) { $$(".menu.show").forEach(m => { if (m !== except) m.classList.remove("show"); }); }
  function toggleMenu(menu) { const open = !menu.classList.contains("show"); closeMenus(); if (open) menu.classList.add("show"); }
  document.addEventListener("click", (e) => { if (!e.target.closest(".dd")) closeMenus(); });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") { closeMenus(); closeModal(); document.body.classList.remove("nav-open"); }
    if (e.key === "/" && !/input|textarea|select/i.test(document.activeElement.tagName)) { const q = $("#q"); if (q && q.offsetParent) { e.preventDefault(); q.focus(); } }
  });

  /** Turns <div class="dots" data-dots="view:alerts.html|csv:alerts"> into a working ⋮ menu. */
  function wireDots(root) {
    $$("[data-dots]", root).forEach(box => {
      if (box.dataset.wired) return; box.dataset.wired = "1"; box.classList.add("dd");
      const items = box.dataset.dots.split("|").map(s => s.split(":"));
      box.innerHTML = `<button aria-label="More options">⋮</button><div class="menu">${items.map(([kind, arg]) =>
        kind === "view" ? `<a href="${arg}${location.search && arg.indexOf("?") < 0 ? "" : ""}">↗ View details</a>` :
        kind === "csv" ? `<button data-csv="${arg}">⬇ Export ${arg === "farms" ? "farms" : "alerts"} (CSV)</button>` :
        kind === "copy" ? `<button data-copy="${arg}">⧉ Copy value</button>` : "").join("")}</div>`;
      const menu = $(".menu", box);
      $("button", box).onclick = (e) => { e.stopPropagation(); toggleMenu(menu); };
      $$("[data-csv]", menu).forEach(b => b.onclick = () => { closeMenus(); b.dataset.csv === "farms" ? exportFarmers() : exportAlerts(); });
      $$("[data-copy]", menu).forEach(b => b.onclick = () => {
        closeMenus(); const el = document.getElementById(b.dataset.copy);
        copyText(el ? el.textContent.trim() : "");
      });
    });
  }
  function copyText(t) {
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(t).then(() => toast("Copied"), () => toast("Couldn't copy"));
    else { const ta = Object.assign(document.createElement("textarea"), { value: t }); document.body.appendChild(ta); ta.select(); try { document.execCommand("copy"); toast("Copied"); } catch (e) { toast("Couldn't copy"); } ta.remove(); }
  }

  // ---------------- Modal ----------------
  function ensureModal() {
    if ($("#modal")) return;
    document.body.insertAdjacentHTML("beforeend", `<div class="modal" id="modal"><div class="sheet" id="sheet"></div></div>`);
    $("#modal").addEventListener("click", (e) => { if (e.target.id === "modal") closeModal(); });
  }
  function openSheet(html, wide) { ensureModal(); const s = $("#sheet"); s.className = "sheet" + (wide ? " wide" : ""); s.innerHTML = html; $("#modal").classList.add("show"); }
  function closeModal() { const m = $("#modal"); if (m) m.classList.remove("show"); }
  function openAlert(a) {
    if (!a) return;
    openSheet(`<h4>${cropIcon(a.crop)} ${esc(cropName(a.crop))} · ${fmtT(a.min_temp)}</h4>
      <div class="meta">${esc(langName(a.language))} · ${esc(new Date(a.created_at * 1000).toLocaleString("en-IN"))} · ${a.simulated ? "demo alert (simulated forecast)" : "real forecast"} · ${statusBadge(a)}</div>
      <div class="phone"><div class="bubble">${esc(a.message)}</div></div>
      <div class="sheet-actions">
        <button class="btn-line" id="m-copy">⧉ Copy message</button>
        ${a.lat != null ? `<a class="btn-line" href="map.html?focus=${a.lat},${a.lon}">📍 View on map</a>` : ""}
        <button class="btn-dark" id="m-close">Close</button>
      </div>`);
    $("#m-copy").onclick = () => copyText(a.message || "");
    $("#m-close").onclick = closeModal;
  }

  // ---------------- Layout ----------------
  const ICONS = {
    dash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="7" height="9" rx="2"/><rect x="14" y="3" width="7" height="5" rx="2"/><rect x="14" y="12" width="7" height="9" rx="2"/><rect x="3" y="16" width="7" height="5" rx="2"/></svg>',
    alerts: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 8a6 6 0 10-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.7 21a2 2 0 01-3.4 0"/></svg>',
    map: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 21s-7-6.2-7-11a7 7 0 0114 0c0 4.8-7 11-7 11z"/><circle cx="12" cy="10" r="2.5"/></svg>',
    analytics: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 3v18h18"/><path d="M7 15l4-4 3 3 5-6"/></svg>',
    how: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="7" height="7" rx="2"/><rect x="14" y="14" width="7" height="7" rx="2"/><path d="M10 6.5h4a3 3 0 013 3V14M14 17.5h-4a3 3 0 01-3-3V10"/></svg>',
    about: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><path d="M12 16v-4M12 8h.01"/></svg>',
  };
  const PAGES = [
    ["dashboard", "index.html", "Dashboard", "dash"],
    ["alerts", "alerts.html", "Alerts", "alerts"],
    ["map", "map.html", "Farm Map", "map"],
    ["analytics", "analytics.html", "Analytics", "analytics"],
    ["how", "how-it-works.html", "How it works", "how"],
    ["about", "about.html", "About", "about"],
  ];
  const PAGE = document.body.dataset.page || "dashboard";

  function buildLayout() {
    const side = $("#side"), top = $("#top");
    if (side) side.innerHTML = `
      <a class="logo" href="index.html">
        <div class="logo-mark"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#18181b" stroke-width="2.2" stroke-linecap="round"><path d="M12 2v20M3.3 7l17.4 10M3.3 17L20.7 7"/><path d="M9.5 4L12 6.5 14.5 4M9.5 20L12 17.5l2.5 2.5"/></svg></div>
        <div><b>Manchu Mitra</b><small>మంచు మిత్ర</small></div>
      </a>
      <nav class="nav">${PAGES.map(([id, href, label, ic]) => `<a href="${href}" class="${id === PAGE ? "on" : ""}">${ICONS[ic]}${label}</a>`).join("")}</nav>
      <div class="promo">
        <div class="crown">❄️</div>
        <b>Try it on Telegram</b>
        <p>Register a farm and get a demo frost alert in Telugu, Hindi or English.</p>
        <a class="btn-y bot-link" href="${BOT_URL || "#"}" target="_blank" rel="noopener">Open Bot →</a>
      </div>`;
    if (top) top.innerHTML = `
      <button class="burger" id="burger" aria-label="Menu"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M4 6h16M4 12h16M4 18h16"/></svg></button>
      <label class="search"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/></svg>
        <input id="q" placeholder="Search alerts by crop or language…" autocomplete="off"><kbd>/</kbd></label>
      <div class="spacer"></div>
      <div class="dd"><button class="tb-btn" id="range-btn"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="4" width="18" height="18" rx="3"/><path d="M16 2v4M8 2v4M3 10h18"/></svg><span class="lbl" id="range-lbl">Last 14 days</span> ▾</button>
        <div class="menu" id="range-menu"><div class="mh">Show data for</div>${[7, 14, 30].map(d => `<button data-days="${d}">Last ${d} days</button>`).join("")}</div></div>
      <div class="dd"><button class="tb-btn bell" id="bell-btn" aria-label="Recent alerts"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#e4e4e7" stroke-width="2"><path d="M18 8a6 6 0 10-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.7 21a2 2 0 01-3.4 0"/></svg><span class="badge-n" id="bell-n">0</span></button>
        <div class="menu wide" id="bell-menu"></div></div>
      <div class="dd"><button class="who" id="who-btn"><span class="av">MM</span><div><b>Control Room</b><small><span class="live-dot off" id="dot"></span><span id="updated">connecting…</span></small></div></button>
        <div class="menu" id="who-menu"></div></div>`;

    // footer
    const f = $("#foot");
    if (f) f.innerHTML = `<span>Built on AWS for WeMakeDevs Winter Hacks 2026 · Forecast: Open-Meteo · Map: © OpenStreetMap contributors${CFG.GITHUB_URL ? ` · <a href="${CFG.GITHUB_URL}" target="_blank" rel="noopener">GitHub</a>` : ""}</span><span>Auto-refreshes every ${CFG.REFRESH_SECONDS} seconds</span>`;

    // bot links anywhere on the page
    $$(".bot-link").forEach(a => {
      if (BOT_URL) { a.href = BOT_URL; a.target = "_blank"; a.rel = "noopener"; }
      else a.onclick = (e) => { e.preventDefault(); toast("Set BOT_USERNAME in assets/config.js"); };
    });
    $$(".gh-link").forEach(a => { if (CFG.GITHUB_URL) { a.href = CFG.GITHUB_URL; a.target = "_blank"; a.rel = "noopener"; } });

    // burger
    const b = $("#burger"); if (b) b.onclick = (e) => { e.stopPropagation(); document.body.classList.toggle("nav-open"); };
    document.addEventListener("click", (e) => { if (document.body.classList.contains("nav-open") && !e.target.closest("#side") && !e.target.closest("#burger")) document.body.classList.remove("nav-open"); });

    // range
    $("#range-btn").onclick = (e) => { e.stopPropagation(); toggleMenu($("#range-menu")); };
    $$("#range-menu [data-days]").forEach(btn => btn.onclick = () => { closeMenus(); setDays(+btn.dataset.days); });
    // bell
    $("#bell-btn").onclick = (e) => { e.stopPropagation(); renderBell(); toggleMenu($("#bell-menu")); };
    // profile
    $("#who-btn").onclick = (e) => { e.stopPropagation(); renderWho(); toggleMenu($("#who-menu")); };

    // search
    const q = $("#q"), params = new URLSearchParams(location.search);
    if (params.get("q")) q.value = params.get("q");
    q.addEventListener("input", () => MM._search.forEach(fn => fn(q.value.trim())));
    q.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        const v = q.value.trim();
        if (PAGE !== "alerts" && PAGE !== "map") location.href = "alerts.html" + (v ? "?q=" + encodeURIComponent(v) : "");
      }
    });
    wireDots(document);
  }

  function renderBell() {
    const m = $("#bell-menu"), d = MM.data;
    const recent = d ? d.alerts.slice(0, 5) : [];
    m.innerHTML = `<div class="mh">Latest alerts</div>` + (recent.length ? recent.map((a, i) =>
      `<button class="ai" data-i="${i}"><span class="avt" style="background:${AV[i % 4][0]};color:${AV[i % 4][1]};width:32px;height:32px">${cropIcon(a.crop)}</span>
       <span style="flex:1;min-width:0"><b style="font-size:13px">${esc(cropName(a.crop))} · ${fmtT(a.min_temp)}</b><small>${esc(langName(a.language))} · ${ago(a.created_at)} · ${statusOf(a)}</small></span></button>`).join("")
      : `<div class="note">No alerts yet. Send /simulate to the bot.</div>`) + `<div class="sep"></div><a href="alerts.html">View all alerts →</a>`;
    $$("[data-i]", m).forEach(b => b.onclick = () => { closeMenus(); openAlert(recent[+b.dataset.i]); });
  }
  function renderWho() {
    const m = $("#who-menu");
    m.innerHTML = `<div class="mh">Manchu Mitra Control Room</div>
      <div class="note">${MM.sample ? "Showing <b>sample data</b>. Add your API URL in assets/config.js." : MM.online ? `🟢 Live · last updated ${MM.lastUpdated ? MM.lastUpdated.toLocaleTimeString("en-IN") : "–"}` : "🔴 Offline: can't reach the API"}</div>
      <div class="sep"></div>
      <button id="w-refresh">⟳ Refresh now</button>
      <button id="w-csv">⬇ Export alerts (CSV)</button>
      ${BOT_URL ? `<a href="${BOT_URL}" target="_blank" rel="noopener">🤖 Open Telegram bot</a>` : ""}
      ${CFG.GITHUB_URL ? `<a href="${CFG.GITHUB_URL}" target="_blank" rel="noopener">⌥ GitHub repository</a>` : ""}
      <a href="about.html">ℹ About this project</a>`;
    $("#w-refresh").onclick = () => { closeMenus(); refresh(true); };
    $("#w-csv").onclick = () => { closeMenus(); exportAlerts(); };
  }

  // ---------------- Data ----------------
  const MM = window.MM = {
    data: null, days: 14, sample: !CFG.API_URL, online: false, lastUpdated: null,
    _subs: [], _search: [],
    onData(fn) { this._subs.push(fn); if (this.data) fn(this.data); },
    onSearch(fn) { this._search.push(fn); const q = $("#q"); if (q && q.value.trim()) fn(q.value.trim()); },
    CROPS, LANGS, PALETTE, AV, CFG, BOT_URL, $, $$, esc, ago, when, cropName, cropIcon, langName, fmtT, statusOf, statusBadge, firstTip,
    toast, openAlert, openSheet, closeModal, exportAlerts, exportFarmers, wireDots, copyText, refresh: () => refresh(true),
  };
  const urlDays = +new URLSearchParams(location.search).get("days");
  MM.days = [7, 14, 30].includes(urlDays) ? urlDays : ([7, 14, 30].includes(+store.get("mm_days")) ? +store.get("mm_days") : 14);

  function setDays(n) {
    MM.days = n; store.set("mm_days", n);
    const u = new URL(location.href); u.searchParams.set("days", n); history.replaceState(null, "", u);
    refresh(true); toast("Showing last " + n + " days");
  }
  function updateRangeUI() {
    const l = $("#range-lbl"); if (l) l.textContent = "Last " + MM.days + " days";
    $$("#range-menu [data-days]").forEach(b => b.classList.toggle("on", +b.dataset.days === MM.days));
    $$("[data-range-label]").forEach(e => e.textContent = MM.days + " days");
  }

  function sampleData(days) {
    const now = Math.floor(Date.now() / 1000), day = 86400;
    const te = (t, crop, tip) => `❄️ చలి రాత్రి హెచ్చరిక\n⚠️ మంచు ప్రమాదం – ఈరోజే జాగ్రత్తలు తీసుకోండి\n\nమీ పొలం దగ్గర కనిష్ఠ ఉష్ణోగ్రత: ${t}°C\nమీ పంట: ${crop}\n\nఏం చేయాలి:\n• ${tip}\n• నారుమడులు, చిన్న మొక్కలను రాత్రంతా గడ్డి లేదా గోనె సంచులతో కప్పండి.\n• అర్ధరాత్రి నుండి తెల్లవారుజాము వరకు తేలికపాటి పొగ పెట్టండి.\n\n– మంచు మిత్ర 🌾`;
    const farms = [
      [14.47, 78.82, "tomato", "te"], [14.21, 78.75, "groundnut", "te"], [13.63, 79.42, "chilli", "te"], [15.83, 78.04, "chickpea", "hi"],
      [12.97, 77.59, "paddy", "en"], [16.51, 80.64, "maize", "te"], [14.68, 77.6, "groundnut", "te"], [17.38, 78.48, "tomato", "te"],
      [15.48, 78.48, "chilli", "hi"], [13.08, 80.27, "paddy", "en"], [14.91, 79.99, "tomato", "te"],
    ].map(([lat, lon, crop, language], i) => ({ lat, lon, crop, language, active: i !== 4 }));
    const tips = ["సాయంత్రం తేలికపాటి నీరు పెట్టండి – తడి నేల వేడిని నిలుపుతుంది.", "పొలం చుట్టూ గాలి అడ్డుకట్టలు వేయండి.", "ఉదయం ముందు ఆకులపై నీరు చల్లండి."];
    const alerts = []; let seed = 7;
    const rnd = () => (seed = (seed * 9301 + 49297) % 233280) / 233280;
    for (let i = 0; i < 46; i++) {
      const f = farms[Math.floor(rnd() * farms.length)], age = Math.floor(rnd() * 30 * day), t = +(0.5 + rnd() * 3.5).toFixed(1);
      const sim = rnd() < .3, ok = rnd() > .06;
      alerts.push({ created_at: now - age, min_temp: t, min_time: "", crop: f.crop, language: f.language, simulated: sim, delivered: ok, lat: f.lat, lon: f.lon,
        message: f.language === "te" ? te(t, CROPS[f.crop].te, tips[i % 3]) : f.language === "hi" ? `❄️ ठंडी रात की चेतावनी\n\nआपके खेत के पास न्यूनतम तापमान: ${t}°C\nआपकी फसल: ${cropName(f.crop)}\n\nक्या करें:\n• शाम को हल्की सिंचाई करें।\n• छोटे पौधों को रात भर ढकें।\n• सुबह से पहले हल्का धुआँ करें।` : `❄️ COLD NIGHT ALERT\n\nLowest temperature near your farm: ${t}°C\nYour crop: ${cropName(f.crop)}\n\nWhat to do:\n• Give a light irrigation in the evening.\n• Cover nursery beds overnight.\n• Make light smoke before dawn.` });
    }
    alerts.push({ ...alerts[0], created_at: now - 40, simulated: true, delivered: true, min_temp: 1.5 });
    alerts.sort((a, b) => b.created_at - a.created_at);
    const daily = [];
    for (let i = days - 1; i >= 0; i--) {
      const start = now - (i + 1) * day, end = now - i * day, inDay = alerts.filter(a => a.created_at > start && a.created_at <= end);
      daily.push({ date: new Date(end * 1000).toISOString().slice(0, 10), alerts: inDay.length, min_temp: inDay.length ? Math.min(...inDay.map(a => a.min_temp)) : null, farmers: Math.max(1, Math.round(farms.length * (1 - i / (days + 8)))) });
    }
    const count = (arr, k) => arr.reduce((m, x) => (m[x[k]] = (m[x[k]] || 0) + 1, m), {});
    return {
      generated_at: now, days, daily, farmers: farms, alerts,
      stats: { farmers: farms.length, active: farms.filter(f => f.active).length, alerts_total: alerts.length, alerts_24h: alerts.filter(a => now - a.created_at < day).length,
               real_alerts: alerts.filter(a => !a.simulated).length, lowest_temp: Math.min(...alerts.map(a => a.min_temp)) },
      crops: count(farms, "crop"), languages: count(farms, "language"),
    };
  }

  let timer = null;
  async function refresh(manual) {
    updateRangeUI();
    const banner = $("#banner"), dot = $("#dot"), upd = $("#updated");
    if (!CFG.API_URL) {
      MM.data = sampleData(MM.days); MM.sample = true; MM.online = false;
      if (banner) { banner.style.display = "block"; banner.textContent = "Preview mode: showing sample data. Put your dashboard_api Function URL in assets/config.js to go live."; }
      if (upd) upd.textContent = "Sample data";
      publish(); return;
    }
    try {
      const url = CFG.API_URL + (CFG.API_URL.includes("?") ? "&" : "?") + "days=" + MM.days;
      const r = await fetch(url, { cache: "no-store" });
      if (!r.ok) throw new Error("HTTP " + r.status);
      MM.data = await r.json(); MM.online = true; MM.sample = false; MM.lastUpdated = new Date();
      if (banner) banner.style.display = "none";
      if (dot) dot.classList.remove("off");
      if (upd) upd.textContent = "Live · " + MM.lastUpdated.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
      if (manual === true) toast("Data refreshed");
      publish();
    } catch (e) {
      MM.online = false;
      if (dot) dot.classList.add("off"); if (upd) upd.textContent = "Offline";
      if (banner) { banner.style.display = "block"; banner.textContent = "Couldn't reach the API (" + e.message + "). Retrying…"; }
    }
  }
  function publish() {
    const n = $("#bell-n"); if (n) n.textContent = MM.data.stats.alerts_24h;
    MM._subs.forEach(fn => { try { fn(MM.data); } catch (e) { console.error(e); } });
  }

  // ---------------- Charts (plain SVG) ----------------
  function box(svg) { const r = svg.getBoundingClientRect(); return [Math.max(r.width, 10), Math.max(r.height, 10)]; }
  function curve(pts) {
    if (!pts.length) return "";
    let d = `M${pts[0][0]},${pts[0][1]}`;
    for (let i = 1; i < pts.length; i++) { const [x0, y0] = pts[i - 1], [x1, y1] = pts[i], mx = (x0 + x1) / 2; d += ` C${mx},${y0} ${mx},${y1} ${x1},${y1}`; }
    return d;
  }
  let gid = 0;
  function spark(svg, values, dark) {
    if (!svg) return; const [w, h] = box(svg);
    const v = values.map(x => x ?? 0); if (!v.length) { svg.innerHTML = ""; return; }
    const max = Math.max(1, ...v), min = Math.min(0, ...v);
    const pts = v.map((y, i) => [(i / Math.max(1, v.length - 1)) * (w - 4) + 2, h - 4 - ((y - min) / (max - min || 1)) * (h - 10)]);
    const line = curve(pts), id = "sg" + (++gid), c = dark ? "#ffcb3d" : "#f7931e";
    svg.setAttribute("viewBox", `0 0 ${w} ${h}`);
    svg.innerHTML = `<defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${c}" stop-opacity=".45"/><stop offset="1" stop-color="${c}" stop-opacity="0"/></linearGradient></defs>
      <path d="${line} L${pts.at(-1)[0]},${h} L${pts[0][0]},${h} Z" fill="url(#${id})"/><path d="${line}" fill="none" stroke="${c}" stroke-width="2.2" stroke-linecap="round"/>`;
  }
  function area(svg, daily, mode, color) {
    if (!svg) return; const [w, h] = box(svg); color = color || "#f7931e";
    const isT = mode === "temp", vals = daily.map(d => isT ? d.min_temp : d.alerts);
    const L = 38, R = 12, T = 18, B = 28, iw = w - L - R, ih = h - T - B;
    let lo, hi;
    if (isT) { const real = vals.filter(v => v != null); lo = Math.floor(Math.min(0, ...real)); hi = Math.ceil(Math.max(6, ...real)); }
    else { lo = 0; hi = Math.max(4, Math.ceil(Math.max(0, ...vals) * 1.25 / 4) * 4); }
    const X = (i) => L + (i / Math.max(1, daily.length - 1)) * iw, Y = (v) => T + ih - ((v - lo) / (hi - lo || 1)) * ih;
    const pts = []; daily.forEach((d, i) => { if (vals[i] != null) pts.push([X(i), Y(vals[i]), vals[i]]); });
    let g = "";
    for (let k = 0; k <= 4; k++) { const v = lo + (hi - lo) * k / 4, y = Y(v);
      g += `<line x1="${L}" x2="${w - R}" y1="${y}" y2="${y}" stroke="#f0f0f2" ${k ? 'stroke-dasharray="4 4"' : ""}/><text x="${L - 8}" y="${y + 4}" text-anchor="end" font-size="11" fill="#8a8a93">${isT ? v.toFixed(0) + "°" : Math.round(v)}</text>`; }
    const every = daily.length > 20 ? 5 : daily.length > 10 ? 2 : 1;
    daily.forEach((d, i) => { if (i % every === 0 || i === daily.length - 1) {
      g += `<text x="${X(i)}" y="${h - 8}" text-anchor="middle" font-size="11" fill="#8a8a93">${new Date(d.date + "T00:00:00").toLocaleDateString("en-IN", { day: "2-digit", month: "short" })}</text>`; } });
    let shape;
    if (pts.length) {
      const line = curve(pts), id = "ag" + (++gid);
      shape = `<defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${color}" stop-opacity=".35"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></linearGradient></defs>
        <path d="${line} L${pts.at(-1)[0]},${T + ih} L${pts[0][0]},${T + ih} Z" fill="url(#${id})"/><path d="${line}" fill="none" stroke="${color}" stroke-width="2.6" stroke-linecap="round"/>`;
      const best = pts.reduce((a, b) => (isT ? b[2] < a[2] : b[2] > a[2]) ? b : a);
      const label = isT ? best[2].toFixed(1) + "°C" : best[2] + (best[2] === 1 ? " alert" : " alerts"), tw = label.length * 7 + 18;
      const tx = Math.min(Math.max(best[0], L + tw / 2), w - R - tw / 2);
      shape += `<line x1="${best[0]}" x2="${best[0]}" y1="${best[1]}" y2="${T + ih}" stroke="${color}" stroke-dasharray="3 4"/><circle cx="${best[0]}" cy="${best[1]}" r="5.5" fill="#fff" stroke="${color}" stroke-width="3"/>
        <rect x="${tx - tw / 2}" y="${Math.max(2, best[1] - 36)}" width="${tw}" height="24" rx="7" fill="#18181b"/><text class="tip" x="${tx}" y="${Math.max(2, best[1] - 36) + 16}" text-anchor="middle" fill="#fff">${label}</text>`;
    } else shape = `<text x="${w / 2}" y="${h / 2}" text-anchor="middle" fill="#8a8a93" font-size="13">No data in this period</text>`;
    svg.setAttribute("viewBox", `0 0 ${w} ${h}`); svg.innerHTML = g + shape;
  }
  function donut(svg, legend, counts, labelFn, centerLabel) {
    if (!svg) return;
    const entries = Object.entries(counts || {}).filter(e => e[1] > 0).sort((a, b) => b[1] - a[1]);
    const total = entries.reduce((s, e) => s + e[1], 0), cx = 100, cy = 100, r = 72, sw = 30, C = 2 * Math.PI * r;
    let off = 0, rings = "";
    entries.forEach(([k, n], i) => { const len = (n / (total || 1)) * C;
      rings += `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${PALETTE[i % PALETTE.length]}" stroke-width="${sw}" stroke-dasharray="${Math.max(0, len - (entries.length > 1 ? 2 : 0))} ${C}" stroke-dashoffset="${-off}" transform="rotate(-90 ${cx} ${cy})"><title>${esc(labelFn(k))}: ${n}</title></circle>`; off += len; });
    if (!total) rings = `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="#f0f0f2" stroke-width="${sw}"/>`;
    svg.setAttribute("viewBox", "0 0 200 200");
    svg.innerHTML = rings + `<text x="100" y="98" text-anchor="middle" font-size="30" font-weight="800" fill="#18181b">${total}</text><text x="100" y="120" text-anchor="middle" font-size="12" fill="#8a8a93">${esc(centerLabel || "Total")}</text>`;
    if (legend) legend.innerHTML = entries.map(([k, n], i) => `<div><i style="background:${PALETTE[i % PALETTE.length]}"></i><span>${esc(labelFn(k))}</span><b>${Math.round(n / (total || 1) * 100)}%</b></div>`).join("") || '<div class="empty">No data yet</div>';
  }

  // ---------------- Map ----------------
  function makeMap(el, opts) {
    if (!window.L || !el) return null;
    const map = L.map(el, Object.assign({ zoomControl: false, attributionControl: false, scrollWheelZoom: false }, opts || {})).setView([15.5, 79], 6);
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 18 }).addTo(map);
    L.control.zoom({ position: "bottomright" }).addTo(map);
    map._mmLayer = L.layerGroup().addTo(map);
    return map;
  }
  function drawFarms(map, farmers, alerts, now, fit) {
    if (!map) return [];
    map._mmLayer.clearLayers();
    const hot = new Set((alerts || []).filter(a => now - a.created_at < 86400 && a.lat != null).map(a => a.lat + "," + a.lon));
    const markers = [], pts = [];
    farmers.forEach(f => {
      const isHot = hot.has(f.lat + "," + f.lon);
      if (isHot) L.circleMarker([f.lat, f.lon], { radius: 15, color: "#f7931e", weight: 2, fillColor: "#f7931e", fillOpacity: .15 }).addTo(map._mmLayer);
      const m = L.circleMarker([f.lat, f.lon], { radius: 6.5, color: "#fff", weight: 2, fillColor: isHot ? "#f7931e" : (f.active ? "#18181b" : "#a1a1aa"), fillOpacity: 1 })
        .bindTooltip(`${cropIcon(f.crop)} ${esc(cropName(f.crop))} · ${esc(langName(f.language))}${isHot ? " · alerted today" : ""}${f.active ? "" : " · alerts off"}`, { direction: "top", className: "map-tip", offset: [0, -6] })
        .addTo(map._mmLayer);
      markers.push(m); pts.push([f.lat, f.lon]);
    });
    if (fit && pts.length) map.fitBounds(pts, { padding: [40, 40], maxZoom: 9 });
    return markers;
  }
  Object.assign(MM, { spark, area, donut, makeMap, drawFarms });

  // ---------------- Start ----------------
  buildLayout();
  updateRangeUI();
  // Let the page register its handlers first, then load data
  window.addEventListener("DOMContentLoaded", () => {
    refresh(false);
    if (CFG.API_URL) timer = setInterval(() => refresh(false), CFG.REFRESH_SECONDS * 1000);
  });
  let rz; window.addEventListener("resize", () => { clearTimeout(rz); rz = setTimeout(() => MM.data && publish(), 150); });
})();
