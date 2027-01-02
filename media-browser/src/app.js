/* Cockpit user plugin: Media Browser v2.3 (6-language i18n + Trash + Smart Editor + OWASP Top 10) */
import { SmartEditor } from "./editor.js";
import { t, setLanguage, getLocale, applyI18nToDom } from "./i18n.js";

const PREF_KEY = "cockpit_media_browser_prefs_v1";
const USER_BOOKMARKS_KEY = "cockpit_media_browser_bookmarks_v2";
const HIGHLIGHTS_KEY = "cockpit_media_browser_highlights_v2";

const DIRECT_IMG_MAX_BYTES = 2 * 1024 * 1024;
const VIDEO_BLOB_MAX_BYTES = 60 * 1024 * 1024;
const EDITOR_SMALL_READ_MAX_BYTES = 2 * 1024 * 1024;
const EDITOR_MAX_BYTES = 50 * 1024 * 1024;
const STDIN_STREAM_CHUNK_CHARS = 256 * 1024;
const MAX_THUMB_CONCURRENCY = 4;
const UPLOAD_CHUNK_SIZE = 256 * 1024;
const MAX_UPLOAD_FILES = 2000;

const VALID_HL_COLORS = new Set(["amber", "blue", "green", "orange", "purple", "red"]);
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const ACTIVE_WEB_MIMES = new Set([
  "text/html",
  "application/xhtml+xml",
  "image/svg+xml",
  "application/xml",
  "text/xml",
  "text/javascript",
  "application/javascript",
]);
const ACTIVE_WEB_EXTS = new Set([".html", ".htm", ".xhtml", ".svg", ".xml", ".js", ".mjs"]);

const PREVIEWABLE_KINDS = new Set(["image", "video", "audio", "pdf", "text"]);
const BG_CYCLE = ["bg-checker", "bg-dark", "bg-light"];
const HL_COLORS = [
  { id: "", titleKey: "hl_none", cls: "dot-none" },
  { id: "amber", titleKey: "hl_amber", cls: "dot-amber" },
  { id: "blue", titleKey: "hl_blue", cls: "dot-blue" },
  { id: "green", titleKey: "hl_green", cls: "dot-green" },
  { id: "orange", titleKey: "hl_orange", cls: "dot-orange" },
  { id: "purple", titleKey: "hl_purple", cls: "dot-purple" },
  { id: "red", titleKey: "hl_red", cls: "dot-red" },
];

const state = {
  home: "",
  helperPath: "",
  currentDir: "",
  parentDir: null,
  capabilities: { ffmpeg: true, ffprobe: true },
  bookmarks: [],
  userBookmarks: [],
  highlights: Object.create(null),
  entries: [],
  filtered: [],
  selected: new Set(),
  lastSelectedIdx: -1,
  clipboard: null, // { mode: "copy"|"cut", items: [{path, name}] }
  trashMode: false,
  trashCount: 0,
  searchMode: false,
  searchQuery: "",
  searchTruncated: false,
  filterType: "all",
  sortBy: "name-asc",
  viewMode: "grid",
  thumbSize: "md",
  showHidden: false,
  theme: "dark",
  langPref: "auto",
  genToken: 0,
  navToken: 0,
  lbToken: 0,
  lbIndex: -1,
  lbItems: [],
  lbZoom: 1,
  lbZoomFit: true,
  lbBgIdx: 0,
  lbBlobUrl: null,
  lbAbort: null,
  activeEditor: null,
  editorDidSave: false,
  thumbObserver: null,
  thumbQueue: [],
  thumbActive: 0,
  thumbMetaCache: new Map(),
  uploadCancel: false,
  uploading: false,
  uploadWake: null,
  inputModalCb: null,
  confirmModalCb: null,
  chmodTargets: [],
  chmodSpecialBits: 0,
  suppressHashLoad: false,
};

const els = {};
const $ = (id) => document.getElementById(id);

function loadStorageJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function saveStorageJson(key, val) {
  try {
    localStorage.setItem(key, JSON.stringify(val));
  } catch {
    // ignore
  }
}

function loadPrefs() {
  const p = loadStorageJson(PREF_KEY, null);
  if (p) {
    if (["grid", "list"].includes(p.viewMode)) state.viewMode = p.viewMode;
    if (["sm", "md", "lg"].includes(p.thumbSize)) state.thumbSize = p.thumbSize;
    if (typeof p.showHidden === "boolean") state.showHidden = p.showHidden;
    if (["dark", "light"].includes(p.theme)) state.theme = p.theme;
    if (typeof p.sortBy === "string") state.sortBy = p.sortBy;
    if (typeof p.langPref === "string") state.langPref = p.langPref;
  }
  const bms = loadStorageJson(USER_BOOKMARKS_KEY, []);
  state.userBookmarks = Array.isArray(bms)
    ? bms.filter((b) => b && typeof b.path === "string" && b.path.startsWith("/") && typeof b.label === "string")
    : [];
  const hl = loadStorageJson(HIGHLIGHTS_KEY, {});
  const safeHl = Object.create(null);
  if (hl && typeof hl === "object" && !Array.isArray(hl)) {
    for (const [k, v] of Object.entries(hl)) {
      if (!FORBIDDEN_KEYS.has(k) && k.startsWith("/") && VALID_HL_COLORS.has(v)) {
        safeHl[k] = v;
      }
    }
  }
  state.highlights = safeHl;
}

function savePrefs() {
  saveStorageJson(PREF_KEY, {
    viewMode: state.viewMode,
    thumbSize: state.thumbSize,
    showHidden: state.showHidden,
    theme: state.theme,
    sortBy: state.sortBy,
    langPref: state.langPref,
  });
}

function saveUserBookmarks() {
  saveStorageJson(USER_BOOKMARKS_KEY, state.userBookmarks);
}

function saveHighlights() {
  saveStorageJson(HIGHLIGHTS_KEY, state.highlights);
}

function detectInitialTheme() {
  const saved = loadStorageJson(PREF_KEY, null);
  if (saved && (saved.theme === "light" || saved.theme === "dark")) {
    state.theme = saved.theme;
    return;
  }
  const rootCls = document.documentElement.classList;
  const pfDark = rootCls.contains("pf-v6-theme-dark")
    || rootCls.contains("pf-v5-theme-dark")
    || rootCls.contains("pf-theme-dark")
    || rootCls.contains("cockpit-dark-theme");
  if (pfDark) {
    state.theme = "dark";
    return;
  }
  if (window.matchMedia && window.matchMedia("(prefers-color-scheme: light)").matches) {
    state.theme = "light";
  }
}

function applyTheme() {
  document.documentElement.setAttribute("data-theme", state.theme);
}

let toastTimer = null;
function showToast(msg) {
  els.toast.textContent = msg;
  els.toast.classList.remove("hidden");
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => els.toast.classList.add("hidden"), 2600);
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return "—";
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let val = bytes / 1024;
  let i = 0;
  while (val >= 1024 && i < units.length - 1) {
    val /= 1024;
    i++;
  }
  return `${val >= 10 ? val.toFixed(0) : val.toFixed(1)} ${units[i]}`;
}

