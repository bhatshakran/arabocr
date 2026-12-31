import { apiFetch } from "./platform.js";

let modalEl = null;
let activeSource = "app";
let allLines = [];
let streamAbort = null;
let liveEnabled = true;
let autoScroll = true;

function injectStyles() {
  if (document.getElementById("mutalaahAdminLogsCss")) return;
  const s = document.createElement("style");
  s.id = "mutalaahAdminLogsCss";
  s.textContent = `
    .logs-overlay {
      position: fixed; inset: 0; z-index: 9500;
      display: flex; flex-direction: column;
      background: #09090b; color: #fafafa;
      font-family: ui-sans-serif, system-ui, -apple-system, sans-serif;
      direction: ltr; text-align: left;
    }
    .logs-overlay[hidden] { display: none !important; }
    .logs-head {
      display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between;
      gap: 10px; padding: 12px 18px; border-bottom: 1px solid rgba(255,255,255,.1);
      background: #111114;
    }
    .logs-title { display: flex; align-items: center; gap: 10px; font-weight: 700; font-size: .95rem; }
    .logs-dot { width: 9px; height: 9px; border-radius: 50%; background: #64748b; }
    .logs-dot.is-live { background: #22c55e; box-shadow: 0 0 0 4px rgba(34,197,94,.2); }
    .logs-tabs { display: flex; gap: 6px; flex-wrap: wrap; }
    .logs-tab {
      padding: 6px 12px; border-radius: 8px; border: 1px solid rgba(255,255,255,.12);
      background: #17171c; color: #9ca3af; font-size: .78rem; font-weight: 600; cursor: pointer;
    }
    .logs-tab.is-active { background: #1b3461; border-color: rgba(96, 165, 250, 0.42); color: #e6f0ff; }
    .logs-controls {
      display: flex; flex-wrap: wrap; align-items: center; gap: 8px;
      padding: 10px 18px; border-bottom: 1px solid rgba(255,255,255,.08);
      background: #0e0e12;
    }
    .logs-input, .logs-select {
      height: 32px; padding: 0 10px; border-radius: 8px;
      border: 1px solid rgba(255,255,255,.14); background: #09090b; color: #f3f4f6;
      font-size: .78rem; outline: none;
    }
    .logs-input { min-width: 220px; flex: 1 1 200px; }
    .logs-btn {
      height: 32px; padding: 0 11px; border-radius: 8px;
      border: 1px solid rgba(255,255,255,.14); background: #17171c; color: #e5e7eb;
      font-size: .76rem; font-weight: 600; cursor: pointer;
    }
    .logs-btn:hover { background: #22222a; }
    .logs-btn.is-on { border-color: #22c55e; color: #86efac; }
    .logs-btn.is-danger { border-color: rgba(248,113,113,.4); color: #fca5a5; }
    .logs-body {
      flex: 1; overflow: auto; padding: 14px 18px 28px;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: .76rem; line-height: 1.55; white-space: pre-wrap; word-break: break-word;
    }
    .log-line { padding: 1px 6px; border-radius: 4px; }
    .log-line:hover { background: rgba(255,255,255,.04); }
    .log-line.lv-err { color: #fca5a5; background: rgba(239,68,68,.09); }
    .log-line.lv-warn { color: #fcd34d; }
    .log-line.lv-ok { color: #86efac; }
    .logs-foot {
      display: flex; align-items: center; justify-content: space-between;
      padding: 8px 18px; border-top: 1px solid rgba(255,255,255,.08);
      background: #111114; color: #9ca3af; font-size: .72rem;
    }
  `;
  document.head.appendChild(s);
}

function classifyLine(line) {
  const up = line.toUpperCase();
  if (up.includes("[ERROR]") || up.includes("[CRITICAL]") || up.includes("TRACEBACK") || / 50\d /.test(up)) return "lv-err";
  if (up.includes("[WARNING]") || / 40[134] | 429 /.test(up)) return "lv-warn";
  if (/ 20\d /.test(up)) return "lv-ok";
  return "";
}