function formatDuration(sec) {
  if (!Number.isFinite(sec) || sec <= 0) return "";
  const total = Math.round(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  return `${m}:${String(s).padStart(2, "0")}`;
}

function formatDate(epochSec) {
  if (!Number.isFinite(epochSec) || epochSec <= 0) return "—";
  return new Date(epochSec * 1000).toLocaleString(getLocale(), {
    year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
  });
}

function buildChannelUrl(absPath, mime, disposition = "inline", downloadName = null, opts = {}) {
  const filename = downloadName || absPath.split("/").pop() || "file";
  const safeName = filename.replace(/["\\\r\n;\x00-\x1f\x7f]/g, "_");
  const rawMime = typeof mime === "string" ? mime.split(";")[0].trim().toLowerCase() : "";
  let safeMime = /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/i.test(rawMime) ? rawMime : "application/octet-stream";
  const dot = filename.lastIndexOf(".");
  const ext = dot >= 0 ? filename.slice(dot).toLowerCase() : "";
  if (
    disposition === "inline"
    && !opts.allowImgSvg
    && (ACTIVE_WEB_MIMES.has(safeMime) || ACTIVE_WEB_EXTS.has(ext))
  ) {
    safeMime = "text/plain; charset=utf-8";
  }
  const payload = JSON.stringify({
    payload: "fsread1",
    binary: "raw",
    path: absPath,
    host: cockpit.transport.host,
    external: {
      "content-disposition": `${disposition}; filename="${safeName}"`,
      "content-type": safeMime,
    },
  });
  const bytes = new TextEncoder().encode(payload);
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  const csrf = cockpit.transport.csrf_token
    || (cockpit.transport.options && cockpit.transport.options["csrf-token"])
    || "";
  const base = new URL(cockpit.transport.uri("channel/" + csrf), window.location.href).pathname;
  return `${base}?${window.btoa(bin)}`;
}

async function runHelper(args, stdinText = null) {
  const proc = cockpit.spawn(["python3", state.helperPath, ...args], { err: "message" });
  if (stdinText !== null) {
    proc.input(stdinText);
  }
  const raw = await proc;
  return JSON.parse(raw);
}

async function runHelperStreamStdin(args, content) {
  const proc = cockpit.spawn(["python3", state.helperPath, ...args], { err: "message" });
  const text = String(content ?? "");
  let offset = 0;
  while (offset < text.length) {
    const end = Math.min(text.length, offset + STDIN_STREAM_CHUNK_CHARS);
    const chunk = text.slice(offset, end);
    proc.input(chunk, true);
    offset = end;
    if (offset < text.length) {
      await new Promise((r) => setTimeout(r, 0));
    }
  }
  proc.input(null, false);
  const raw = await proc;
  return JSON.parse(raw);
}

function getHashPath() {
  try {
    if (cockpit.location && cockpit.location.options && cockpit.location.options.path) {
      return cockpit.location.options.path;
    }
  } catch { /* ignore */ }
  const hash = window.location.hash || "";
  const m = hash.match(/path=([^&]+)/);
  if (m) {
    try { return decodeURIComponent(m[1]); } catch { return null; }
  }
  return null;
}

function setHashPath(dirPath, replace = false) {
  state.suppressHashLoad = true;
  try {
    if (cockpit.location) {
      if (replace && typeof cockpit.location.replace === "function") {
        cockpit.location.replace(cockpit.location.path || [], { path: dirPath });
        return;
      }
      if (!replace && typeof cockpit.location.go === "function") {
        cockpit.location.go(cockpit.location.path || [], { path: dirPath });
        return;
      }
    }
  } catch { /* fallback */ }
  finally {
    setTimeout(() => { state.suppressHashLoad = false; }, 50);
  }
  const encoded = encodeURIComponent(dirPath);
  const nextHash = `#/?path=${encoded}`;
  if (window.location.hash !== nextHash) {
    if (replace) history.replaceState(null, "", nextHash);
    else history.pushState(null, "", nextHash);
  }
}

function itemKey(entry) {
  return state.trashMode ? entry.trash_name : entry.path;
}

function iconForBookmark(icon) {
  switch (icon) {
    case "image": return "▧";
    case "video": return "▶";
    case "sparkles": return "✦";
    case "layers": return "◫";
    case "home": return "⌂";
    default: return "▸";
  }
}

function placeholderForKind(kind) {
  switch (kind) {
    case "dir": return "▸";
    case "image": return "▧";
    case "video": return "▶";
    case "audio": return "♪";
    case "pdf": return "▤";
    case "text": return "≡";
    default: return "▫";
  }
}

function createFolderSvg() {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", "40");
  svg.setAttribute("height", "40");
  svg.setAttribute("fill", "currentColor");
  svg.setAttribute("aria-hidden", "true");
  const p = document.createElementNS("http://www.w3.org/2000/svg", "path");
  p.setAttribute("d", "M3 6.5A2.5 2.5 0 0 1 5.5 4h4.17a2.5 2.5 0 0 1 1.77.73l1.33 1.27H18.5A2.5 2.5 0 0 1 21 8.5v9a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17.5v-11Z");
  svg.appendChild(p);
  return svg;
}

function kindLabel(entry) {
  if (entry.is_dir) return t("kind_dir");
  if (entry.broken) return t("kind_broken");
  switch (entry.kind) {
    case "image": return t("kind_image");
    case "video": return t("kind_video");
    case "audio": return t("kind_audio");
    case "pdf": return t("kind_pdf");
    case "text": return t("kind_text");
    default: return entry.ext ? entry.ext.slice(1).toUpperCase() : t("kind_other");
  }
}

function isPinned(path) {
  return state.userBookmarks.some((b) => b.path === path);
}

function togglePinCurrent() {
  if (state.trashMode) return;
  const idx = state.userBookmarks.findIndex((b) => b.path === state.currentDir);
  if (idx >= 0) {
    state.userBookmarks.splice(idx, 1);
    saveUserBookmarks();
    showToast(t("bm_removed"));
  } else {
    const label = state.currentDir.split("/").filter(Boolean).pop() || "/";
    state.userBookmarks.push({ label, path: state.currentDir });
    saveUserBookmarks();
    showToast(t("bm_added", { name: label }));
  }
  renderUserBookmarks();
  syncBookmarkStar();
}

function syncBookmarkStar() {
  const pinned = !state.trashMode && isPinned(state.currentDir);
  els.btnBookmarkToggle.textContent = pinned ? "★" : "☆";
  els.btnBookmarkToggle.classList.toggle("is-pinned", pinned);
}

function renderBookmarks() {
  els.bookmarks.replaceChildren();
  for (const bm of state.bookmarks) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "nav-item";
    if (!state.trashMode && state.currentDir === bm.path) btn.classList.add("active");
    btn.title = bm.path;

    const ic = document.createElement("span");
    ic.className = "nav-icon";
    ic.textContent = iconForBookmark(bm.icon);
    const label = document.createElement("span");
    label.textContent = bm.i18n_key ? t(bm.i18n_key) : bm.label;
    btn.append(ic, label);
    btn.addEventListener("click", () => loadDirectory(bm.path));
    els.bookmarks.appendChild(btn);
  }
}

function renderUserBookmarks() {
  els.userBookmarks.replaceChildren();
  if (state.userBookmarks.length === 0) {
    const empty = document.createElement("div");
    empty.className = "bm-empty";
    empty.textContent = t("bm_empty");
    els.userBookmarks.appendChild(empty);
    return;
  }
  state.userBookmarks.forEach((bm, idx) => {
    const row = document.createElement("div");
    row.className = "nav-row";
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "nav-item";
    if (!state.trashMode && state.currentDir === bm.path) btn.classList.add("active");
    btn.title = bm.path;
    const ic = document.createElement("span");
    ic.className = "nav-icon";
    ic.textContent = "★";
    const label = document.createElement("span");
    label.textContent = bm.label;
    btn.append(ic, label);
    btn.addEventListener("click", () => loadDirectory(bm.path));

    const rm = document.createElement("button");
    rm.type = "button";
    rm.className = "bm-rm";
    rm.title = t("bm_remove_title");
    rm.textContent = "×";
    rm.addEventListener("click", (ev) => {
      ev.stopPropagation();
      state.userBookmarks.splice(idx, 1);
      saveUserBookmarks();
      renderUserBookmarks();
      syncBookmarkStar();
    });

    row.append(btn, rm);
    els.userBookmarks.appendChild(row);
  });
}

function renderBreadcrumbs() {
  els.breadcrumbs.replaceChildren();
  if (state.trashMode) {
    const b = document.createElement("span");
    b.className = "crumb-btn current";
    b.textContent = `✕ ${t("trash")}`;
    els.breadcrumbs.appendChild(b);
    els.btnUp.disabled = false;
    syncBookmarkStar();
    return;
  }
  const parts = state.currentDir.split("/").filter(Boolean);
  const addCrumb = (label, targetPath, isLast) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = isLast ? "crumb-btn current" : "crumb-btn";
    b.textContent = label;
    b.title = targetPath;
    b.addEventListener("click", () => loadDirectory(targetPath));
    els.breadcrumbs.appendChild(b);
  };
  addCrumb("/", "/", parts.length === 0);
  let acc = "";
  parts.forEach((part, idx) => {
    acc += `/${part}`;
    const sep = document.createElement("span");
    sep.className = "crumb-sep";
    sep.textContent = "›";
    els.breadcrumbs.appendChild(sep);
    addCrumb(part, acc, idx === parts.length - 1);
  });
  els.breadcrumbs.scrollLeft = els.breadcrumbs.scrollWidth;
  els.pathInput.value = state.currentDir;
  els.btnUp.disabled = !state.parentDir;
  syncBookmarkStar();
}

function updateTrashBadge() {
  els.trashCount.textContent = String(state.trashCount);
  els.btnOpenTrash.classList.toggle("active", state.trashMode);
}

function updateClipboardUI() {
  const has = state.clipboard && state.clipboard.items.length > 0 && !state.trashMode;
  els.btnPaste.classList.toggle("hidden", !has);
  els.btnClearClip.classList.toggle("hidden", !has);
  if (has) {
    const verb = state.clipboard.mode === "cut" ? t("verb_move") : t("verb_copy");
    els.btnPaste.textContent = t("paste_count", { n: state.clipboard.items.length, verb });
  }
}

function clearSelection() {
  state.selected.clear();
  state.lastSelectedIdx = -1;
  syncSelectionBar();
  updateSelectionClasses();
}

function getSelectedEntries() {
  return state.filtered.filter((e) => state.selected.has(itemKey(e)));
}

function syncSelectionBar() {
  const count = state.selected.size;
  els.selectionBar.classList.toggle("hidden", count === 0);
  els.container.classList.toggle("has-selection", count > 0);
  if (count === 0) return;

  els.selCount.textContent = t("sel_count", { n: count });
  els.selNormalActions.classList.toggle("hidden", state.trashMode);
  els.selTrashActions.classList.toggle("hidden", !state.trashMode);
  els.btnSelRename.disabled = count !== 1;
}

function updateSelectionClasses() {
  els.container.querySelectorAll("[data-item-key]").forEach((node) => {
    const isSel = state.selected.has(node.dataset.itemKey);
    node.classList.toggle("selected", isSel);
    const listChk = node.querySelector(".list-check");
    if (listChk) listChk.textContent = isSel ? "✓" : "";
  });
}

function toggleSelectAt(idx, entry, { ctrl, shift }) {
  const key = itemKey(entry);
  if (shift && state.lastSelectedIdx >= 0 && state.lastSelectedIdx < state.filtered.length) {
    const a = Math.min(state.lastSelectedIdx, idx);
    const b = Math.max(state.lastSelectedIdx, idx);
    if (!ctrl) state.selected.clear();
    for (let i = a; i <= b; i++) state.selected.add(itemKey(state.filtered[i]));
  } else if (ctrl) {
    if (state.selected.has(key)) state.selected.delete(key);
    else state.selected.add(key);
    state.lastSelectedIdx = idx;
  } else {
    if (state.selected.has(key) && state.selected.size === 1) {
      state.selected.clear();
      state.lastSelectedIdx = -1;
    } else {
      state.selected.clear();
      state.selected.add(key);
      state.lastSelectedIdx = idx;
    }
  }
  syncSelectionBar();
  updateSelectionClasses();
}

function cancelPendingThumbs() {
  state.genToken += 1;
  state.thumbQueue = [];
  if (state.thumbObserver) {
    state.thumbObserver.disconnect();
    state.thumbObserver = null;
  }
}

function updateCounts() {
  const counts = { all: 0, highlighted: 0, image: 0, video: 0, audio: 0, pdf: 0, text: 0 };
  for (const e of state.entries) {
    counts.all += 1;
    if (!state.trashMode && state.highlights[e.path]) counts.highlighted += 1;
    if (e.kind in counts) counts[e.kind] += 1;
  }
  for (const [k, v] of Object.entries(counts)) {
    const node = document.querySelector(`[data-count="${k}"]`);
    if (node) node.textContent = String(v);
  }
}

function sortEntries(list) {
  const arr = list.slice();
  const [field, dir] = state.sortBy.split("-");
  const mul = dir === "desc" ? -1 : 1;
  arr.sort((a, b) => {
    if (a.is_dir !== b.is_dir) return a.is_dir ? -1 : 1;
    if (state.trashMode && field === "mtime") {
      return (a.deletion_date || "").localeCompare(b.deletion_date || "") * mul;
    }
    if (field === "name") return a.name.localeCompare(b.name, getLocale(), { numeric: true, sensitivity: "base" }) * mul;
    if (field === "mtime") return ((a.mtime || 0) - (b.mtime || 0)) * mul;
    if (field === "size") return ((a.size || 0) - (b.size || 0)) * mul;
    return 0;
  });
  return arr;
}

function computeFiltered() {
  const q = state.searchMode ? "" : els.searchInput.value.trim().toLowerCase();
  const out = state.entries.filter((e) => {
    if (state.filterType === "highlighted") {
      if (state.trashMode || !state.highlights[e.path]) return false;
    } else if (state.filterType !== "all" && e.kind !== state.filterType) {
      return false;
    }
    if (q && !e.name.toLowerCase().includes(q) && !(e.original_path || "").toLowerCase().includes(q)) return false;
    return true;
  });
  state.filtered = sortEntries(out);
  if (state.selected.size > 0) {
    const visibleKeys = new Set(state.filtered.map((e) => itemKey(e)));
    for (const k of Array.from(state.selected)) {
      if (!visibleKeys.has(k)) state.selected.delete(k);
    }
  }
}

function enqueueThumb(entry, imgEl, badgeEl, metaEl, token) {
  state.thumbQueue.push({ entry, imgEl, badgeEl, metaEl, token });
  drainThumbQueue();
}

function drainThumbQueue() {
  while (state.thumbActive < MAX_THUMB_CONCURRENCY && state.thumbQueue.length > 0) {
    const job = state.thumbQueue.shift();
    if (job.token !== state.genToken) continue;
    state.thumbActive += 1;
    processThumbJob(job).finally(() => {
      state.thumbActive -= 1;
      drainThumbQueue();
    });
  }
}

async function processThumbJob({ entry, imgEl, badgeEl, metaEl, token }) {
  if (token !== state.genToken || !imgEl.isConnected) return;
  const isSvg = entry.ext === ".svg";
  const showDirectImage = () => {
    imgEl.src = buildChannelUrl(entry.path, entry.mime, "inline", entry.name, { allowImgSvg: isSvg });
    imgEl.classList.remove("hidden");
    const ph = imgEl.parentElement.querySelector(".card-placeholder, .list-ph");
    if (ph) ph.classList.add("hidden");
  };
  if (entry.kind === "image" && (isSvg || entry.size <= DIRECT_IMG_MAX_BYTES || !state.capabilities.ffmpeg)) {
    showDirectImage();
    return;
  }
  if (!state.capabilities.ffmpeg) return;
  try {
    const res = await runHelper(["thumb", "--width", "420", "--", entry.path]);
    if (token !== state.genToken || !imgEl.isConnected) return;
    if (res && res.missing_ffmpeg) {
      state.capabilities.ffmpeg = false;
      if (entry.kind === "image") showDirectImage();
      return;
    }
    if (!res || !res.ok || !res.thumb_path) return;
    imgEl.src = buildChannelUrl(res.thumb_path, res.direct ? entry.mime : "image/jpeg", "inline", entry.name, { allowImgSvg: Boolean(res.direct && entry.ext === ".svg") });
    imgEl.classList.remove("hidden");
    const ph = imgEl.parentElement.querySelector(".card-placeholder, .list-ph");
    if (ph) ph.classList.add("hidden");
    if (res.meta && res.meta.ok) {
      state.thumbMetaCache.set(entry.path, res.meta);
      if (badgeEl && res.meta.duration) {
        badgeEl.textContent = formatDuration(res.meta.duration);
        badgeEl.classList.remove("hidden");
      }
      if (metaEl && res.meta.width && res.meta.height) {
        metaEl.textContent = `${res.meta.width}×${res.meta.height} · ${formatBytes(entry.size)}`;
      }
    }
  } catch { /* keep placeholder */ }
}

function setupThumbObserver() {
  const token = state.genToken;
  const bind = (node) => {
    const idx = Number(node.dataset.thumbIdx);
    const entry = state.filtered[idx];
    if (!entry) return;
    enqueueThumb(
      entry,
      node.querySelector("img"),
      node.querySelector(".thumb-badge"),
      node.closest(".card")?.querySelector(".card-meta") || null,
      token
    );
  };
  if (!("IntersectionObserver" in window)) {
    document.querySelectorAll("[data-thumb-idx]").forEach(bind);
    return;
  }
  state.thumbObserver = new IntersectionObserver((items, obs) => {
    for (const item of items) {
      if (!item.isIntersecting) continue;
      obs.unobserve(item.target);
      if (token !== state.genToken) return;
      bind(item.target);
    }
  }, { root: els.contentArea, rootMargin: "240px 0px" });
  document.querySelectorAll("[data-thumb-idx]").forEach((n) => state.thumbObserver.observe(n));
}

function relSubpath(absPath) {
  if (!state.searchMode || state.trashMode) return "";
  const prefix = state.currentDir.endsWith("/") ? state.currentDir : `${state.currentDir}/`;
  const rel = absPath.startsWith(prefix) ? absPath.slice(prefix.length) : absPath;
  const idx = rel.lastIndexOf("/");
  return idx >= 0 ? rel.slice(0, idx) : ".";
}

function renderEntries() {
  cancelPendingThumbs();
  computeFiltered();
  updateCounts();

  const totalDirs = state.filtered.filter((e) => e.is_dir).length;
  const totalFiles = state.filtered.length - totalDirs;
  if (state.trashMode) {
    els.statusText.textContent = t("status_trash_count", { n: state.filtered.length });
  } else {
    const prefix = state.searchMode ? t("status_search_prefix", { q: state.searchQuery }) : "";
    const trunc = state.searchMode && state.searchTruncated ? t("status_truncated") : "";
    els.statusText.textContent = t("status_dir_counts", { prefix, dirs: totalDirs, files: totalFiles, trunc });
  }
  els.searchBadge.classList.toggle("hidden", !state.searchMode || state.trashMode);
  if (state.searchMode) els.searchBadge.textContent = t("badge_recursive");

  els.container.replaceChildren();
  if (state.filtered.length === 0) {
    els.container.className = "";
    const empty = document.createElement("div");
    empty.className = "empty-state";
    const icon = document.createElement("div");
    icon.className = "empty-icon";
    icon.textContent = "∅";
    const msg = document.createElement("div");
    msg.textContent = state.trashMode ? t("empty_trash_msg") : t("empty_filter_msg");
    empty.append(icon, msg);
    els.container.appendChild(empty);
    syncSelectionBar();
    return;
  }

  const effectiveView = state.trashMode ? "list" : state.viewMode;

  if (effectiveView === "grid") {
    els.container.className = `entries-grid size-${state.thumbSize}`;
    state.filtered.forEach((entry, idx) => {
      const key = itemKey(entry);
      const hl = state.highlights[entry.path] || "";
      const card = document.createElement("div");
      card.className = `card${hl ? ` hl-${hl}` : ""}${state.selected.has(key) ? " selected" : ""}`;
      card.dataset.itemKey = key;
      card.title = `${entry.path}${entry.mode ? ` (${entry.mode})` : ""}`;

      const chk = document.createElement("div");
      chk.className = "item-check";
      chk.textContent = "✓";
      chk.title = t("select_title");
      chk.addEventListener("click", (ev) => {
        ev.stopPropagation();
        toggleSelectAt(idx, entry, { ctrl: true, shift: ev.shiftKey });
      });
      card.appendChild(chk);

      if (hl) {
        const dot = document.createElement("span");
        dot.className = "hl-dot-badge";
        card.appendChild(dot);
      }

      const thumb = document.createElement("div");
      thumb.className = `card-thumb is-${entry.kind}${entry.ext === ".svg" ? " is-svg" : ""}`;
      const ph = document.createElement("span");
      ph.className = "card-placeholder";
      if (entry.kind === "dir") ph.appendChild(createFolderSvg());
      else ph.textContent = placeholderForKind(entry.kind);
      thumb.appendChild(ph);

      if ((entry.kind === "image" || entry.kind === "video") && !entry.broken) {
        thumb.dataset.thumbIdx = String(idx);
        const img = document.createElement("img");
        img.alt = entry.name;
        img.className = "hidden";
        img.decoding = "async";
        img.addEventListener("error", () => {
          img.classList.add("hidden");
          ph.classList.remove("hidden");
        });
        thumb.appendChild(img);
      }
      if (!entry.is_dir && entry.ext) {
        const extBadge = document.createElement("span");
        extBadge.className = "thumb-ext";
        extBadge.textContent = entry.ext.slice(1);
        thumb.appendChild(extBadge);
      }
      if (entry.kind === "video") {
        const play = document.createElement("div");
        play.className = "play-overlay";
        const pc = document.createElement("span");
        pc.className = "play-circle";
        pc.textContent = "▶";
        play.appendChild(pc);
        thumb.appendChild(play);
        const durBadge = document.createElement("span");
        durBadge.className = "thumb-badge hidden";
        const cached = state.thumbMetaCache.get(entry.path);
        if (cached && cached.duration) {
          durBadge.textContent = formatDuration(cached.duration);
          durBadge.classList.remove("hidden");
        }
        thumb.appendChild(durBadge);
      }

      const body = document.createElement("div");
      body.className = "card-body";
      const name = document.createElement("div");
      name.className = "card-name";
      name.textContent = entry.name;
      const meta = document.createElement("div");
      meta.className = "card-meta";
      if (entry.is_dir) {
        meta.textContent = entry.mode ? `${t("kind_dir")} · ${entry.mode}` : t("kind_dir");
      } else {
        const cached = state.thumbMetaCache.get(entry.path);
        meta.textContent = cached && cached.width && cached.height
          ? `${cached.width}×${cached.height} · ${formatBytes(entry.size)}`
          : `${kindLabel(entry)} · ${formatBytes(entry.size)}`;
      }
      body.append(name, meta);
      const sub = relSubpath(entry.path);
      if (sub) {
        const sp = document.createElement("div");
        sp.className = "card-subpath";
        sp.textContent = sub;
        body.appendChild(sp);
      }

      card.append(thumb, body);
      attachLongPress(card, idx, entry);
      card.addEventListener("click", (ev) => {
        if (Date.now() - Number(card.dataset.longPressAt || 0) < 700) return;
        if (ev.ctrlKey || ev.metaKey || ev.shiftKey) {
          toggleSelectAt(idx, entry, { ctrl: ev.ctrlKey || ev.metaKey, shift: ev.shiftKey });
          return;
        }
        handleEntryOpen(entry);
      });
      card.addEventListener("contextmenu", (ev) => openContextMenu(ev, idx, entry));
      els.container.appendChild(card);
    });
  } else {
    els.container.className = "entries-list";
    const hdr = document.createElement("div");
    const makeHdrCell = (text, cls = "") => {
      const d = document.createElement("div");
      if (cls) d.className = cls;
      if (text) d.textContent = text;
      return d;
    };
    if (state.trashMode) {
      hdr.className = "list-row trash-row list-header";
      hdr.append(
        makeHdrCell(""), makeHdrCell(""),
        makeHdrCell(t("hdr_name_orig")),
        makeHdrCell(t("hdr_deleted"), "list-col-hide-sm"),
        makeHdrCell(t("hdr_size"))
      );
    } else {
      hdr.className = "list-row list-header";
      hdr.append(
        makeHdrCell(""), makeHdrCell(""),
        makeHdrCell(t("hdr_name")),
        makeHdrCell(t("hdr_type"), "list-col-hide-sm"),
        makeHdrCell(t("hdr_size")),
        makeHdrCell(t("hdr_perms"), "list-col-hide-sm"),
        makeHdrCell(t("hdr_modified"), "list-col-hide-sm")
      );
    }
    els.container.appendChild(hdr);

    state.filtered.forEach((entry, idx) => {
      const key = itemKey(entry);
      const hl = !state.trashMode ? (state.highlights[entry.path] || "") : "";
      const row = document.createElement("div");
      row.className = `list-row${state.trashMode ? " trash-row" : ""}${hl ? ` hl-${hl}` : ""}${state.selected.has(key) ? " selected" : ""}`;
      row.dataset.itemKey = key;
      row.title = state.trashMode ? entry.original_path : entry.path;

      const chk = document.createElement("div");
      chk.className = "list-check";
      chk.textContent = state.selected.has(key) ? "✓" : "";
      chk.addEventListener("click", (ev) => {
        ev.stopPropagation();
        toggleSelectAt(idx, entry, { ctrl: true, shift: ev.shiftKey });
        chk.textContent = state.selected.has(key) ? "✓" : "";
      });

      const thumb = document.createElement("div");
      thumb.className = "list-thumb";
      const ph = document.createElement("span");
      ph.className = "list-ph";
      if (entry.kind === "dir") {
        const icon = createFolderSvg();
        icon.setAttribute("width", "20");
        icon.setAttribute("height", "20");
        ph.appendChild(icon);
      } else {
        ph.textContent = placeholderForKind(entry.kind);
      }
      thumb.appendChild(ph);

      if (!state.trashMode && (entry.kind === "image" || entry.kind === "video") && !entry.broken) {
        thumb.dataset.thumbIdx = String(idx);
        const img = document.createElement("img");
        img.alt = entry.name;
        img.className = "hidden";
        img.decoding = "async";
        img.addEventListener("error", () => {
          img.classList.add("hidden");
          ph.classList.remove("hidden");
        });
        thumb.appendChild(img);
      }

      const nameWrap = document.createElement("div");
      nameWrap.className = "list-name-wrap";
      const nameEl = document.createElement("div");
      nameEl.className = "list-name";
      nameEl.textContent = entry.name;
      nameWrap.appendChild(nameEl);
      if (state.trashMode) {
        const sp = document.createElement("div");
        sp.className = "card-subpath";
        sp.textContent = entry.original_path || "";
        nameWrap.appendChild(sp);
      } else {
        const sub = relSubpath(entry.path);
        if (sub) {
          const sp = document.createElement("div");
          sp.className = "card-subpath";
          sp.textContent = sub;
          nameWrap.appendChild(sp);
        }
      }

      if (state.trashMode) {
        const dateEl = document.createElement("div");
        dateEl.className = "list-cell list-col-hide-sm";
        dateEl.textContent = (entry.deletion_date || "—").replace("T", " ");
        const sizeEl = document.createElement("div");
        sizeEl.className = "list-cell";
        sizeEl.textContent = formatBytes(entry.size);
        row.append(chk, thumb, nameWrap, dateEl, sizeEl);
      } else {
        const typeEl = document.createElement("div");
        typeEl.className = "list-cell list-col-hide-sm";
        typeEl.textContent = kindLabel(entry);
        const sizeEl = document.createElement("div");
        sizeEl.className = "list-cell";
        sizeEl.textContent = entry.is_dir ? "—" : formatBytes(entry.size);
        const modeEl = document.createElement("div");
        modeEl.className = "list-cell list-mono list-col-hide-sm";
        modeEl.textContent = entry.mode || "—";
        modeEl.title = `${entry.mode_rwx || ""} ${entry.owner || ""}:${entry.group || ""}`;
        const dateEl = document.createElement("div");
        dateEl.className = "list-cell list-col-hide-sm";
        dateEl.textContent = formatDate(entry.mtime);
        row.append(chk, thumb, nameWrap, typeEl, sizeEl, modeEl, dateEl);
      }

      attachLongPress(row, idx, entry);
      row.addEventListener("click", (ev) => {
        if (Date.now() - Number(row.dataset.longPressAt || 0) < 700) return;
        if (state.trashMode || ev.ctrlKey || ev.metaKey || ev.shiftKey) {
          toggleSelectAt(idx, entry, { ctrl: state.trashMode || ev.ctrlKey || ev.metaKey, shift: ev.shiftKey });
          chk.textContent = state.selected.has(key) ? "✓" : "";
          return;
        }
        handleEntryOpen(entry);
      });
      row.addEventListener("contextmenu", (ev) => openContextMenu(ev, idx, entry));
      els.container.appendChild(row);
    });
  }

  syncSelectionBar();
  if (!state.trashMode) setupThumbObserver();
}

function showError(msg) {
  cancelPendingThumbs();
  els.container.className = "";
  els.container.replaceChildren();
  const box = document.createElement("div");
  box.className = "empty-state error";
  const ic = document.createElement("div");
  ic.className = "empty-icon";
  ic.textContent = "!";
  const txt = document.createElement("div");
  txt.textContent = msg;
  box.append(ic, txt);
  els.container.appendChild(box);
  els.statusText.textContent = msg;
}

async function loadDirectory(targetPath, opts = {}) {
  const myNav = ++state.navToken;
  state.trashMode = false;
  state.searchMode = false;
  state.searchQuery = "";
  state.searchTruncated = false;
  els.fileActionsBar.classList.remove("hidden");
  els.trashActionsBar.classList.add("hidden");
  els.btnSearchClear.classList.add("hidden");
  clearSelection();
  els.statusText.textContent = t("status_loading_dir");

  try {
    const args = ["list"];
    if (state.showHidden) args.push("--show-hidden");
    args.push("--", targetPath);
    const res = await runHelper(args);
    if (myNav !== state.navToken) return;
    if (!res || !res.ok) {
      showError((res && res.error) || t("err_generic_dir"));
      return;
    }
    state.home = res.home || state.home;
    state.currentDir = res.current;
    state.parentDir = res.parent;
    if (res.capabilities && typeof res.capabilities === "object") {
      state.capabilities = {
        ffmpeg: Boolean(res.capabilities.ffmpeg),
        ffprobe: Boolean(res.capabilities.ffprobe),
      };
    }
    state.bookmarks = Array.isArray(res.bookmarks) ? res.bookmarks : state.bookmarks;
    state.entries = Array.isArray(res.entries) ? res.entries : [];
    state.trashCount = Number(res.trash_count) || 0;

    if (!opts.fromHistory) {
      setHashPath(state.currentDir, Boolean(opts.replaceHistory));
    }
    renderBookmarks();
    renderUserBookmarks();
    renderBreadcrumbs();
    updateTrashBadge();
    updateClipboardUI();
    renderEntries();
  } catch (err) {
    if (myNav !== state.navToken) return;
    showError(t("err_helper_exec", { err: err.message || err }));
  }
}

async function loadTrash() {
  const myNav = ++state.navToken;
  state.trashMode = true;
  state.searchMode = false;
  els.fileActionsBar.classList.add("hidden");
  els.trashActionsBar.classList.remove("hidden");
  clearSelection();
  updateTrashBadge();
  updateClipboardUI();
  renderBookmarks();
  renderUserBookmarks();
  renderBreadcrumbs();
  els.statusText.textContent = t("status_loading_trash");
  try {
    const res = await runHelper(["trash-list"]);
    if (myNav !== state.navToken) return;
    if (!res || !res.ok) {
      showError((res && res.error) || t("err_generic_trash"));
      return;
    }
    state.entries = Array.isArray(res.entries) ? res.entries : [];
    state.trashCount = Number(res.trash_count) || state.entries.length;
    updateTrashBadge();
    renderEntries();
  } catch (err) {
    if (myNav !== state.navToken) return;
    showError(t("err_helper_exec", { err: err.message || err }));
  }
}

async function runRecursiveSearch() {
  if (state.trashMode) return;
  const q = els.searchInput.value.trim();
  const mediaOnly = state.filterType === "image" || state.filterType === "video" || state.filterType === "audio";
  if (!q && !mediaOnly) {
    showToast(t("search_need_query"));
    return;
  }
  const myNav = ++state.navToken;
  state.searchMode = true;
  state.searchQuery = q || state.filterType;
  clearSelection();
  els.btnSearchClear.classList.remove("hidden");
  els.statusText.textContent = t("status_searching", { dir: state.currentDir });
  try {
    const args = ["search", "--max", "200"];
    if (mediaOnly) args.push("--media-only");
    if (state.showHidden) args.push("--show-hidden");
    args.push("--", state.currentDir, q);
    const res = await runHelper(args);
    if (myNav !== state.navToken) return;
    if (!res || !res.ok) {
      showError((res && res.error) || t("err_generic_search"));
      return;
    }
    state.entries = Array.isArray(res.entries) ? res.entries : [];
    state.searchTruncated = Boolean(res.truncated);
    renderEntries();
  } catch (err) {
    if (myNav !== state.navToken) return;
    showError(t("err_helper_exec", { err: err.message || err }));
  }
}

function reloadCurrentView() {
  if (state.trashMode) loadTrash();
  else if (state.searchMode) runRecursiveSearch();
  else loadDirectory(state.currentDir);
}

/* ---- Context menu ---- */
function closeContextMenu() {
  els.contextMenu.classList.add("hidden");
  els.contextMenu.replaceChildren();
}

function addCtxBtn(label, onClick, isDanger = false) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = `ctx-item${isDanger ? " danger" : ""}`;
  b.textContent = label;
  b.addEventListener("click", () => {
    closeContextMenu();
    onClick();
  });
  els.contextMenu.appendChild(b);
}

let lastLongPressAt = 0;

function attachLongPress(el, idx, entry) {
  let timer = null;
  let startX = 0;
  let startY = 0;
  const clear = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };
  el.addEventListener("touchstart", (ev) => {
    if (ev.touches.length !== 1) {
      clear();
      return;
    }
    const touch = ev.touches[0];
    startX = touch.clientX;
    startY = touch.clientY;
    clear();
    timer = setTimeout(() => {
      timer = null;
      const now = Date.now();
      lastLongPressAt = now;
      el.dataset.longPressAt = String(now);
      openContextMenu({ preventDefault() {}, stopPropagation() {}, clientX: startX, clientY: startY }, idx, entry);
    }, 480);
  }, { passive: true });
  el.addEventListener("touchmove", (ev) => {
    if (timer === null || !ev.touches.length) return;
    const touch = ev.touches[0];
    if (Math.hypot(touch.clientX - startX, touch.clientY - startY) > 10) clear();
  }, { passive: true });
  el.addEventListener("touchend", clear, { passive: true });
  el.addEventListener("touchcancel", clear, { passive: true });
}

function openContextMenu(ev, idx, entry) {
  ev.preventDefault();
  ev.stopPropagation();
  const key = itemKey(entry);
  if (!state.selected.has(key)) {
    state.selected.clear();
    state.selected.add(key);
    state.lastSelectedIdx = idx;
    syncSelectionBar();
    updateSelectionClasses();
  }
  const items = getSelectedEntries();
  els.contextMenu.replaceChildren();

  if (state.trashMode) {
    addCtxBtn(t("ctx_restore_n", { n: items.length }), () => restoreTrashItems(items));
    addCtxBtn(t("ctx_delete_perm"), () => confirmDeleteTrash(items), true);
  } else {
    if (items.length === 1) {
      addCtxBtn(entry.is_dir ? t("ctx_open_dir") : (entry.kind === "text" ? t("ctx_open_editor") : t("ctx_preview")), () => handleEntryOpen(entry));
      if (!entry.is_dir && entry.kind !== "video" && entry.kind !== "audio" && entry.kind !== "pdf" && entry.kind !== "text") {
        addCtxBtn(t("ctx_edit_text"), () => openEntryInEditor(entry));
      }
      if (entry.is_dir) {
        addCtxBtn(isPinned(entry.path) ? t("ctx_pin_remove") : t("ctx_pin_add"), () => {
          const i = state.userBookmarks.findIndex((b) => b.path === entry.path);
          if (i >= 0) state.userBookmarks.splice(i, 1);
          else state.userBookmarks.push({ label: entry.name, path: entry.path });
          saveUserBookmarks();
          renderUserBookmarks();
          showToast(i >= 0 ? t("bm_removed") : t("bm_added", { name: entry.name }));
        });
      }
    }
    addCtxBtn(items.length === 1 && !entry.is_dir ? t("download") : t("ctx_download_zip"), () => downloadEntries(items));
    addCtxBtn(t("copy_path"), () => copyText(items.map((x) => x.path).join("\n")));
    const sep1 = document.createElement("div");
    sep1.className = "ctx-sep";
    els.contextMenu.appendChild(sep1);

    addCtxBtn(t("copy"), () => setClipboard("copy", items));
    addCtxBtn(t("cut"), () => setClipboard("cut", items));
    if (items.length === 1) addCtxBtn(t("rename"), () => promptRename(entry));
    addCtxBtn(t("ctx_chmod"), () => openChmodModal(items));

    const sep2 = document.createElement("div");
    sep2.className = "ctx-sep";
    els.contextMenu.appendChild(sep2);

    const crow = document.createElement("div");
    crow.className = "ctx-colors";
    for (const c of HL_COLORS) {
      const dot = document.createElement("button");
      dot.type = "button";
      dot.className = `color-dot ${c.cls}`;
      dot.title = t(c.titleKey);
      dot.addEventListener("click", () => {
        closeContextMenu();
        applyHighlight(items, c.id);
      });
      crow.appendChild(dot);
    }
    els.contextMenu.appendChild(crow);

    const sep3 = document.createElement("div");
    sep3.className = "ctx-sep";
    els.contextMenu.appendChild(sep3);
    addCtxBtn(t("ctx_move_trash"), () => confirmMoveToTrash(items), true);
  }

  els.contextMenu.classList.remove("hidden");
  const mw = els.contextMenu.offsetWidth || 220;
  const mh = els.contextMenu.offsetHeight || 260;
  const x = Math.min(window.innerWidth - mw - 10, ev.clientX);
  const y = Math.min(window.innerHeight - mh - 10, ev.clientY);
  els.contextMenu.style.left = `${Math.max(8, x)}px`;
  els.contextMenu.style.top = `${Math.max(8, y)}px`;
}