function lineMatches(line, q, level) {
  const up = line.toUpperCase();
  if (level === "ERROR" && !["[ERROR]", "[CRITICAL]", "TRACEBACK", "EXCEPTION", " 500 ", " 502 ", " 503 "].some((t) => up.includes(t))) return false;
  if (level === "WARNING" && !["[WARNING]", "[ERROR]", "[CRITICAL]", " 401 ", " 403 ", " 404 ", " 429 "].some((t) => up.includes(t))) return false;
  if (level === "INFO" && !up.includes("[INFO]") && !up.includes(" 200 ")) return false;
  if (q && !line.toLowerCase().includes(q.toLowerCase())) return false;
  return true;
}

function renderLines() {
  if (!modalEl) return;
  const body = modalEl.querySelector("#logsViewport");
  const q = modalEl.querySelector("#logsSearch").value.trim();
  const lv = modalEl.querySelector("#logsLevel").value;
  const filtered = allLines.filter((ln) => lineMatches(ln, q, lv));
  const frag = document.createDocumentFragment();
  if (!filtered.length) {
    const empty = document.createElement("div");
    empty.style.color = "#64748b";
    empty.textContent = allLines.length ? "No lines match the current filter." : "No log entries yet for this source.";
    frag.appendChild(empty);
  } else {
    for (const ln of filtered) {
      const div = document.createElement("div");
      const cls = classifyLine(ln);
      div.className = cls ? `log-line ${cls}` : "log-line";
      div.textContent = ln;
      frag.appendChild(div);
    }
  }
  body.replaceChildren(frag);
  modalEl.querySelector("#logsCount").textContent = `${filtered.length} / ${allLines.length} lines`;
  if (autoScroll) body.scrollTop = body.scrollHeight;
}

function stopStream() {
  if (streamAbort) {
    streamAbort.abort();
    streamAbort = null;
  }
  modalEl?.querySelector("#logsLiveDot")?.classList.remove("is-live");
}