/* ---- Modals ---- */
function closeModal(id) {
  $(id).classList.add("hidden");
  if (id === "modal-input") state.inputModalCb = null;
  if (id === "modal-confirm") state.confirmModalCb = null;
  if (id === "modal-chmod") state.chmodTargets = [];
}

function migratePathRefs(oldPath, newPath) {
  if (!oldPath || !newPath || oldPath === newPath) return;
  const oldPref = oldPath.endsWith("/") ? oldPath : `${oldPath}/`;
  let hlChanged = false;
  const nextHl = Object.create(null);
  for (const [k, v] of Object.entries(state.highlights)) {
    if (k === oldPath) {
      nextHl[newPath] = v;
      hlChanged = true;
    } else if (k.startsWith(oldPref)) {
      nextHl[newPath + k.slice(oldPath.length)] = v;
      hlChanged = true;
    } else {
      nextHl[k] = v;
    }
  }
  if (hlChanged) {
    state.highlights = nextHl;
    saveHighlights();
  }

  let bmChanged = false;
  const newLabel = newPath.split("/").filter(Boolean).pop() || "/";
  state.userBookmarks = state.userBookmarks.map((bm) => {
    if (bm.path === oldPath) {
      bmChanged = true;
      return { ...bm, path: newPath, label: newLabel };
    }
    if (bm.path.startsWith(oldPref)) {
      bmChanged = true;
      return { ...bm, path: newPath + bm.path.slice(oldPath.length) };
    }
    return bm;
  });
  if (bmChanged) {
    saveUserBookmarks();
    renderUserBookmarks();
  }
}

function openInputModal({ title, desc, initial, submitLabel, onSubmit }) {
  els.miTitle.textContent = title;
  els.miDesc.textContent = desc || "";
  els.miInput.value = initial || "";
  els.miSubmit.textContent = submitLabel || "Aceptar";
  state.inputModalCb = onSubmit;
  els.modalInput.classList.remove("hidden");
  setTimeout(() => {
    els.miInput.focus();
    const dot = els.miInput.value.lastIndexOf(".");
    if (dot > 0) els.miInput.setSelectionRange(0, dot);
    else els.miInput.select();
  }, 20);
}

function openConfirmModal({ title, desc, confirmLabel, onConfirm }) {
  els.mfTitle.textContent = title;
  els.mfDesc.textContent = desc;
  els.mfConfirm.textContent = confirmLabel || "Confirmar";
  state.confirmModalCb = onConfirm;
  els.modalConfirm.classList.remove("hidden");
}

/* ---- File operations ---- */
function applyHighlight(items, color) {
  for (const e of items) {
    if (color) state.highlights[e.path] = color;
    else delete state.highlights[e.path];
  }
  saveHighlights();
  renderEntries();
  showToast(color ? t("toast_hl_on") : t("toast_hl_off"));
}

function setClipboard(mode, items) {
  state.clipboard = { mode, items: items.map((e) => ({ path: e.path, name: e.name })) };
  updateClipboardUI();
  showToast(t("toast_clip", { n: items.length, mode: mode === "cut" ? t("toast_clip_cut") : t("toast_clip_copy") }));
}

async function pasteClipboard() {
  if (!state.clipboard || state.clipboard.items.length === 0 || state.trashMode) return;
  const cmd = state.clipboard.mode === "cut" ? "move" : "copy";
  const srcs = state.clipboard.items.map((x) => x.path);
  try {
    const res = await runHelper([cmd, "--dest", state.currentDir, "--on-conflict", "rename"], JSON.stringify(srcs));
    if (!res || !res.ok) {
      showToast((res && res.error) || (res?.errors?.[0]) || t("err_generic_dir"));
      return;
    }
    const okCount = (res.done || []).length;
    const errCount = (res.errors || []).length;
    if (cmd === "move" && Array.isArray(res.done)) {
      for (const mv of res.done) migratePathRefs(mv.src, mv.dst);
      state.clipboard = null;
      updateClipboardUI();
    }
    const err = errCount ? t("err_partial", { n: errCount, msg: res.errors[0] }) : "";
    showToast(t("toast_paste_done", { n: okCount, action: cmd === "move" ? t("toast_moved") : t("toast_copied_items"), err }));
    reloadCurrentView();
  } catch (err) {
    showToast(t("err_helper_exec", { err: err.message || err }));
  }
}

function promptNewFolder() {
  if (state.trashMode) return;
  openInputModal({
    title: t("modal_new_folder_title"),
    desc: t("modal_create_in", { dir: state.currentDir }),
    initial: "",
    submitLabel: t("modal_create"),
    onSubmit: async (name) => {
      const res = await runHelper(["mkdir", "--", state.currentDir, name]);
      if (!res.ok) showToast(res.error || t("err_generic_dir"));
      else { showToast(t("toast_folder_created", { name })); reloadCurrentView(); }
    },
  });
}

function promptNewFile() {
  if (state.trashMode) return;
  openInputModal({
    title: t("modal_new_file_title"),
    desc: t("modal_create_in", { dir: state.currentDir }),
    initial: "new-file.txt",
    submitLabel: t("modal_create_edit"),
    onSubmit: async (name) => {
      const res = await runHelper(["touch", "--", state.currentDir, name]);
      if (!res.ok) {
        showToast(res.error || t("err_generic_dir"));
        return;
      }
      await loadDirectory(state.currentDir);
      const created = state.entries.find((e) => e.path === res.path);
      if (created) openEntryInEditor(created);
    },
  });
}

function promptRename(entry) {
  openInputModal({
    title: t("modal_rename_title"),
    desc: t("modal_rename_desc", { name: entry.name }),
    initial: entry.name,
    submitLabel: t("rename"),
    onSubmit: async (newName) => {
      if (newName === entry.name) return;
      const oldPath = entry.path;
      const res = await runHelper(["rename", "--", oldPath, newName]);
      if (!res.ok) {
        showToast(res.error || t("err_generic_dir"));
        return;
      }
      if (res.path) migratePathRefs(oldPath, res.path);
      showToast(t("toast_renamed", { name: newName }));
      reloadCurrentView();
    },
  });
}

function openChmodModal(items) {
  state.chmodTargets = items;
  const hasDir = items.some((e) => e.is_dir);
  const firstMode = items[0]?.mode || (hasDir ? "0755" : "0644");
  els.mcDesc.textContent = items.length === 1
    ? `${items[0].name} (${items[0].owner || "?"}:${items[0].group || "?"})`
    : t("modal_chmod_multi", { n: items.length });
  els.mcOctal.value = firstMode;
  els.mcRecWrap.classList.toggle("hidden", !hasDir);
  els.mcRecursive.checked = false;
  syncChmodCheckboxesFromOctal();
  els.modalChmod.classList.remove("hidden");
}

function syncChmodCheckboxesFromOctal() {
  const s = els.mcOctal.value.trim();
  const val = /^[0-7]{3,4}$/.test(s) ? parseInt(s, 8) : 0;
  state.chmodSpecialBits = val & 0o7000;
  els.modalChmod.querySelectorAll("[data-bit]").forEach((cb) => {
    const bit = Number(cb.dataset.bit);
    cb.checked = (val & bit) !== 0;
  });
}

function syncChmodOctalFromCheckboxes() {
  let val = state.chmodSpecialBits || 0;
  els.modalChmod.querySelectorAll("[data-bit]").forEach((cb) => {
    if (cb.checked) val |= Number(cb.dataset.bit);
  });
  els.mcOctal.value = val.toString(8).padStart(4, "0");
}

async function applyChmod(ev) {
  ev.preventDefault();
  const mode = els.mcOctal.value.trim();
  if (!/^[0-7]{3,4}$/.test(mode)) {
    showToast(t("toast_chmod_invalid"));
    return;
  }
  const paths = state.chmodTargets.map((e) => e.path);
  const args = ["chmod"];
  if (els.mcRecursive.checked) args.push("--recursive");
  args.push(mode);
  try {
    const res = await runHelper(args, JSON.stringify(paths));
    closeModal("modal-chmod");
    if (!res.ok) showToast(res.error || (res.errors?.[0]) || t("toast_chmod_invalid"));
    else {
      const errCnt = (res.errors || []).length;
      const err = errCnt ? t("err_partial", { n: errCnt, msg: res.errors[0] }) : "";
      showToast(t("toast_chmod_ok", { mode: res.mode, n: res.changed, err }));
      reloadCurrentView();
    }
  } catch (err) {
    showToast(t("err_helper_exec", { err: err.message || err }));
  }
}

function confirmMoveToTrash(items) {
  if (items.length === 0) return;
  const label = items.length === 1 ? `'${items[0].name}'` : t("n_items", { n: items.length });
  openConfirmModal({
    title: t("modal_trash_title"),
    desc: t("modal_trash_desc", { label }),
    confirmLabel: t("modal_trash_btn"),
    onConfirm: async () => {
      const res = await runHelper(["trash"], JSON.stringify(items.map((e) => e.path)));
      if (res.trashed) {
        res.trashed.forEach((tr) => { delete state.highlights[tr.src]; });
        saveHighlights();
      }
      if (typeof res.trash_count === "number") {
        state.trashCount = res.trash_count;
        updateTrashBadge();
      }
      if (!res.ok) showToast(res.error || (res.errors?.[0]) || t("err_generic_trash"));
      else {
        const errCnt = (res.errors || []).length;
        const err = errCnt ? t("err_partial", { n: errCnt, msg: res.errors[0] }) : "";
        showToast(t("toast_trashed", { n: res.trashed.length, err }));
      }
      reloadCurrentView();
    },
  });
}

async function restoreTrashItems(items) {
  if (items.length === 0) return;
  const res = await runHelper(["trash-restore"], JSON.stringify(items.map((e) => e.trash_name)));
  if (!res.ok) showToast(res.error || (res.errors?.[0]) || t("err_generic_trash"));
  else {
    const errCnt = (res.errors || []).length;
    const err = errCnt ? t("err_partial", { n: errCnt, msg: res.errors[0] }) : "";
    showToast(t("toast_restored", { n: res.restored.length, err }));
  }
  loadTrash();
}

function confirmDeleteTrash(items) {
  if (items.length === 0) return;
  const label = items.length === 1 ? `'${items[0].name}'` : t("n_items", { n: items.length });
  openConfirmModal({
    title: t("modal_del_title"),
    desc: t("modal_del_desc", { label }),
    confirmLabel: t("delete_perm"),
    onConfirm: async () => {
      const res = await runHelper(["trash-delete"], JSON.stringify(items.map((e) => e.trash_name)));
      if (!res.ok) showToast(res.error || (res.errors?.[0]) || t("err_generic_trash"));
      else {
        const errCnt = (res.errors || []).length;
        const err = errCnt ? t("err_partial", { n: errCnt, msg: res.errors[0] }) : "";
        showToast(t("toast_deleted", { n: res.deleted.length, err }));
      }
      loadTrash();
    },
  });
}

function confirmEmptyTrash() {
  if (state.trashCount === 0) {
    showToast(t("toast_trash_already_empty"));
    return;
  }
  openConfirmModal({
    title: t("modal_empty_title"),
    desc: t("modal_empty_desc", { n: state.trashCount }),
    confirmLabel: t("empty_trash"),
    onConfirm: async () => {
      const res = await runHelper(["trash-empty"]);
      if (!res.ok) showToast(res.error || t("err_generic_trash"));
      else showToast(t("toast_trash_emptied"));
      loadTrash();
    },
  });
}

async function downloadEntries(items) {
  if (items.length === 0) return;
  if (items.length === 1 && !items[0].is_dir) {
    const e = items[0];
    const url = buildChannelUrl(e.path, e.mime, "attachment", e.name);
    const a = document.createElement("a");
    a.href = url;
    a.download = e.name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    return;
  }
  showToast(t("toast_zip_preparing"));
  try {
    const res = await runHelper(["zip-create"], JSON.stringify(items.map((e) => e.path)));
    if (!res || !res.ok || !res.zip_path) {
      showToast((res && res.error) || t("err_generic_dir"));
      return;
    }
    const url = buildChannelUrl(res.zip_path, "application/zip", "attachment", res.filename);
    const a = document.createElement("a");
    a.href = url;
    a.download = res.filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    showToast(t("toast_zip_downloading", { name: res.filename, size: formatBytes(res.size) }));
  } catch (err) {
    showToast(t("err_helper_exec", { err: err.message || err }));
  }
}

/* ---- Binary upload via Cockpit fsreplace1 channel with ack backpressure ---- */
const MAX_UPLOAD_IN_FLIGHT = 2 * 1024 * 1024;

function uploadSingleFile(file, destPath, onAckBytes) {
  return new Promise((resolve, reject) => {
    const ch = cockpit.channel({
      payload: "fsreplace1",
      path: destPath,
      binary: true,
      size: file.size,
      "send-acks": "bytes",
    });
    let closed = false;
    let settled = false;
    let inFlight = 0;
    let sentTotal = 0;
    let ackedTotal = 0;
    let ackSupported = false;
    let waiters = [];

    const unblock = () => {
      const pending = waiters;
      waiters = [];
      pending.forEach((fn) => fn());
    };
    state.uploadWake = unblock;

    const waitWindow = (timeoutMs = 250) => new Promise((r) => {
      const timer = setTimeout(r, timeoutMs);
      waiters.push(() => {
        clearTimeout(timer);
        r();
      });
    });

    const finish = (err) => {
      if (settled) return;
      settled = true;
      if (state.uploadWake === unblock) state.uploadWake = null;
      unblock();
      if (err) reject(err);
      else resolve();
    };

    ch.addEventListener("control", (_ev, msg) => {
      if (msg && msg.command === "ack" && typeof msg.bytes === "number") {
        ackSupported = true;
        inFlight = Math.max(0, inFlight - msg.bytes);
        ackedTotal += msg.bytes;
        onAckBytes(msg.bytes);
        unblock();
      }
    });

    ch.addEventListener("close", (_ev, options) => {
      closed = true;
      unblock();
      if (options && options.problem) finish(new Error(options.message || options.problem));
      else {
        const reported = ackSupported ? ackedTotal : sentTotal;
        if (reported < file.size) onAckBytes(file.size - reported);
        finish();
      }
    });

    (async () => {
      try {
        if (file.size === 0) {
          ch.send(new Uint8Array(0));
        } else {
          let offset = 0;
          while (offset < file.size) {
            if (ackSupported) {
              while (inFlight >= MAX_UPLOAD_IN_FLIGHT && !state.uploadCancel && !closed) {
                await waitWindow(250);
              }
            } else if (inFlight >= MAX_UPLOAD_IN_FLIGHT && !state.uploadCancel && !closed) {
              // Legacy Cockpit bridges without send-acks: gentle pacing without stalling
              await waitWindow(20);
              inFlight = 0;
            }
            if (state.uploadCancel || closed) {
              try { ch.close("abort"); } catch { /* ignore */ }
              throw new Error("Subida cancelada");
            }
            const slice = file.slice(offset, Math.min(file.size, offset + UPLOAD_CHUNK_SIZE));
            const buf = await slice.arrayBuffer();
            ch.send(new Uint8Array(buf));
            offset += buf.byteLength;
            sentTotal += buf.byteLength;
            inFlight += buf.byteLength;
            if (!ackSupported) {
              onAckBytes(buf.byteLength);
            }
          }
        }
        ch.control({ command: "done" });
      } catch (err) {
        try { ch.close("abort"); } catch { /* ignore */ }
        finish(err);
      }
    })();
  });
}

async function uploadBatch(items, extraDirs = [], skipConfirm = false) {
  // items: [{ file: File, relPath: "sub/dir/name.ext" }]
  if (state.trashMode || (items.length === 0 && extraDirs.length === 0)) return;
  if (items.length > MAX_UPLOAD_FILES) {
    showToast(t("toast_upload_limit", { max: MAX_UPLOAD_FILES }));
    return;
  }
  if (state.uploading) {
    showToast(t("toast_upload_busy"));
    return;
  }

  const targetDir = state.currentDir;

  // Check top-level collisions before overwriting
  if (!skipConfirm) {
    const existingNames = new Set(state.entries.map((e) => e.name));
    const topNames = new Set();
    for (const it of items) {
      const first = it.relPath.split("/").filter(Boolean)[0];
      if (first && existingNames.has(first)) topNames.add(first);
    }
    for (const d of extraDirs) {
      const first = d.split("/").filter(Boolean)[0];
      if (first && existingNames.has(first)) topNames.add(first);
    }
    if (topNames.size > 0) {
      const sample = Array.from(topNames).slice(0, 4).join(", ");
      const extra = topNames.size > 4 ? t("and_more", { n: topNames.size - 4 }) : "";
      openConfirmModal({
        title: t("modal_upload_exists_title"),
        desc: t("modal_upload_exists_desc", { names: `${sample}${extra}` }),
        confirmLabel: t("modal_upload_replace_btn"),
        onConfirm: () => uploadBatch(items, extraDirs, true),
      });
      return;
    }
  }

  state.uploading = true;
  state.uploadCancel = false;

  const totalBytes = items.reduce((s, it) => s + it.file.size, 0);
  let ackBytes = 0;
  let uploadedCount = 0;
  const errors = [];

  els.uploadPanel.classList.remove("hidden");
  els.upTitle.textContent = items.length > 0 ? t("uploading_n", { n: items.length }) : t("creating_folders");
  els.upFill.style.width = "0%";
  els.upDetail.textContent = t("preparing_folders");

  const dirSet = new Set(extraDirs.filter(Boolean));
  for (const it of items) {
    const parts = it.relPath.split("/").filter(Boolean);
    if (parts.length > 1) dirSet.add(parts.slice(0, -1).join("/"));
  }
  if (dirSet.size > 0) {
    try {
      const mk = await runHelper(["mkdirs", "--", targetDir], JSON.stringify(Array.from(dirSet)));
      if (!mk.ok && mk.errors?.length) errors.push(mk.errors[0]);
    } catch (err) {
      errors.push(err.message || String(err));
    }
  }

  for (let i = 0; i < items.length; i++) {
    if (state.uploadCancel) break;
    const it = items[i];
    const cleanRel = it.relPath
      .split("/")
      .filter((p) => p && p !== "." && p !== ".." && !p.includes("\\") && !/[\x00-\x1f\x7f]/.test(p))
      .join("/");
    if (!cleanRel) continue;
    const destPath = `${targetDir === "/" ? "" : targetDir}/${cleanRel}`;
    els.upDetail.textContent = `${i + 1}/${items.length}: ${cleanRel}`;
    try {
      await uploadSingleFile(it.file, destPath, (chunkLen) => {
        ackBytes += chunkLen;
        const pct = totalBytes > 0 ? Math.min(100, Math.round((ackBytes / totalBytes) * 100)) : 100;
        els.upFill.style.width = `${pct}%`;
      });
      uploadedCount += 1;
    } catch (err) {
      if (state.uploadCancel) break;
      errors.push(`${cleanRel}: ${err.message || err}`);
    }
  }

  state.uploading = false;
  state.uploadWake = null;
  els.uploadPanel.classList.add("hidden");
  if (state.uploadCancel) {
    showToast(t("toast_upload_cancelled", { n: uploadedCount }));
  } else if (errors.length > 0) {
    showToast(t("toast_upload_partial", { ok: uploadedCount, total: items.length, err: errors[0] }));
  } else if (items.length === 0) {
    showToast(t("toast_upload_dirs", { n: dirSet.size }));
  } else {
    showToast(t("toast_upload_ok", { n: uploadedCount }));
  }
  if (!state.trashMode && state.currentDir === targetDir) {
    reloadCurrentView();
  }
}

async function collectDroppedEntries(dataTransfer) {
  const files = [];
  const dirs = [];
  const walk = (entry, prefix) => new Promise((resolve) => {
    if (entry.isFile) {
      entry.file((file) => {
        files.push({ file, relPath: prefix ? `${prefix}/${file.name}` : file.name });
        resolve();
      }, () => resolve());
    } else if (entry.isDirectory) {
      const dirPath = prefix ? `${prefix}/${entry.name}` : entry.name;
      dirs.push(dirPath);
      const reader = entry.createReader();
      const readAll = () => {
        reader.readEntries(async (batch) => {
          if (!batch || batch.length === 0) { resolve(); return; }
          for (const child of batch) {
            await walk(child, dirPath);
          }
          readAll();
        }, () => resolve());
      };
      readAll();
    } else {
      resolve();
    }
  });

  const dtItems = Array.from(dataTransfer.items || []);
  if (dtItems.some((it) => typeof it.webkitGetAsEntry === "function")) {
    for (const it of dtItems) {
      const entry = it.webkitGetAsEntry && it.webkitGetAsEntry();
      if (entry) await walk(entry, "");
    }
    return { files, dirs };
  }
  return {
    files: Array.from(dataTransfer.files || []).map((f) => ({ file: f, relPath: f.name })),
    dirs: [],
  };
}

/* ---- Lightbox & Smart Editor ---- */
function handleEntryOpen(entry) {
  if (state.trashMode) return;
  if (entry.is_dir) {
    els.searchInput.value = "";
    loadDirectory(entry.path);
    return;
  }
  if (entry.broken) {
    showToast(t("toast_broken_link"));
    return;
  }
  if (PREVIEWABLE_KINDS.has(entry.kind)) {
    state.lbItems = state.filtered.filter((e) => !e.is_dir && !e.broken && PREVIEWABLE_KINDS.has(e.kind));
    const idx = state.lbItems.findIndex((e) => e.path === entry.path);
    openLightbox(idx >= 0 ? idx : 0);
    return;
  }
  const url = buildChannelUrl(entry.path, entry.mime, "attachment", entry.name);
  window.open(url, "_blank", "noopener");
}