async function startStream() {
  stopStream();
  if (!modalEl || modalEl.hidden) return;
  const lineLimit = Number(modalEl.querySelector("#logsLinesSelect").value || 250);
  const statusEl = modalEl.querySelector("#logsStatus");
  allLines = [];
  renderLines();

  if (!liveEnabled) {
    statusEl.textContent = "Loading tail…";
    try {
      const res = await apiFetch(`/api/admin/logs/tail?source=${encodeURIComponent(activeSource)}&lines=${lineLimit}`, { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      allLines = Array.isArray(data.lines) ? data.lines : [];
      renderLines();
      statusEl.textContent = data.exists ? `Loaded ${data.label}` : `${data.label} not created yet`;
    } catch (err) {
      statusEl.textContent = `Error: ${err.message}`;
    }
    return;
  }

  streamAbort = new AbortController();
  statusEl.textContent = "Connecting live stream…";
  try {
    const res = await apiFetch(`/api/admin/logs/stream?source=${encodeURIComponent(activeSource)}&lines=${lineLimit}`, {
      signal: streamAbort.signal,
    });
    if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
    modalEl.querySelector("#logsLiveDot")?.classList.add("is-live");
    statusEl.textContent = `Live streaming (${activeSource})`;

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const events = buffer.split("\n\n");
      buffer = events.pop() || "";
      let added = false;
      for (const evt of events) {
        for (const row of evt.split("\n")) {
          if (!row.startsWith("data:")) continue;
          try {
            const payload = JSON.parse(row.slice(5).trim());
            if (typeof payload.line === "string") {
              allLines.push(payload.line);
              if (allLines.length > 3000) allLines.shift();
              added = true;
            }
          } catch {}
        }
      }
      if (added) renderLines();
    }
  } catch (err) {
    if (err?.name !== "AbortError") {
      statusEl.textContent = `Stream disconnected: ${err.message}`;
    }
  } finally {
    modalEl?.querySelector("#logsLiveDot")?.classList.remove("is-live");
  }
}

function buildModal() {
  injectStyles();
  const el = document.createElement("div");
  el.id = "adminLogsModal";
  el.className = "logs-overlay";
  el.hidden = true;
  el.innerHTML = `
    <header class="logs-head">
      <div class="logs-title">
        <span id="logsLiveDot" class="logs-dot"></span>
        <span>Mutalaah · Admin Server Logs</span>
      </div>
      <div class="logs-tabs" id="logsTabs">
        <button type="button" class="logs-tab is-active" data-src="app">App Logs</button>
        <button type="button" class="logs-tab" data-src="errors">Errors</button>
        <button type="button" class="logs-tab" data-src="caddy">Caddy Access</button>
      </div>
      <button type="button" class="logs-btn" id="logsCloseBtn">Close (Esc)</button>
    </header>
    <div class="logs-controls">
      <input id="logsSearch" class="logs-input" type="search" placeholder="Filter logs (path, user, error…)" />
      <select id="logsLevel" class="logs-select">
        <option value="">All levels</option>
        <option value="ERROR">Errors only</option>
        <option value="WARNING">Warnings &amp; 4xx</option>
        <option value="INFO">Info &amp; 2xx</option>
      </select>
      <select id="logsLinesSelect" class="logs-select">
        <option value="100">Last 100</option>
        <option value="250" selected>Last 250</option>
        <option value="500">Last 500</option>
        <option value="1000">Last 1000</option>
      </select>
      <button type="button" class="logs-btn is-on" id="logsLiveBtn">Live: ON</button>
      <button type="button" class="logs-btn is-on" id="logsScrollBtn">Auto-scroll: ON</button>
      <button type="button" class="logs-btn" id="logsRefreshBtn">Refresh</button>
      <button type="button" class="logs-btn" id="logsDownloadBtn">Download</button>
      <button type="button" class="logs-btn is-danger" id="logsClearBtn">Clear</button>
    </div>
    <main id="logsViewport" class="logs-body"></main>
    <footer class="logs-foot">
      <span id="logsStatus">Ready</span>
      <span id="logsCount">0 lines</span>
    </footer>
  `;
  document.body.appendChild(el);

  el.querySelector("#logsCloseBtn").addEventListener("click", closeAdminLogs);
  el.querySelectorAll(".logs-tab").forEach((btn) => {
    btn.addEventListener("click", () => {
      activeSource = btn.dataset.src;
      el.querySelectorAll(".logs-tab").forEach((b) => b.classList.toggle("is-active", b === btn));
      el.querySelector("#logsClearBtn").hidden = activeSource === "caddy";
      void startStream();
    });
  });
  el.querySelector("#logsSearch").addEventListener("input", renderLines);
  el.querySelector("#logsLevel").addEventListener("change", renderLines);
  el.querySelector("#logsLinesSelect").addEventListener("change", () => void startStream());
  el.querySelector("#logsRefreshBtn").addEventListener("click", () => void startStream());
  el.querySelector("#logsLiveBtn").addEventListener("click", (e) => {
    liveEnabled = !liveEnabled;
    e.currentTarget.textContent = liveEnabled ? "Live: ON" : "Live: OFF";
    e.currentTarget.classList.toggle("is-on", liveEnabled);
    void startStream();
  });
  el.querySelector("#logsScrollBtn").addEventListener("click", (e) => {
    autoScroll = !autoScroll;
    e.currentTarget.textContent = autoScroll ? "Auto-scroll: ON" : "Auto-scroll: OFF";
    e.currentTarget.classList.toggle("is-on", autoScroll);
  });
  el.querySelector("#logsDownloadBtn").addEventListener("click", async () => {
    try {
      const res = await apiFetch(`/api/admin/logs/download?source=${encodeURIComponent(activeSource)}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `mutalaah-${activeSource}.log`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
    } catch (err) {
      el.querySelector("#logsStatus").textContent = `Download failed: ${err.message}`;
    }
  });
  el.querySelector("#logsClearBtn").addEventListener("click", async () => {
    if (!confirm(`Clear ${activeSource} log file on the server?`)) return;
    try {
      const res = await apiFetch(`/api/admin/logs/clear?source=${encodeURIComponent(activeSource)}`, { method: "POST" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      allLines = [];
      renderLines();
      el.querySelector("#logsStatus").textContent = "Cleared.";
    } catch (err) {
      el.querySelector("#logsStatus").textContent = `Clear failed: ${err.message}`;
    }
  });

  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && modalEl && !modalEl.hidden) closeAdminLogs();
  });

  return el;
}

export function openAdminLogs() {
  if (!modalEl) modalEl = buildModal();
  modalEl.hidden = false;
  void startStream();
}

export function closeAdminLogs() {
  stopStream();
  if (modalEl) modalEl.hidden = true;
}