function openEntryInEditor(entry) {
  state.lbItems = [entry];
  openLightbox(0, { forceEditor: true });
}

function cleanupLightboxMedia() {
  if (state.activeEditor) {
    state.activeEditor.destroy();
    state.activeEditor = null;
  }
  if (state.lbAbort) {
    state.lbAbort.abort();
    state.lbAbort = null;
  }
  if (state.lbBlobUrl) {
    URL.revokeObjectURL(state.lbBlobUrl);
    state.lbBlobUrl = null;
  }
  const video = els.lbStage.querySelector("video");
  if (video) { try { video.pause(); video.removeAttribute("src"); video.load(); } catch { /* ignore */ } }
  const audio = els.lbStage.querySelector("audio");
  if (audio) { try { audio.pause(); audio.removeAttribute("src"); audio.load(); } catch { /* ignore */ } }
}

function showStageError(msg) {
  els.lbStage.replaceChildren();
  const box = document.createElement("div");
  box.className = "empty-state error";
  box.textContent = msg;
  els.lbStage.appendChild(box);
}

function closeLightbox(force = false) {
  if (!force && state.activeEditor && state.activeEditor.isDirty()) {
    openConfirmModal({
      title: t("modal_unsaved_title"),
      desc: t("modal_unsaved_close"),
      confirmLabel: t("modal_discard_close"),
      onConfirm: () => closeLightbox(true),
    });
    return;
  }
  const shouldReload = state.editorDidSave;
  state.editorDidSave = false;
  state.lbToken += 1;
  cleanupLightboxMedia();
  state.lbIndex = -1;
  els.lightbox.classList.add("hidden");
  els.lbStage.replaceChildren();
  els.lbStage.classList.remove("is-editor");
  els.lbBody.classList.remove("editor-mode");
  if (shouldReload && !state.trashMode) {
    reloadCurrentView();
  }
}

function applyImageZoom() {
  const img = els.lbStage.querySelector("img.lb-img");
  if (!img) return;
  if (state.lbZoomFit) {
    img.classList.remove("zoomed");
    img.style.width = "";
    img.style.height = "";
    els.btnZoomFit.classList.add("active");
    els.btnZoom100.classList.remove("active");
  } else {
    img.classList.add("zoomed");
    const natW = img.naturalWidth || 0;
    if (natW > 0) {
      img.style.width = `${Math.round(natW * state.lbZoom)}px`;
      img.style.height = "auto";
    }
    els.btnZoomFit.classList.remove("active");
    els.btnZoom100.classList.toggle("active", Math.abs(state.lbZoom - 1) < 0.01);
  }
}

function applyStageBg() {
  BG_CYCLE.forEach((c) => els.lbStage.classList.remove(c));
  els.lbStage.classList.add(BG_CYCLE[state.lbBgIdx]);
}

async function fetchToBlobWithProgress(url, totalHint, fillEl, textEl, abortSignal) {
  const resp = await fetch(url, { signal: abortSignal });
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  const total = Number(resp.headers.get("content-length")) || totalHint || 0;
  if (!resp.body || !resp.body.getReader) return resp.blob();
  const reader = resp.body.getReader();
  const chunks = [];
  let loaded = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loaded += value.byteLength;
    if (total > 0) {
      const pct = Math.min(100, Math.round((loaded / total) * 100));
      fillEl.style.width = `${pct}%`;
      textEl.textContent = t("lb_loading_video_pct", { pct, loaded: formatBytes(loaded), total: formatBytes(total) });
    } else {
      textEl.textContent = t("lb_loading_video_bytes", { loaded: formatBytes(loaded) });
    }
  }
  return new Blob(chunks, { type: resp.headers.get("content-type") || "video/mp4" });
}

async function renderLightboxVideo(entry, url, myLbToken) {
  const wrap = document.createElement("div");
  wrap.className = "lb-video-wrap";
  const video = document.createElement("video");
  video.className = "lb-video";
  video.controls = true;
  video.playsInline = true;
  video.preload = "auto";
  wrap.appendChild(video);

  const prog = document.createElement("div");
  prog.className = "lb-progress";
  const textEl = document.createElement("div");
  const bar = document.createElement("div");
  bar.className = "lb-progress-bar";
  const fillEl = document.createElement("div");
  fillEl.className = "lb-progress-fill";
  bar.appendChild(fillEl);
  prog.append(textEl, bar);
  wrap.appendChild(prog);
  els.lbStage.appendChild(wrap);

  const startBlobLoad = async () => {
    const ctrl = new AbortController();
    state.lbAbort = ctrl;
    textEl.textContent = t("lb_loading_video");
    fillEl.style.width = "0%";
    try {
      const blob = await fetchToBlobWithProgress(url, entry.size, fillEl, textEl, ctrl.signal);
      if (state.lbAbort !== ctrl || myLbToken !== state.lbToken) return;
      state.lbBlobUrl = URL.createObjectURL(blob);
      video.src = state.lbBlobUrl;
      prog.classList.add("hidden");
      video.play().catch(() => {});
    } catch (err) {
      if ((err && err.name === "AbortError") || myLbToken !== state.lbToken) return;
      textEl.textContent = t("lb_video_stream_fallback");
      bar.classList.add("hidden");
      video.src = url;
      video.play().catch(() => {});
    }
  };

  if (entry.size <= VIDEO_BLOB_MAX_BYTES) {
    startBlobLoad();
  } else {
    bar.classList.add("hidden");
    textEl.textContent = t("lb_video_large", { size: formatBytes(entry.size) });
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "btn btn-sm";
    btn.textContent = t("lb_video_preload_btn");
    btn.addEventListener("click", () => {
      btn.remove();
      bar.classList.remove("hidden");
      startBlobLoad();
    });
    textEl.appendChild(btn);
    video.src = url;
    video.play().catch(() => {});
  }
}

async function fetchTextWithProgress(url, totalHint, fillEl, textEl, abortSignal) {
  const resp = await fetch(url, { signal: abortSignal });
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  const total = Number(resp.headers.get("content-length")) || totalHint || 0;
  if (!resp.body || !resp.body.getReader) {
    const txt = await resp.text();
    if (txt.length > EDITOR_MAX_BYTES) throw new Error("El archivo supera el límite de 50 MB.");
    return txt;
  }
  const reader = resp.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: false });
  const parts = [];
  let loaded = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    loaded += value.byteLength;
    if (loaded > EDITOR_MAX_BYTES) {
      await reader.cancel();
      throw new Error("El archivo supera el límite máximo del editor (50 MB).");
    }
    parts.push(decoder.decode(value, { stream: true }));
    if (total > 0) {
      const pct = Math.min(100, Math.round((loaded / total) * 100));
      fillEl.style.width = `${pct}%`;
      textEl.textContent = t("lb_loading_editor_pct", { pct, loaded: formatBytes(loaded), total: formatBytes(total) });
    } else {
      textEl.textContent = t("lb_loading_editor_bytes", { loaded: formatBytes(loaded) });
    }
  }
  parts.push(decoder.decode());
  return parts.join("");
}

async function openLightbox(index, opts = {}) {
  if (index < 0 || index >= state.lbItems.length) return;
  if (!opts.skipDirtyCheck && state.activeEditor && state.activeEditor.isDirty()) {
    openConfirmModal({
      title: t("modal_unsaved_title"),
      desc: t("modal_unsaved_switch"),
      confirmLabel: t("modal_discard"),
      onConfirm: () => openLightbox(index, { ...opts, skipDirtyCheck: true }),
    });
    return;
  }
  const myLbToken = ++state.lbToken;
  cleanupLightboxMedia();
  state.lbIndex = index;
  state.lbZoom = 1;
  state.lbZoomFit = true;

  const entry = state.lbItems[index];
  const isEditorMode = Boolean(opts.forceEditor) || (entry.kind === "text" && entry.ext !== ".svg");
  const isImgSvg = !isEditorMode && entry.kind === "image" && entry.ext === ".svg";
  const inlineUrl = buildChannelUrl(entry.path, entry.mime, "inline", entry.name, { allowImgSvg: isImgSvg });
  const dlUrl = buildChannelUrl(entry.path, entry.mime, "attachment", entry.name);

  els.lbTitle.textContent = entry.name;
  els.lbMeta.textContent = `${kindLabel(entry)} · ${formatBytes(entry.size)} · ${formatDate(entry.mtime)}`;
  els.lbPath.textContent = entry.path;
  els.lbCounter.textContent = `${index + 1} / ${state.lbItems.length}`;
  els.btnDownload.href = dlUrl;
  els.btnDownload.setAttribute("download", entry.name);
  els.btnOpenTab.href = buildChannelUrl(entry.path, entry.mime, "inline", entry.name);
  els.btnLbPrev.disabled = index <= 0;
  els.btnLbNext.disabled = index >= state.lbItems.length - 1;
  els.lbImgControls.classList.toggle("hidden", isEditorMode || entry.kind !== "image");
  els.lbStage.classList.toggle("is-editor", isEditorMode);
  els.lbBody.classList.toggle("editor-mode", isEditorMode);
  els.lbStage.replaceChildren();
  if (!isEditorMode) applyStageBg();
  els.lightbox.classList.remove("hidden");

  if (isEditorMode) {
    els.lbStage.textContent = t("lb_loading_editor_meta");
    try {
      const meta = await runHelper(["read-meta", "--", entry.path]);
      if (myLbToken !== state.lbToken) return;
      if (!meta || !meta.ok) {
        showStageError((meta && meta.error) || t("err_generic_dir"));
        return;
      }
      if (meta.too_large) {
        showStageError(t("lb_editor_too_large", { size: formatBytes(meta.size) }));
        return;
      }

      const loadContent = async (showProg) => {
        if (meta.size <= EDITOR_SMALL_READ_MAX_BYTES) {
          const r = await runHelper(["read-text", "--", entry.path]);
          if (!r || !r.ok) throw new Error((r && r.error) || t("err_generic_dir"));
          return { content: r.content, size: r.size, mtime: r.mtime };
        }
        const ctrl = new AbortController();
        state.lbAbort = ctrl;
        let fillEl = { style: {} };
        let textEl = { textContent: "" };
        if (showProg) {
          els.lbStage.replaceChildren();
          const prog = document.createElement("div");
          prog.className = "lb-progress";
          textEl = document.createElement("div");
          textEl.textContent = t("lb_loading_editor_start");
          const bar = document.createElement("div");
          bar.className = "lb-progress-bar";
          fillEl = document.createElement("div");
          fillEl.className = "lb-progress-fill";
          bar.appendChild(fillEl);
          prog.append(textEl, bar);
          els.lbStage.appendChild(prog);
        }
        const textUrl = buildChannelUrl(entry.path, "text/plain; charset=utf-8", "inline", entry.name);
        const content = await fetchTextWithProgress(textUrl, meta.size, fillEl, textEl, ctrl.signal);
        return { content, size: meta.size, mtime: meta.mtime };
      };

      const loaded = await loadContent(true);
      if (myLbToken !== state.lbToken) return;

      state.activeEditor = new SmartEditor({
        container: els.lbStage,
        filePath: entry.path,
        initialContent: loaded.content,
        size: loaded.size,
        mtime: loaded.mtime,
        truncated: false,
        binaryWarning: Boolean(meta.binary_warning),
        writable: Boolean(meta.writable),
        onToast: showToast,
        confirmDiscard: (msg, onOk) => {
          openConfirmModal({
            title: t("modal_unsaved_title"),
            desc: msg,
            confirmLabel: t("modal_discard"),
            onConfirm: onOk,
          });
        },
        onDirtyChange: (dirty) => {
          els.lbTitle.textContent = dirty ? `● ${entry.name}` : entry.name;
        },
        onSave: async (content) => {
          const byteLen = new Blob([content]).size;
          if (byteLen > EDITOR_MAX_BYTES) {
            return { ok: false, error: t("lb_editor_limit_save", { size: formatBytes(byteLen) }) };
          }
          const sv = await runHelperStreamStdin(["write-text", "--", entry.path], content);
          if (sv && sv.ok) {
            state.editorDidSave = true;
            entry.size = sv.size;
            entry.mtime = sv.mtime;
            els.lbMeta.textContent = `${kindLabel(entry)} · ${formatBytes(sv.size)} · ${formatDate(sv.mtime)}`;
          }
          return sv;
        },
        onReload: async () => {
          try {
            const freshMeta = await runHelper(["read-meta", "--", entry.path]);
            if (!freshMeta || !freshMeta.ok) return { ok: false, error: (freshMeta && freshMeta.error) || "Error al recargar." };
            if (freshMeta.too_large) return { ok: false, error: "El archivo ahora supera 50 MB." };
            const textUrl = buildChannelUrl(entry.path, "text/plain; charset=utf-8", "inline", entry.name);
            const content = freshMeta.size <= EDITOR_SMALL_READ_MAX_BYTES
              ? (await runHelper(["read-text", "--", entry.path])).content
              : await fetchTextWithProgress(textUrl, freshMeta.size, { style: {} }, { textContent: "" }, undefined);
            return { ok: true, content, size: freshMeta.size, mtime: freshMeta.mtime };
          } catch (err) {
            return { ok: false, error: err.message || String(err) };
          }
        },
      });
    } catch (err) {
      if ((err && err.name === "AbortError") || myLbToken !== state.lbToken) return;
      showStageError(`Error cargando editor: ${err.message || err}`);
    }
    return;
  }

  if (entry.kind === "image") {
    const img = document.createElement("img");
    img.className = "lb-img";
    img.alt = entry.name;
    img.src = inlineUrl;
    img.addEventListener("load", () => {
      if (myLbToken !== state.lbToken) return;
      els.lbMeta.textContent = `${img.naturalWidth}×${img.naturalHeight} px · ${formatBytes(entry.size)} · ${formatDate(entry.mtime)}`;
      applyImageZoom();
    });
    img.addEventListener("dblclick", () => {
      state.lbZoomFit = !state.lbZoomFit;
      state.lbZoom = 1;
      applyImageZoom();
    });
    img.addEventListener("error", () => {
      if (myLbToken !== state.lbToken) return;
      showStageError(t("lb_img_error"));
    });
    els.lbStage.appendChild(img);
    applyImageZoom();
  } else if (entry.kind === "video") {
    renderLightboxVideo(entry, inlineUrl, myLbToken);
    runHelper(["probe", "--", entry.path]).then((meta) => {
      if (myLbToken !== state.lbToken || !meta || !meta.ok) return;
      const parts = [];
      if (meta.width && meta.height) parts.push(`${meta.width}×${meta.height}`);
      if (meta.fps) parts.push(`${meta.fps} fps`);
      if (meta.duration) parts.push(formatDuration(meta.duration));
      if (meta.vcodec) parts.push(meta.vcodec.toUpperCase());
      if (meta.acodec) parts.push(meta.acodec.toUpperCase());
      parts.push(formatBytes(entry.size));
      els.lbMeta.textContent = parts.join(" · ");
    }).catch(() => {});
  } else if (entry.kind === "audio") {
    const wrap = document.createElement("div");
    wrap.className = "lb-audio-wrap";
    const ic = document.createElement("div");
    ic.className = "lb-audio-icon";
    ic.textContent = "♪";
    const nm = document.createElement("div");
    nm.className = "lb-audio-name";
    nm.textContent = entry.name;
    const audio = document.createElement("audio");
    audio.controls = true;
    audio.autoplay = true;
    audio.src = inlineUrl;
    wrap.append(ic, nm, audio);
    els.lbStage.appendChild(wrap);
    runHelper(["probe", "--", entry.path]).then((meta) => {
      if (myLbToken !== state.lbToken || !meta || !meta.ok) return;
      const parts = [];
      if (meta.duration) parts.push(formatDuration(meta.duration));
      if (meta.acodec) parts.push(meta.acodec.toUpperCase());
      if (meta.sample_rate) parts.push(`${Math.round(meta.sample_rate / 1000)} kHz`);
      parts.push(formatBytes(entry.size));
      els.lbMeta.textContent = parts.join(" · ");
    }).catch(() => {});
  } else if (entry.kind === "pdf") {
    const ctrl = new AbortController();
    state.lbAbort = ctrl;
    const iframe = document.createElement("iframe");
    iframe.className = "lb-pdf";
    iframe.title = entry.name;
    els.lbStage.textContent = t("lb_loading_pdf");
    try {
      const resp = await fetch(inlineUrl, { signal: ctrl.signal });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const rawBlob = await resp.blob();
      if (myLbToken !== state.lbToken || state.lbAbort !== ctrl) return;
      state.lbBlobUrl = URL.createObjectURL(new Blob([rawBlob], { type: "application/pdf" }));
      iframe.src = state.lbBlobUrl;
      els.lbStage.replaceChildren(iframe);
    } catch (err) {
      if ((err && err.name === "AbortError") || myLbToken !== state.lbToken) return;
      showStageError(t("lb_pdf_error", { err: err.message || err }));
    }
  }
}

function stepLightbox(delta) {
  const next = state.lbIndex + delta;
  if (next >= 0 && next < state.lbItems.length) openLightbox(next);
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    showToast(t("toast_copied"));
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand("copy");
    ta.remove();
    showToast(t("toast_copied"));
  }
}

function isCompactViewport() {
  return window.innerWidth <= 860;
}

function openSidebar() {
  if (!els.sidebar) return;
  els.sidebar.classList.add("is-open");
  if (els.sidebarBackdrop) els.sidebarBackdrop.classList.remove("hidden");
  if (els.btnSidebarToggle) els.btnSidebarToggle.setAttribute("aria-expanded", "true");
}

function closeSidebar() {
  if (!els.sidebar) return;
  els.sidebar.classList.remove("is-open");
  if (els.sidebarBackdrop) els.sidebarBackdrop.classList.add("hidden");
  if (els.btnSidebarToggle) els.btnSidebarToggle.setAttribute("aria-expanded", "false");
}

function toggleSidebar() {
  if (!els.sidebar) return;
  if (els.sidebar.classList.contains("is-open")) closeSidebar();
  else openSidebar();
}

function bindEvents() {
  document.addEventListener("click", (ev) => {
    if (Date.now() - lastLongPressAt < 700) return;
    if (els.contextMenu && els.contextMenu.contains(ev.target)) return;
    closeContextMenu();
  });
  const syncViewportHeight = () => {
    if (window.visualViewport && window.visualViewport.height > 120) {
      document.documentElement.style.setProperty("--vvh", `${Math.round(window.visualViewport.height)}px`);
    } else {
      document.documentElement.style.removeProperty("--vvh");
    }
  };
  syncViewportHeight();
  if (window.visualViewport) {
    window.visualViewport.addEventListener("resize", syncViewportHeight);
  }
  window.addEventListener("resize", () => {
    closeContextMenu();
    syncViewportHeight();
    if (!isCompactViewport()) closeSidebar();
  });

  if (els.btnSidebarToggle) els.btnSidebarToggle.addEventListener("click", toggleSidebar);
  if (els.btnSidebarClose) els.btnSidebarClose.addEventListener("click", closeSidebar);
  if (els.sidebarBackdrop) els.sidebarBackdrop.addEventListener("click", closeSidebar);
  if (els.sidebar) {
    els.sidebar.addEventListener("click", (ev) => {
      if (!isCompactViewport()) return;
      if (ev.target.closest(".nav-item")) closeSidebar();
    });
  }

  els.btnUp.addEventListener("click", () => {
    if (state.trashMode) loadDirectory(state.currentDir);
    else if (state.parentDir) loadDirectory(state.parentDir);
  });
  els.btnRefresh.addEventListener("click", reloadCurrentView);

  els.btnBookmarkToggle.addEventListener("click", togglePinCurrent);
  els.btnPinCurrentSide.addEventListener("click", togglePinCurrent);
  els.btnOpenTrash.addEventListener("click", loadTrash);
  els.btnTrashExit.addEventListener("click", () => loadDirectory(state.currentDir));
  els.btnTrashEmpty.addEventListener("click", confirmEmptyTrash);

  els.btnEditPath.addEventListener("click", () => {
    if (state.trashMode) return;
    const editing = !els.pathInput.classList.contains("hidden");
    els.pathInput.classList.toggle("hidden", editing);
    els.breadcrumbs.classList.toggle("hidden", !editing);
    if (!editing) {
      els.pathInput.value = state.currentDir;
      els.pathInput.focus();
      els.pathInput.select();
    }
  });
  els.pathForm.addEventListener("submit", (ev) => {
    ev.preventDefault();
    const target = els.pathInput.value.trim();
    els.pathInput.classList.add("hidden");
    els.breadcrumbs.classList.remove("hidden");
    if (target) loadDirectory(target);
  });
  els.pathInput.addEventListener("blur", () => {
    setTimeout(() => {
      els.pathInput.classList.add("hidden");
      els.breadcrumbs.classList.remove("hidden");
    }, 120);
  });

  // Creation / Upload / Paste
  els.btnNewFolder.addEventListener("click", promptNewFolder);
  els.btnNewFile.addEventListener("click", promptNewFile);
  els.btnUploadFiles.addEventListener("click", () => els.inputUploadFiles.click());
  els.btnUploadFolder.addEventListener("click", () => els.inputUploadFolder.click());
  els.inputUploadFiles.addEventListener("change", () => {
    const files = Array.from(els.inputUploadFiles.files || []).map((f) => ({ file: f, relPath: f.name }));
    els.inputUploadFiles.value = "";
    uploadBatch(files);
  });
  els.inputUploadFolder.addEventListener("change", () => {
    const files = Array.from(els.inputUploadFolder.files || []).map((f) => ({
      file: f,
      relPath: f.webkitRelativePath || f.name,
    }));
    els.inputUploadFolder.value = "";
    uploadBatch(files);
  });
  els.btnUpCancel.addEventListener("click", () => {
    state.uploadCancel = true;
    if (typeof state.uploadWake === "function") state.uploadWake();
  });
  els.btnPaste.addEventListener("click", pasteClipboard);
  els.btnClearClip.addEventListener("click", () => { state.clipboard = null; updateClipboardUI(); });

  // Drag & Drop upload
  let dragDepth = 0;
  const resetDrag = () => {
    dragDepth = 0;
    els.dropOverlay.classList.add("hidden");
  };
  els.dropZone.addEventListener("dragenter", (ev) => {
    if (state.trashMode || !ev.dataTransfer?.types?.includes("Files")) return;
    ev.preventDefault();
    dragDepth += 1;
    els.dropOverlay.classList.remove("hidden");
  });
  els.dropZone.addEventListener("dragover", (ev) => {
    if (state.trashMode || !ev.dataTransfer?.types?.includes("Files")) return;
    ev.preventDefault();
  });
  els.dropZone.addEventListener("dragleave", () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) els.dropOverlay.classList.add("hidden");
  });
  els.dropZone.addEventListener("drop", async (ev) => {
    if (state.trashMode) return;
    ev.preventDefault();
    resetDrag();
    const dropped = await collectDroppedEntries(ev.dataTransfer);
    uploadBatch(dropped.files, dropped.dirs);
  });
  window.addEventListener("dragend", resetDrag);
  window.addEventListener("blur", resetDrag);
  document.addEventListener("keydown", (ev) => { if (ev.key === "Escape") resetDrag(); });

  const onHistoryChange = () => {
    if (state.suppressHashLoad) return;
    const p = getHashPath();
    if (p && p !== state.currentDir) loadDirectory(p, { fromHistory: true });
  };
  try { cockpit.addEventListener("locationchanged", onHistoryChange); } catch { /* ignore */ }
  window.addEventListener("hashchange", onHistoryChange);

  // Search / Filter / Sort / View
  els.searchInput.addEventListener("input", () => {
    if (state.searchMode) return;
    renderEntries();
  });
  els.searchForm.addEventListener("submit", (ev) => { ev.preventDefault(); runRecursiveSearch(); });
  els.btnSearchRecursive.addEventListener("click", runRecursiveSearch);
  els.btnSearchClear.addEventListener("click", () => {
    els.searchInput.value = "";
    loadDirectory(state.currentDir);
  });

  document.querySelectorAll("#filter-list .nav-item").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("#filter-list .nav-item").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      state.filterType = btn.dataset.filter || "all";
      renderEntries();
    });
  });

  els.sortSelect.value = state.sortBy;
  els.sortSelect.addEventListener("change", () => {
    state.sortBy = els.sortSelect.value;
    savePrefs();
    renderEntries();
  });

  const syncViewButtons = () => {
    els.viewGrid.classList.toggle("active", state.viewMode === "grid");
    els.viewList.classList.toggle("active", state.viewMode === "list");
    els.sizeControls.classList.toggle("hidden", state.viewMode !== "grid");
  };
  syncViewButtons();
  [els.viewGrid, els.viewList].forEach((btn) => {
    btn.addEventListener("click", () => {
      state.viewMode = btn.dataset.view;
      savePrefs();
      syncViewButtons();
      renderEntries();
    });
  });

  const syncSizeButtons = () => {
    els.sizeControls.querySelectorAll("[data-size]").forEach((b) => {
      b.classList.toggle("active", b.dataset.size === state.thumbSize);
    });
  };
  syncSizeButtons();
  els.sizeControls.querySelectorAll("[data-size]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.thumbSize = btn.dataset.size;
      savePrefs();
      syncSizeButtons();
      if (state.viewMode === "grid" && !state.trashMode) {
        els.container.className = `entries-grid size-${state.thumbSize}`;
      }
    });
  });

  els.toggleHidden.checked = state.showHidden;
  els.toggleHidden.addEventListener("change", () => {
    state.showHidden = els.toggleHidden.checked;
    savePrefs();
    reloadCurrentView();
  });

  els.btnThemeToggle.addEventListener("click", () => {
    state.theme = state.theme === "dark" ? "light" : "dark";
    applyTheme();
    savePrefs();
  });

  if (els.langSelect) {
    els.langSelect.value = state.langPref;
    els.langSelect.addEventListener("change", () => {
      state.langPref = els.langSelect.value || "auto";
      setLanguage(state.langPref);
      savePrefs();
      applyI18nToDom(document);
      renderBookmarks();
      renderUserBookmarks();
      renderBreadcrumbs();
      updateClipboardUI();
      renderEntries();
      if (state.activeEditor && typeof state.activeEditor.refreshLanguage === "function") {
        state.activeEditor.refreshLanguage();
      }
    });
  }

  // Selection bar actions
  els.btnSelAll.addEventListener("click", () => {
    state.selected = new Set(state.filtered.map((e) => itemKey(e)));
    syncSelectionBar();
    updateSelectionClasses();
  });
  els.btnSelCancel.addEventListener("click", clearSelection);
  els.btnSelDownload.addEventListener("click", () => downloadEntries(getSelectedEntries()));
  els.btnSelCopy.addEventListener("click", () => setClipboard("copy", getSelectedEntries()));
  els.btnSelCut.addEventListener("click", () => setClipboard("cut", getSelectedEntries()));
  els.btnSelRename.addEventListener("click", () => {
    const items = getSelectedEntries();
    if (items.length === 1) promptRename(items[0]);
  });
  els.btnSelChmod.addEventListener("click", () => openChmodModal(getSelectedEntries()));
  els.btnSelTrash.addEventListener("click", () => confirmMoveToTrash(getSelectedEntries()));
  els.btnSelRestore.addEventListener("click", () => restoreTrashItems(getSelectedEntries()));
  els.btnSelDeletePerm.addEventListener("click", () => confirmDeleteTrash(getSelectedEntries()));
  document.querySelectorAll("#selection-bar [data-hl]").forEach((dot) => {
    dot.addEventListener("click", () => applyHighlight(getSelectedEntries(), dot.dataset.hl));
  });

  // Modals
  document.querySelectorAll("[data-close-modal]").forEach((n) => {
    n.addEventListener("click", () => closeModal(n.dataset.closeModal));
  });
  els.miForm.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const val = els.miInput.value.trim();
    if (!val) return;
    const cb = state.inputModalCb;
    closeModal("modal-input");
    if (cb) await cb(val);
  });
  els.mfConfirm.addEventListener("click", async () => {
    const cb = state.confirmModalCb;
    closeModal("modal-confirm");
    if (cb) await cb();
  });
  els.modalChmod.querySelectorAll("[data-bit]").forEach((cb) => {
    cb.addEventListener("change", syncChmodOctalFromCheckboxes);
  });
  els.mcOctal.addEventListener("input", syncChmodCheckboxesFromOctal);
  els.mcForm.addEventListener("submit", applyChmod);

  // Lightbox actions
  els.btnLbClose.addEventListener("click", () => closeLightbox(false));
  els.lightbox.querySelectorAll("[data-close-lb]").forEach((n) => n.addEventListener("click", () => closeLightbox(false)));
  els.btnLbPrev.addEventListener("click", () => stepLightbox(-1));
  els.btnLbNext.addEventListener("click", () => stepLightbox(1));
  els.btnZoomFit.addEventListener("click", () => { state.lbZoomFit = true; state.lbZoom = 1; applyImageZoom(); });
  els.btnZoom100.addEventListener("click", () => { state.lbZoomFit = false; state.lbZoom = 1; applyImageZoom(); });
  els.btnZoomIn.addEventListener("click", () => { state.lbZoomFit = false; state.lbZoom = Math.min(6, state.lbZoom * 1.25); applyImageZoom(); });
  els.btnZoomOut.addEventListener("click", () => { state.lbZoomFit = false; state.lbZoom = Math.max(0.15, state.lbZoom / 1.25); applyImageZoom(); });
  els.btnBgCycle.addEventListener("click", () => { state.lbBgIdx = (state.lbBgIdx + 1) % BG_CYCLE.length; applyStageBg(); });
  els.btnCopyPath.addEventListener("click", () => {
    const entry = state.lbItems[state.lbIndex];
    if (entry) copyText(entry.path);
  });
  els.lbStage.addEventListener("wheel", (ev) => {
    const img = els.lbStage.querySelector("img.lb-img");
    if (!img || !ev.ctrlKey) return;
    ev.preventDefault();
    state.lbZoomFit = false;
    state.lbZoom = Math.max(0.15, Math.min(6, state.lbZoom * (ev.deltaY < 0 ? 1.15 : 1 / 1.15)));
    applyImageZoom();
  }, { passive: false });

  // Keyboard shortcuts
  document.addEventListener("keydown", (ev) => {
    const tag = (ev.target && ev.target.tagName) || "";
    const inInput = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
    const modalOpen = !els.modalInput.classList.contains("hidden")
      || !els.modalChmod.classList.contains("hidden")
      || !els.modalConfirm.classList.contains("hidden");

    if (ev.key === "Escape") {
      if (modalOpen) {
        closeModal("modal-input"); closeModal("modal-chmod"); closeModal("modal-confirm");
        return;
      }
      if (!els.lightbox.classList.contains("hidden")) {
        ev.preventDefault();
        closeLightbox(false);
        return;
      }
      if (els.sidebar?.classList.contains("is-open")) {
        closeSidebar();
        return;
      }
      if (state.selected.size > 0) {
        clearSelection();
      }
      closeContextMenu();
      return;
    }

    if (modalOpen) return;

    if (!els.lightbox.classList.contains("hidden")) {
      if (state.activeEditor || inInput) return;
      if (ev.key === "ArrowLeft") { ev.preventDefault(); stepLightbox(-1); }
      else if (ev.key === "ArrowRight") { ev.preventDefault(); stepLightbox(1); }
      else if (ev.key === " ") {
        if (tag === "BUTTON" || tag === "A") return;
        const media = els.lbStage.querySelector("video, audio");
        if (media) { ev.preventDefault(); if (media.paused) media.play().catch(() => {}); else media.pause(); }
      } else if ((ev.key === "+" || ev.key === "=") && !els.lbImgControls.classList.contains("hidden")) {
        state.lbZoomFit = false; state.lbZoom = Math.min(6, state.lbZoom * 1.25); applyImageZoom();
      } else if (ev.key === "-" && !els.lbImgControls.classList.contains("hidden")) {
        state.lbZoomFit = false; state.lbZoom = Math.max(0.15, state.lbZoom / 1.25); applyImageZoom();
      } else if (ev.key === "0" && !els.lbImgControls.classList.contains("hidden")) {
        state.lbZoomFit = true; state.lbZoom = 1; applyImageZoom();
      }
      return;
    }

    if (inInput) return;
    const mod = ev.ctrlKey || ev.metaKey;
    if (mod && ev.key.toLowerCase() === "a") {
      ev.preventDefault();
      state.selected = new Set(state.filtered.map((e) => itemKey(e)));
      syncSelectionBar();
      updateSelectionClasses();
    } else if (!state.trashMode && mod && ev.key.toLowerCase() === "c" && state.selected.size > 0) {
      ev.preventDefault();
      setClipboard("copy", getSelectedEntries());
    } else if (!state.trashMode && mod && ev.key.toLowerCase() === "x" && state.selected.size > 0) {
      ev.preventDefault();
      setClipboard("cut", getSelectedEntries());
    } else if (!state.trashMode && mod && ev.key.toLowerCase() === "v" && state.clipboard?.items?.length) {
      ev.preventDefault();
      pasteClipboard();
    } else if (ev.key === "Delete" && state.selected.size > 0) {
      ev.preventDefault();
      if (state.trashMode) confirmDeleteTrash(getSelectedEntries());
      else confirmMoveToTrash(getSelectedEntries());
    }
  });
}

function cacheElements() {
  els.sidebar = $("sidebar");
  els.sidebarBackdrop = $("sidebar-backdrop");
  els.btnSidebarToggle = $("btn-sidebar-toggle");
  els.btnSidebarClose = $("btn-sidebar-close");
  els.bookmarks = $("bookmarks-list");
  els.userBookmarks = $("user-bookmarks-list");
  els.btnPinCurrentSide = $("btn-pin-current-side");
  els.btnBookmarkToggle = $("btn-bookmark-toggle");
  els.btnOpenTrash = $("btn-open-trash");
  els.trashCount = $("trash-count");
  els.dropZone = $("drop-zone");
  els.dropOverlay = $("drop-overlay");
  els.breadcrumbs = $("breadcrumbs");
  els.pathForm = $("path-form");
  els.pathInput = $("path-input");
  els.btnEditPath = $("btn-edit-path");
  els.btnUp = $("btn-up");
  els.btnRefresh = $("btn-refresh");
  els.fileActionsBar = $("file-actions-bar");
  els.trashActionsBar = $("trash-actions-bar");
  els.btnTrashExit = $("btn-trash-exit");
  els.btnTrashEmpty = $("btn-trash-empty");
  els.btnNewFolder = $("btn-new-folder");
  els.btnNewFile = $("btn-new-file");
  els.btnUploadFiles = $("btn-upload-files");
  els.btnUploadFolder = $("btn-upload-folder");
  els.inputUploadFiles = $("input-upload-files");
  els.inputUploadFolder = $("input-upload-folder");
  els.btnPaste = $("btn-paste");
  els.btnClearClip = $("btn-clear-clip");
  els.searchForm = $("search-form");
  els.searchInput = $("search-input");
  els.btnSearchRecursive = $("btn-search-recursive");
  els.btnSearchClear = $("btn-search-clear");
  els.sortSelect = $("sort-select");
  els.viewGrid = $("view-grid");
  els.viewList = $("view-list");
  els.sizeControls = $("size-controls");
  els.toggleHidden = $("toggle-hidden");
  els.langSelect = $("lang-select");
  els.btnThemeToggle = $("btn-theme-toggle");
  els.selectionBar = $("selection-bar");
  els.selCount = $("sel-count");
  els.selNormalActions = $("sel-normal-actions");
  els.selTrashActions = $("sel-trash-actions");
  els.btnSelAll = $("btn-sel-all");
  els.btnSelDownload = $("btn-sel-download");
  els.btnSelCopy = $("btn-sel-copy");
  els.btnSelCut = $("btn-sel-cut");
  els.btnSelRename = $("btn-sel-rename");
  els.btnSelChmod = $("btn-sel-chmod");
  els.btnSelTrash = $("btn-sel-trash");
  els.btnSelRestore = $("btn-sel-restore");
  els.btnSelDeletePerm = $("btn-sel-delete-perm");
  els.btnSelCancel = $("btn-sel-cancel");
  els.statusText = $("status-text");
  els.searchBadge = $("search-badge");
  els.contentArea = $("content-area");
  els.container = $("entries-container");
  els.uploadPanel = $("upload-panel");
  els.upTitle = $("up-title");
  els.upDetail = $("up-detail");
  els.upFill = $("up-fill");
  els.btnUpCancel = $("btn-up-cancel");
  els.contextMenu = $("context-menu");
  els.lightbox = $("lightbox");
  els.lbBody = els.lightbox.querySelector(".lb-body");
  els.lbTitle = $("lb-title");
  els.lbMeta = $("lb-meta");
  els.lbPath = $("lb-path");
  els.lbCounter = $("lb-counter");
  els.lbStage = $("lb-stage");
  els.lbImgControls = $("lb-img-controls");
  els.btnLbClose = $("btn-lb-close");
  els.btnLbPrev = $("btn-lb-prev");
  els.btnLbNext = $("btn-lb-next");
  els.btnZoomFit = $("btn-zoom-fit");
  els.btnZoom100 = $("btn-zoom-100");
  els.btnZoomIn = $("btn-zoom-in");
  els.btnZoomOut = $("btn-zoom-out");
  els.btnBgCycle = $("btn-bg-cycle");
  els.btnCopyPath = $("btn-copy-path");
  els.btnOpenTab = $("btn-open-tab");
  els.btnDownload = $("btn-download");
  els.modalInput = $("modal-input");
  els.miForm = $("mi-form");
  els.miTitle = $("mi-title");
  els.miDesc = $("mi-desc");
  els.miInput = $("mi-input");
  els.miSubmit = $("mi-submit");
  els.modalChmod = $("modal-chmod");
  els.mcForm = $("mc-form");
  els.mcDesc = $("mc-desc");
  els.mcOctal = $("mc-octal");
  els.mcRecWrap = $("mc-rec-wrap");
  els.mcRecursive = $("mc-recursive");
  els.modalConfirm = $("modal-confirm");
  els.mfTitle = $("mf-title");
  els.mfDesc = $("mf-desc");
  els.mfConfirm = $("mf-confirm");
  els.toast = $("toast");
}

async function resolvePortableHelper() {
  const probeScript = [
    'for p in "${XDG_DATA_HOME:-$HOME/.local/share}/cockpit/media-browser/src/helper.py"',
    '"/usr/local/share/cockpit/media-browser/src/helper.py"',
    '"/usr/share/cockpit/media-browser/src/helper.py"; do',
    '[ -f "$p" ] && { printf "%s" "$p"; exit 0; }; done; exit 1',
  ].join(" ");
  const found = await cockpit.spawn(["sh", "-c", probeScript], { err: "message" });
  return found.trim();
}

function init() {
  cacheElements();
  detectInitialTheme();
  loadPrefs();
  setLanguage(state.langPref);
  applyI18nToDom(document);
  applyTheme();
  bindEvents();

  cockpit.transport.wait(async () => {
    try {
      const user = await cockpit.user();
      if (user && user.home) state.home = user.home;
    } catch { /* fallback below */ }

    try {
      state.helperPath = await resolvePortableHelper();
    } catch (err) {
      showError(t("err_helper_missing", { err: err.message || err }));
      return;
    }

    if (!state.home) {
      const parts = state.helperPath.split("/.local/share/");
      state.home = parts.length > 1 ? parts[0] : "/";
    }

    const startPath = getHashPath() || (await (async () => {
      const res = await runHelper(["list", "--", state.home]).catch(() => null);
      if (res && res.ok && res.bookmarks?.length > 0) return res.bookmarks[0].path;
      return state.home;
    })());
    await loadDirectory(startPath, { replaceHistory: true });
  });
}

document.addEventListener("DOMContentLoaded", init);
