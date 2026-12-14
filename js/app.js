// 我的收藏：主程式

import { checkConfig, SupabaseStore, DemoStore } from "./store.js";
import { $, $$, esc, toast, debounce, formatDate, errMessage, normalizeText, vibrate, TYPE_LABEL } from "./util.js";
import { normalizeBarcode, barcodeVariants, cleanBarcodeInput } from "./barcode.js";
import {
  lookupBook, bookSourceOrder, searchMusicBrainz, resolveMusicBrainzCover,
  searchDiscogs, discogsCover, externalSearchLinks,
} from "./lookup.js";
import { Scanner, decodeImageFile } from "./scanner.js";
import { compressImage } from "./image.js";
import { downloadCsv } from "./csv.js";

const KEYS = {
  demo: "collection.demo",
  view: "collection.view",
  sort: "collection.sort",
  theme: "collection.theme",
};

const state = {
  store: null,
  entered: false,
  items: [],
  covers: new Map(),
  filter: "all",
  query: "",
  sort: localStorage.getItem(KEYS.sort) || "added_desc",
  view: localStorage.getItem(KEYS.view) || "grid",
  loadedAt: 0,
  fromScan: false, // 這次新增是從掃描開始的：存好後自動回到掃描，方便連續整理
  flow: 0, // 使用者按了取消，就丟掉還在查詢中的結果
  sheetHandlers: {},
};

const collator = new Intl.Collator("zh-Hant-TW", { numeric: true, sensitivity: "base" });

const LABELS = {
  book: { title: "書名", creator: "作者", publisher: "出版社" },
  cd: { title: "專輯名", creator: "歌手", publisher: "唱片公司" },
  vinyl: { title: "專輯名", creator: "歌手", publisher: "唱片公司" },
};

const STATUS_TEXT = { found: "找到", ok: "正常", notfound: "沒有資料", error: "失敗", skipped: "略過" };
const RELEASE_STATUS = { Official: "正式發行", Promotion: "宣傳版", Bootleg: "非官方", Withdrawn: "已撤回" };
const COUNTRY = {
  TW: "台灣", JP: "日本", US: "美國", GB: "英國", XE: "歐洲", XW: "全球", KR: "韓國", CN: "中國",
  HK: "香港", DE: "德國", CA: "加拿大", AU: "澳洲", FR: "法國", NL: "荷蘭", IT: "義大利", SG: "新加坡",
  MY: "馬來西亞", TH: "泰國", PH: "菲律賓", ID: "印尼", BR: "巴西", MX: "墨西哥", RU: "俄羅斯", SE: "瑞典",
};

// =============================================================
// 啟動
// =============================================================
boot();

async function boot() {
  applyTheme(localStorage.getItem(KEYS.theme) || "auto");
  bindEvents();

  if (localStorage.getItem(KEYS.demo) === "1") return startDemo();

  const cfg = checkConfig();
  if (!cfg.ok) return showLogin(cfg);

  const authError = readAuthError();
  try {
    state.store = new SupabaseStore(cfg);
    state.store.onAuth = (session) => {
      if (session && !state.entered) enterMain();
    };
    const session = await state.store.init();
    cleanAuthParams();
    if (session) await enterMain();
    else showLogin(cfg, authError);
  } catch (e) {
    cleanAuthParams();
    showLogin(cfg, errMessage(e));
  }
}

function readAuthError() {
  const params = new URLSearchParams(location.search);
  const hash = new URLSearchParams(location.hash.slice(1));
  const msg = params.get("error_description") || hash.get("error_description") || params.get("error") || hash.get("error");
  if (!msg) return "";
  if (/signups? not allowed/i.test(msg)) return "這個 Google 帳號不能登入：網站已關閉新帳號註冊，只有擁有者能使用。";
  if (/access_denied/i.test(msg)) return "已取消登入。";
  return `登入失敗：${msg}`;
}

function cleanAuthParams() {
  if (/[?&](code|error)=|#.*(access_token|error)=/.test(location.href)) {
    history.replaceState(null, "", location.pathname);
  }
}

function showLogin(cfg, message = "") {
  state.entered = false;
  $("#view-main").hidden = true;
  $("#view-login").hidden = false;
  const msgEl = $("#login-message");
  const loginBtn = $("#btn-login");
  let text = message;
  let showDemo = false;

  if (!cfg.ok) {
    loginBtn.disabled = true;
    showDemo = true;
    if (cfg.reason === "secret") {
      text = "⚠ js/config.js 裡貼的是「秘密金鑰」（Secret key）！請立刻到 Supabase 後台把這把金鑰作廢重發，然後改貼 Publishable key。";
      msgEl.className = "notice danger";
    } else if (cfg.reason === "url") {
      text = "js/config.js 的 SUPABASE_URL 格式不對，應該是 https:// 開頭的網址。";
      msgEl.className = "notice";
    } else {
      text = "還沒設定 Supabase（js/config.js 還是空的）。請照 SETUP.md 的步驟填好；現在可以先用示範模式看看。";
      msgEl.className = "notice";
    }
  } else {
    loginBtn.disabled = false;
    msgEl.className = "notice";
  }
  msgEl.textContent = text;
  msgEl.hidden = !text;
  $("#btn-demo").hidden = !showDemo;
  $("#demo-hint").hidden = !showDemo;
}

async function startDemo() {
  state.store = new DemoStore();
  await state.store.init();
  localStorage.setItem(KEYS.demo, "1");
  await enterMain();
}

async function enterMain() {
  if (state.entered) return;
  state.entered = true;
  $("#view-login").hidden = true;
  $("#view-main").hidden = false;
  $("#demo-banner").hidden = !state.store.isDemo;
  $("#sort").value = state.sort;
  applyViewButtons();
  $("#empty").hidden = false;
  $("#empty").textContent = "載入中…";
  await reload();
}

async function reload() {
  try {
    state.items = await state.store.list();
    state.loadedAt = Date.now();
    state.covers = await state.store.coverUrls(state.items);
  } catch (e) {
    toast(errMessage(e), "error");
  }
  render();
}

// =============================================================
// 列表
// =============================================================
function coverSrc(item) {
  return (item.cover_path && state.covers.get(item.cover_path)) || item.cover_url || "";
}

function visibleItems() {
  const terms = normalizeText(state.query).split(/\s+/).filter(Boolean);
  let list = state.items.filter((i) => state.filter === "all" || i.type === state.filter);
  if (terms.length) {
    list = list.filter((i) => {
      const hay = normalizeText([i.title, i.creator, i.publisher, i.edition, i.note, i.barcode].join(" "));
      return terms.every((t) => hay.includes(t));
    });
  }
  const byTitle = (a, b) => collator.compare(a.title ?? "", b.title ?? "");
  const sorters = {
    added_desc: (a, b) => String(b.added_at).localeCompare(String(a.added_at)),
    added_asc: (a, b) => String(a.added_at).localeCompare(String(b.added_at)),
    title: byTitle,
    creator: (a, b) => {
      if (!a.creator !== !b.creator) return a.creator ? -1 : 1; // 沒填作者的排最後
      return collator.compare(a.creator ?? "", b.creator ?? "") || byTitle(a, b);
    },
  };
  return list.sort(sorters[state.sort] ?? sorters.added_desc);
}

function coverBox(item, src, size = "") {
  const img = src ? `<img src="${esc(src)}" alt="" loading="lazy" decoding="async">` : "";
  return `<span class="cover-box ${size} t-${esc(item.type)} ${src ? "" : "empty"}">${img}<span class="ph"><svg aria-hidden="true"><use href="#i-${esc(item.type)}"/></svg><span>${esc(item.title)}</span></span></span>`;
}

function cardHtml(item) {
  const src = coverSrc(item);
  if (state.view === "list") {
    const meta = [TYPE_LABEL[item.type], item.publisher, item.year, item.edition].filter(Boolean).join(" · ");
    return `<button class="row" type="button" data-id="${esc(item.id)}">
      ${coverBox(item, src, "sm")}
      <span class="row-main">
        <span class="row-title">${esc(item.title)}</span>
        <span class="row-sub">${esc(item.creator ?? "")}</span>
        <span class="row-meta">${esc(meta)}</span>
      </span>
    </button>`;
  }
  const badge = item.type === "book" ? "" : `<span class="badge t-${esc(item.type)}">${TYPE_LABEL[item.type]}</span>`;
  return `<button class="card" type="button" data-id="${esc(item.id)}">
    ${coverBox(item, src)}${badge}
    <span class="card-title">${esc(item.title)}</span>
    <span class="card-sub">${esc(item.creator ?? "")}</span>
  </button>`;
}

function render() {
  const counts = { all: state.items.length, book: 0, cd: 0, vinyl: 0 };
  for (const i of state.items) counts[i.type] = (counts[i.type] ?? 0) + 1;
  for (const chip of $$(".chip")) {
    const f = chip.dataset.filter;
    chip.querySelector("span").textContent = counts[f] ?? 0;
    chip.setAttribute("aria-pressed", String(f === state.filter));
  }
  $("#total").textContent = `共 ${state.items.length} 件`;

  const list = visibleItems();
  const box = $("#items");
  // 只看 CD 或黑膠時，封面牆改成正方形格子
  const square = state.view === "grid" && (state.filter === "cd" || state.filter === "vinyl");
  box.className = `items ${state.view}${square ? " square" : ""}`;
  box.innerHTML = list.map(cardHtml).join("");

  const empty = $("#empty");
  if (!state.items.length) {
    empty.innerHTML = "還沒有任何收藏。<br>按下面的「掃描條碼」開始吧！";
    empty.hidden = false;
  } else if (!list.length) {
    empty.textContent = "找不到符合的收藏。";
    empty.hidden = false;
  } else {
    empty.hidden = true;
  }
}

function applyViewButtons() {
  for (const b of $$("[data-view]")) b.setAttribute("aria-pressed", String(b.dataset.view === state.view));
}

function upsertItem(item) {
  const i = state.items.findIndex((x) => x.id === item.id);
  if (i >= 0) state.items[i] = item;
  else state.items.unshift(item);
}

function byId(id) {
  return state.items.find((i) => i.id === id);
}

// =============================================================
// 下方面板（sheet）
// =============================================================
function openSheet(html, handlers = {}) {
  $("#sheet-body").innerHTML = html;
  state.sheetHandlers = handlers;
  const dlg = $("#sheet");
  if (!dlg.open) dlg.showModal();
  $("#sheet-body").scrollTop = 0;
}

function closeSheet() {
  const dlg = $("#sheet");
  if (dlg.open) dlg.close();
}

// 使用者自己關掉：正在進行的查詢就不要再跳出結果
function dismissSheet() {
  state.flow++;
  closeSheet();
}

function progressHtml(title, sub = "") {
  return `<div class="progress">
    <div class="spinner" aria-hidden="true"></div>
    <p class="progress-title">${esc(title)}</p>
    ${sub ? `<p class="muted small">${esc(sub)}</p>` : ""}
    <button class="btn text" type="button" data-act="cancel">取消</button>
  </div>`;
}

function headHtml(title) {
  return `<header class="sheet-head"><h2>${esc(title)}</h2>
    <button class="icon-btn" type="button" data-close aria-label="關閉"><svg><use href="#i-close"/></svg></button></header>`;
}

// =============================================================
// 詳細資料
// =============================================================
function openDetail(item) {
  if (!item) return;
  const L = LABELS[item.type] ?? LABELS.book;
  const rows = [
    ["類型", TYPE_LABEL[item.type]],
    [L.creator, item.creator],
    [L.publisher, item.publisher],
    ["出版年", item.year],
    ["版本說明", item.edition],
    ["條碼", item.barcode],
    ["加入日期", formatDate(item.added_at)],
    ["備註", item.note],
  ].filter(([, v]) => v !== null && v !== undefined && v !== "");
  const src = coverSrc(item);
  openSheet(`${headHtml(item.title)}
    <div class="detail">
      <div class="detail-cover">${coverBox(item, src, "lg")}</div>
      <dl class="detail-list">${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join("")}</dl>
    </div>
    <footer class="sheet-foot">
      <button class="btn danger" type="button" data-act="delete">刪除</button>
      <span class="spacer"></span>
      <button class="btn primary" type="button" data-act="edit">編輯</button>
    </footer>`, {
    edit: () => {
      closeSheet();
      openEditorEdit(item);
    },
    delete: () => deleteItem(item),
  });
}

async function deleteItem(item) {
  if (!confirm(`確定要刪除「${item.title}」嗎？刪除後沒辦法復原。`)) return;
  try {
    await state.store.remove(item);
    state.items = state.items.filter((i) => i.id !== item.id);
    render();
    closeSheet();
    $("#editor").close();
    toast("已刪除");
  } catch (e) {
    toast(errMessage(e), "error");
  }
}

// =============================================================
// 掃描
// =============================================================
let scanner = null;

async function openScanner() {
  state.fromScan = true;
  const dlg = $("#scanner");
  if (!dlg.open) $("#manual-code").value = "";
  $("#btn-torch").hidden = true;
  $("#btn-torch").classList.remove("active");
  $("#btn-flip").hidden = true;
  $("#btn-zoom").hidden = true;
  $(".scan-view").classList.remove("no-camera");
  if (!dlg.open) dlg.showModal();
  scanner ??= new Scanner($("#scan-video"), {
    onCode: (code) => {
      vibrate(80);
      closeScanner();
      handleCode(code);
    },
    onStatus: (s) => ($("#scan-status").textContent = s),
  });
  try {
    await scanner.start();
    if (!dlg.open) return scanner.stop();
    showScanTools();
    $("#btn-flip").hidden = (await scanner.cameras()).length < 2;
  } catch (e) {
    $("#scan-status").textContent = errMessage(e);
    $(".scan-view").classList.add("no-camera");
  }
}

function showScanTools() {
  $("#btn-torch").hidden = !scanner.canTorch;
  $("#btn-torch").classList.toggle("active", scanner.torchOn);
  const zoomBtn = $("#btn-zoom");
  zoomBtn.hidden = !scanner.zoomInfo;
  zoomBtn.textContent = `放大 ${formatZoom(scanner.zoomLevel)}`;
}

function formatZoom(z) {
  return `${Math.round(z * 10) / 10}×`;
}

// 點畫面重新對焦
async function tapToFocus(e) {
  if (!scanner?.stream || $(".scan-view").classList.contains("no-camera")) return;
  const video = $("#scan-video");
  const rect = video.getBoundingClientRect();
  const vw = video.videoWidth || rect.width;
  const vh = video.videoHeight || rect.height;
  // 影片是 object-fit: cover，要換算成整張畫面上的位置（0～1）
  const scale = Math.max(rect.width / vw, rect.height / vh);
  const dx = (rect.width - vw * scale) / 2;
  const dy = (rect.height - vh * scale) / 2;
  const x = Math.min(1, Math.max(0, (e.clientX - rect.left - dx) / (vw * scale)));
  const y = Math.min(1, Math.max(0, (e.clientY - rect.top - dy) / (vh * scale)));
  const ok = await scanner.focusAt(x, y);
  if (!ok) {
    toast("這支手機不能從網頁手動對焦，可以拿遠一點或改用「拍照辨識」");
    return;
  }
  const ring = $("#focus-ring");
  const view = $(".scan-view").getBoundingClientRect();
  ring.style.left = `${e.clientX - view.left}px`;
  ring.style.top = `${e.clientY - view.top}px`;
  ring.hidden = false;
  ring.classList.remove("pop");
  void ring.offsetWidth; // 讓動畫重新開始
  ring.classList.add("pop");
  clearTimeout(tapToFocus.timer);
  tapToFocus.timer = setTimeout(() => (ring.hidden = true), 900);
}

// 用手機內建相機拍一張，再從照片找條碼
async function scanFromPhoto(e) {
  const input = e.target;
  const file = input.files?.[0];
  input.value = "";
  if (!file) return openScanner();
  $(".scan-view").classList.add("no-camera");
  $("#scan-status").textContent = "辨識照片中…";
  try {
    const code = await decodeImageFile(file);
    if (code) {
      vibrate(80);
      closeScanner();
      handleCode(code);
      return;
    }
    toast("照片裡找不到條碼。請讓條碼清楚、佔畫面一半左右再拍一次", "error");
  } catch (err) {
    toast(errMessage(err), "error");
  }
  if ($("#scanner").open) openScanner();
}

function closeScanner() {
  scanner?.stop();
  const dlg = $("#scanner");
  if (dlg.open) dlg.close();
}

function submitManualCode(e) {
  e.preventDefault();
  const raw = $("#manual-code").value.trim();
  if (!raw) return;
  const n = normalizeBarcode(raw);
  if (!n.valid) {
    toast("這個條碼好像打錯了（最後一碼檢查不通過），請再確認一次", "error");
    return;
  }
  closeScanner();
  handleCode(n.code);
}

// =============================================================
// 查詢流程
// =============================================================
async function handleCode(raw, { skipDuplicate = false } = {}) {
  const n = normalizeBarcode(raw);
  const flow = ++state.flow;
  openSheet(progressHtml("檢查是否已經有了…", `條碼 ${n.code}`), { cancel: dismissSheet });
  try {
    if (!skipDuplicate) {
      const dups = await state.store.findByBarcodes(barcodeVariants(n.code));
      if (flow !== state.flow) return;
      if (dups.length) return showDuplicate(dups, n);
    }
    if (n.kind === "isbn") await runBookLookup(n, flow);
    else await runMusicLookup(n, flow);
  } catch (e) {
    if (flow !== state.flow) return;
    openEditorNew(
      { type: n.kind === "isbn" ? "book" : "cd", barcode: n.code },
      { notFound: true, kind: n.kind, code: n.code, error: errMessage(e) },
    );
  }
}

function showDuplicate(dups, n) {
  for (const d of dups) upsertItem(d);
  render();
  vibrate([150, 80, 150]);
  const cards = dups.map((d) => `<button class="row dup-item" type="button" data-act="open" data-id="${esc(d.id)}">
      ${coverBox(d, coverSrc(d), "sm")}
      <span class="row-main">
        <span class="row-title">${esc(d.title)}</span>
        <span class="row-sub">${esc(d.creator ?? "")}</span>
        <span class="row-meta">${esc([TYPE_LABEL[d.type], d.edition, `${formatDate(d.added_at)} 加入`].filter(Boolean).join(" · "))}</span>
      </span>
    </button>`).join("");
  openSheet(`<div class="dup">
      <div class="dup-banner" role="alert">
        <span class="dup-icon" aria-hidden="true">!</span>
        <span><strong>已經有了！</strong><br>這個條碼已經在你的收藏裡</span>
      </div>
      <p class="muted small">條碼 ${esc(n.code)}</p>
      ${cards}
      <div class="sheet-actions">
        ${state.fromScan ? `<button class="btn primary" type="button" data-act="rescan">繼續掃描</button>` : ""}
        <button class="btn secondary" type="button" data-act="close">關閉</button>
      </div>
      <button class="btn text small" type="button" data-act="addanyway">還是要再新增一筆（例如第二份）</button>
    </div>`, {
    open: (el) => openDetail(byId(el.dataset.id)),
    rescan: () => {
      closeSheet();
      openScanner();
    },
    close: dismissSheet,
    addanyway: () => handleCode(n.code, { skipDuplicate: true }),
  });
}

async function runBookLookup(n, flow) {
  openSheet(progressHtml("查詢書籍資料…", bookSourceOrder(n.code).join(" → ")), { cancel: dismissSheet });
  const result = await lookupBook(state.store, n.code);
  if (flow !== state.flow) return;
  const list = result.candidates ?? [];
  if (list.length === 1) return chooseCandidate(list[0], n, flow);
  if (list.length > 1) return showCandidates(list, n, flow);
  openEditorNew({ type: "book", barcode: n.code }, { notFound: true, kind: "isbn", code: n.code, tried: result.tried });
}

async function runMusicLookup(n, flow) {
  openSheet(progressHtml("查詢 MusicBrainz…", `條碼 ${n.code}`), { cancel: dismissSheet });
  let list = [];
  let mbError = "";
  try {
    list = await searchMusicBrainz(n.code, {
      onRetry: (count) => {
        const title = $("#sheet .progress-title");
        if (title && flow === state.flow) title.textContent = `MusicBrainz 忙碌中，重試第 ${count} 次…`;
      },
    });
  } catch (e) {
    mbError = errMessage(e);
  }
  if (flow !== state.flow) return;
  if (list.length === 1) return chooseCandidate(list[0], n, flow);
  if (list.length > 1) return showCandidates(list, n, flow, { allowDiscogs: !state.store.isDemo });

  openSheet(progressHtml(mbError ? "MusicBrainz 連線失敗，改查 Discogs…" : "MusicBrainz 沒有資料，改查 Discogs…", `條碼 ${n.code}`), { cancel: dismissSheet });
  let dg;
  try {
    dg = await searchDiscogs(state.store, n.code);
  } catch (e) {
    dg = { candidates: [], error: errMessage(e) };
  }
  if (flow !== state.flow) return;
  const dlist = dg.candidates ?? [];
  if (dlist.length === 1) return chooseCandidate(dlist[0], n, flow);
  if (dlist.length > 1) return showCandidates(dlist, n, flow);
  openEditorNew({ type: "cd", barcode: n.code }, {
    notFound: true,
    kind: "music",
    code: n.code,
    tried: [
      { name: "MusicBrainz", status: mbError ? "error" : "notfound", message: mbError },
      { name: "Discogs", status: dg.error ? "error" : "notfound", message: dg.error },
    ],
  });
}

function candidateMeta(c) {
  return [
    c.year,
    COUNTRY[c.country] ?? c.country,
    c.publisher,
    c.catno,
    c.formatText,
    RELEASE_STATUS[c.status],
  ].filter(Boolean).join(" · ");
}

function showCandidates(list, n, flow, { allowDiscogs = false } = {}) {
  const items = list.map((c, i) => {
    const thumb = c.thumbUrl || c.coverUrl;
    const img = thumb
      ? `<img src="${esc(thumb)}" alt="" loading="lazy" ${c.thumbFallback ? `data-fallback="${esc(c.thumbFallback)}"` : ""}>`
      : "";
    const type = c.type || (n.kind === "isbn" ? "book" : "cd");
    return `<button class="cand" type="button" data-act="pick" data-i="${i}">
      <span class="cover-box sm t-${type} ${thumb ? "" : "empty"}">${img}<span class="ph"><svg aria-hidden="true"><use href="#i-${type}"/></svg></span></span>
      <span class="cand-main">
        <strong>${esc(c.title)}</strong>
        <span>${esc(c.creator ?? "")}</span>
        <span class="muted small">${esc(candidateMeta(c))}</span>
        ${c.edition ? `<span class="small cand-edition">${esc(c.edition)}</span>` : ""}
      </span>
    </button>`;
  }).join("");
  const source = list[0]?.sourceName ?? "";
  openSheet(`${headHtml(`找到 ${list.length} 個版本`)}
    <p class="muted small sheet-pad">條碼 ${esc(n.code)}（資料來自 ${esc(source)}）。請選你手上的那一個：</p>
    <div class="cands">${items}</div>
    <div class="sheet-actions">
      ${allowDiscogs ? `<button class="btn secondary" type="button" data-act="discogs">改查 Discogs</button>` : ""}
      <button class="btn text" type="button" data-act="manual">都不是，手動輸入</button>
    </div>`, {
    pick: (el) => chooseCandidate(list[Number(el.dataset.i)], n, flow),
    discogs: async () => {
      const f = ++state.flow;
      openSheet(progressHtml("查詢 Discogs…", `條碼 ${n.code}`), { cancel: dismissSheet });
      try {
        const dg = await searchDiscogs(state.store, n.code);
        if (f !== state.flow) return;
        const dl = dg.candidates ?? [];
        if (dl.length) return showCandidates(dl, n, f);
        toast(dg.error || "Discogs 也沒有這個條碼", dg.error ? "error" : "");
      } catch (e) {
        toast(errMessage(e), "error");
      }
      if (f === state.flow) showCandidates(list, n, f, { allowDiscogs: false });
    },
    manual: () => openEditorNew({ type: n.kind === "isbn" ? "book" : "cd", barcode: n.code }, { kind: n.kind, code: n.code }),
  });
}

async function chooseCandidate(c, n, flow) {
  const draft = {
    type: c.type || (n.kind === "isbn" ? "book" : "cd"),
    barcode: n.code,
    title: c.title,
    creator: c.creator,
    publisher: c.publisher,
    year: c.year,
    edition: c.edition,
    source: c.source,
    source_id: c.sourceId ?? null,
    cover_url: c.coverUrl || "",
  };
  if (c.source === "musicbrainz") {
    openSheet(progressHtml("尋找封面…", "Cover Art Archive"), { cancel: dismissSheet });
    let cover = await resolveMusicBrainzCover(c);
    if (!cover && !state.store.isDemo) cover = await discogsCover(state.store, n.code, draft.type);
    if (flow !== state.flow) return;
    draft.cover_url = cover;
  }
  openEditorNew(draft, { sourceName: c.sourceName, kind: n.kind, code: n.code });
}

// =============================================================
// 新增／編輯
// =============================================================
const ed = { item: null, draft: {}, blob: null, external: "", remove: false, objectUrl: "" };

function triedHtml(tried = []) {
  if (!tried?.length) return "";
  return `<ul class="tried">${tried.map((t) => `<li>${esc(t.name)}：${esc(STATUS_TEXT[t.status] ?? t.status)}${t.message ? `（${esc(t.message)}）` : ""}</li>`).join("")}</ul>`;
}

function openEditorNew(draft, opts = {}) {
  closeSheet();
  ed.item = null;
  ed.draft = draft;
  ed.blob = null;
  ed.external = draft.cover_url || "";
  ed.remove = false;
  $("#editor-title").textContent = "新增收藏";
  $("#btn-delete").hidden = true;
  $("#edit-added").hidden = true;

  const notice = $("#edit-notice");
  if (opts.notFound) {
    const links = externalSearchLinks(opts.code ?? draft.barcode ?? "", opts.kind);
    notice.className = "notice warn";
    notice.innerHTML = `<strong>查不到這個條碼的資料，請手動輸入。</strong>
      ${opts.error ? `<p class="small">${esc(opts.error)}</p>` : ""}
      ${triedHtml(opts.tried)}
      ${draft.barcode ? `<p class="links">${links.map((l) => `<a href="${esc(l.url)}" target="_blank" rel="noopener noreferrer">${esc(l.label)}</a>`).join("")}</p>` : ""}`;
    notice.hidden = false;
  } else if (opts.sourceName) {
    notice.className = "notice info";
    notice.textContent = `資料來自 ${opts.sourceName}，請確認後儲存（每一欄都可以修改）。`;
    notice.hidden = false;
  } else {
    notice.hidden = true;
  }

  fillForm(draft);
  $("#editor").showModal();
  if (opts.notFound || !draft.barcode) setTimeout(() => $("#edit-form [name=title]").focus(), 50);
}

function openEditorEdit(item) {
  ed.item = item;
  ed.draft = item;
  ed.blob = null;
  ed.external = "";
  ed.remove = false;
  state.fromScan = false;
  $("#editor-title").textContent = "編輯";
  $("#btn-delete").hidden = false;
  $("#edit-notice").hidden = true;
  const added = $("#edit-added");
  added.textContent = `加入日期：${formatDate(item.added_at)}`;
  added.hidden = false;
  fillForm(item);
  $("#editor").showModal();
}

function fillForm(d) {
  const form = $("#edit-form");
  for (const name of ["title", "creator", "publisher", "year", "barcode", "edition", "note"]) {
    form.elements[name].value = d[name] ?? "";
  }
  const type = ["book", "cd", "vinyl"].includes(d.type) ? d.type : "book";
  form.querySelector(`input[name=type][value=${type}]`).checked = true;
  updateLabels();
  updateCoverPreview();
}

function currentType() {
  return $("#edit-form input[name=type]:checked")?.value ?? "book";
}

function updateLabels() {
  const L = LABELS[currentType()];
  $("#label-title").textContent = L.title;
  $("#label-creator").textContent = L.creator;
  $("#label-publisher").textContent = L.publisher;
  $("#edit-form [name=edition]").placeholder = currentType() === "book"
    ? "例：特別版、精裝、作者簽名"
    : currentType() === "vinyl" ? "例：彩膠顏色、限量編號、180g" : "例：特別版、日本版、初回限定";
  updateCoverPreview();
}

function updateCoverPreview() {
  if (ed.objectUrl) {
    URL.revokeObjectURL(ed.objectUrl);
    ed.objectUrl = "";
  }
  let src = "";
  let note = "";
  if (ed.blob) {
    ed.objectUrl = URL.createObjectURL(ed.blob);
    src = ed.objectUrl;
    note = `已選好照片（壓縮後 ${Math.round(ed.blob.size / 1024)} KB）`;
  } else if (!ed.remove && ed.external) {
    src = ed.external;
    note = "封面從網路找到的，儲存時會一起存進你的空間";
  } else if (!ed.remove && ed.item) {
    src = coverSrc(ed.item);
  }
  if (!src) note = "沒有封面，可以拍一張";
  const fake = { type: currentType(), title: $("#edit-form [name=title]").value || "" };
  $("#cover-preview").innerHTML = coverBox(fake, src, "lg");
  $("#cover-note").textContent = note;
  $("#cover-remove").hidden = !src;
}

async function onCoverFile(e) {
  const file = e.target.files?.[0];
  e.target.value = "";
  if (!file) return;
  $("#cover-note").textContent = "壓縮照片中…";
  try {
    ed.blob = await compressImage(file);
    ed.remove = false;
    ed.external = "";
    updateCoverPreview();
  } catch (err) {
    toast(errMessage(err), "error");
    updateCoverPreview();
  }
}

function readForm() {
  const f = $("#edit-form").elements;
  const yearText = f.year.value.trim();
  return {
    type: currentType(),
    title: f.title.value.trim(),
    creator: f.creator.value.trim(),
    publisher: f.publisher.value.trim(),
    year: yearText ? Number(yearText) : null,
    barcode: cleanBarcodeInput(f.barcode.value),
    edition: f.edition.value.trim(),
    note: f.note.value.trim(),
  };
}

async function confirmBarcodeNotDuplicated(fields) {
  if (!fields.barcode) return true;
  if (ed.item && cleanBarcodeInput(ed.item.barcode) === fields.barcode) return true;
  if (!ed.item && ed.draft.barcode === fields.barcode && state.fromScan) return true; // 掃描流程已經檢查過
  const dups = (await state.store.findByBarcodes(barcodeVariants(fields.barcode))).filter((d) => d.id !== ed.item?.id);
  if (!dups.length) return true;
  return confirm(`這個條碼已經有一筆「${dups[0].title}」了，還是要儲存嗎？`);
}

async function saveEditor(e) {
  e.preventDefault();
  const fields = readForm();
  if (!fields.title) {
    toast(`請填${LABELS[fields.type].title}`, "error");
    $("#edit-form [name=title]").focus();
    return;
  }
  if (fields.year !== null && !(Number.isInteger(fields.year) && fields.year >= 1000 && fields.year <= 2999)) {
    toast("出版年請填 4 位數的西元年，例如 2024", "error");
    $("#edit-form [name=year]").focus();
    return;
  }
  if (fields.type !== "book") fields.reading_status = null;

  const btn = $("#btn-save");
  btn.disabled = true;
  btn.textContent = "儲存中…";
  try {
    if (!(await confirmBarcodeNotDuplicated(fields))) return;

    let blob = ed.blob;
    if (!blob && ed.external && !ed.remove && !state.store.isDemo) {
      btn.textContent = "存封面中…";
      try {
        blob = await compressImage(await state.store.fetchImage(ed.external));
      } catch (_) {
        // 抓不下來就只記住網址，照樣可以顯示
      }
    }

    let saved;
    if (!ed.item) {
      fields.source = ed.draft.source || "manual";
      fields.source_id = ed.draft.source_id ?? null;
      fields.cover_url = ed.blob ? null : (ed.external || null);
      saved = await state.store.create(fields, blob);
    } else {
      if (ed.blob) fields.cover_url = null;
      saved = await state.store.update(ed.item, fields, { blob, remove: ed.remove && !blob });
    }

    upsertItem(saved);
    const urls = await state.store.coverUrls([saved]);
    for (const [k, v] of urls) state.covers.set(k, v);
    render();
    $("#editor").close();

    if (!ed.item) {
      toast(`已加入「${saved.title}」`, "ok");
      if (state.fromScan) openScanner();
    } else {
      toast("已儲存", "ok");
    }
  } catch (err) {
    toast(errMessage(err), "error");
  } finally {
    btn.disabled = false;
    btn.textContent = "儲存";
  }
}

// =============================================================
// 選單
// =============================================================
function openMenu() {
  const demo = state.store.isDemo;
  const theme = localStorage.getItem(KEYS.theme) || "auto";
  const themeBtn = (v, label) => `<button type="button" data-act="theme" data-v="${v}" aria-pressed="${theme === v}">${label}</button>`;
  openSheet(`${headHtml("選單")}
    <p class="muted small sheet-pad">${demo ? "" : "登入帳號："}${esc(state.store.user?.email ?? "")}</p>
    <div class="menu">
      <button class="menu-item" type="button" data-act="csv">匯出 CSV 備份<span class="muted small">${state.items.length} 筆</span></button>
      <button class="menu-item" type="button" data-act="reload">重新整理資料</button>
      ${demo ? "" : `<button class="menu-item" type="button" data-act="selftest">測試查詢服務</button>`}
      <div class="menu-item">外觀<div class="seg small" role="group" aria-label="外觀">${themeBtn("auto", "跟系統")}${themeBtn("light", "淺色")}${themeBtn("dark", "深色")}</div></div>
      <button class="menu-item" type="button" data-act="help">網站打不開？（Supabase 暫停）</button>
      <button class="menu-item danger-text" type="button" data-act="logout">${demo ? "離開示範模式" : "登出"}</button>
    </div>`, {
    csv: () => {
      if (!state.items.length) return toast("還沒有資料可以匯出");
      downloadCsv(state.items);
      toast("已下載 CSV 備份", "ok");
    },
    reload: async () => {
      closeSheet();
      await reload();
      toast("已更新", "ok");
    },
    selftest: runSelfTest,
    theme: (el) => {
      applyTheme(el.dataset.v);
      for (const b of $$("#sheet [data-act=theme]")) b.setAttribute("aria-pressed", String(b === el));
    },
    help: showPauseHelp,
    logout: async () => {
      if (demo) {
        localStorage.removeItem(KEYS.demo);
      } else {
        await state.store.signOut();
      }
      location.reload();
    },
  });
}

async function runSelfTest() {
  const flow = ++state.flow;
  openSheet(progressHtml("測試查詢服務中…", "大約需要 10–20 秒"), { cancel: dismissSheet });
  try {
    const r = await state.store.callFunction({ action: "selftest" });
    if (flow !== state.flow) return;
    const icon = { ok: "✓", notfound: "？", error: "✗", skipped: "–" };
    openSheet(`${headHtml("查詢服務測試結果")}
      <ul class="selftest">
        ${(r.checks ?? []).map((c) => `<li class="st-${esc(c.status)}"><span class="st-icon">${icon[c.status] ?? "?"}</span>
          <span><strong>${esc(c.name)}</strong>：${esc(STATUS_TEXT[c.status] ?? c.status)}${c.ms ? `（${(c.ms / 1000).toFixed(1)} 秒）` : ""}
          ${c.message ? `<br><span class="muted small">${esc(c.message)}</span>` : ""}</span></li>`).join("")}
      </ul>
      <p class="small sheet-pad">Google Books 金鑰：${r.hasGoogleKey ? "已設定" : "<strong>還沒設定</strong>"}<br>
      Discogs token：${r.hasDiscogsToken ? "已設定" : "<strong>還沒設定</strong>"}</p>
      <div class="sheet-actions"><button class="btn primary" type="button" data-act="close">好</button></div>`, { close: closeSheet });
  } catch (e) {
    if (flow !== state.flow) return;
    openSheet(`${headHtml("測試失敗")}<p class="notice danger">${esc(errMessage(e))}</p>
      <div class="sheet-actions"><button class="btn primary" type="button" data-act="close">好</button></div>`, { close: closeSheet });
  }
}

function showPauseHelp() {
  openSheet(`${headHtml("網站打不開怎麼辦？")}
    <div class="prose">
      <p>Supabase 免費版如果<strong>一週都沒什麼使用</strong>，會把專案暫停，網頁就會一直載入失敗或登不進去。暫停前 Supabase 會寄信通知你。</p>
      <p><strong>資料不會消失</strong>，恢復步驟：</p>
      <ol>
        <li>用電腦或手機打開 <a href="https://supabase.com/dashboard" target="_blank" rel="noopener noreferrer">supabase.com/dashboard</a> 並登入。</li>
        <li>點你的專案（會標示 Paused）。</li>
        <li>按 <strong>Resume project</strong>（恢復專案），再按確認。</li>
        <li>等幾分鐘，畫面顯示專案正常後，回到這個網頁重新整理。</li>
      </ol>
      <p class="muted small">暫停後一年內都可以這樣恢復。平常每週打開這個網頁一次，就不會被暫停。</p>
    </div>
    <div class="sheet-actions"><button class="btn primary" type="button" data-act="close">知道了</button></div>`, { close: closeSheet });
}

// =============================================================
// 外觀
// =============================================================
function applyTheme(mode) {
  const root = document.documentElement;
  if (mode === "light" || mode === "dark") root.dataset.theme = mode;
  else delete root.dataset.theme;
  localStorage.setItem(KEYS.theme, mode);
  const colors = { light: "#f6f5f2", dark: "#151515" };
  for (const meta of $$('meta[name="theme-color"]')) {
    const own = meta.media.includes("dark") ? "dark" : "light";
    meta.content = colors[mode === "auto" ? own : mode];
  }
}

// =============================================================
// 事件
// =============================================================
function bindEvents() {
  $("#btn-login").addEventListener("click", async () => {
    try {
      await state.store.signIn();
    } catch (e) {
      toast(errMessage(e), "error");
    }
  });
  $("#btn-demo").addEventListener("click", startDemo);
  $("#btn-menu").addEventListener("click", openMenu);
  $("#btn-scan").addEventListener("click", openScanner);
  $("#btn-add").addEventListener("click", () => {
    state.fromScan = false;
    openEditorNew({ type: state.filter === "all" ? "book" : state.filter });
  });

  $("#search").addEventListener("input", debounce((e) => {
    state.query = e.target.value;
    render();
  }, 150));
  for (const chip of $$(".chip")) {
    chip.addEventListener("click", () => {
      state.filter = chip.dataset.filter;
      render();
    });
  }
  $("#sort").addEventListener("change", (e) => {
    state.sort = e.target.value;
    localStorage.setItem(KEYS.sort, state.sort);
    render();
  });
  for (const b of $$("[data-view]")) {
    b.addEventListener("click", () => {
      state.view = b.dataset.view;
      localStorage.setItem(KEYS.view, state.view);
      applyViewButtons();
      render();
    });
  }
  $("#items").addEventListener("click", (e) => {
    const card = e.target.closest("[data-id]");
    if (card) openDetail(byId(card.dataset.id));
  });

  // 圖片載入失敗：先試備用網址，再不行就顯示文字封面
  const onImgError = (e) => {
    const img = e.target;
    if (img.tagName !== "IMG") return;
    if (img.dataset.fallback) {
      const next = img.dataset.fallback;
      delete img.dataset.fallback;
      img.src = next;
      return;
    }
    img.closest(".cover-box")?.classList.add("broken");
  };
  for (const el of [$("#items"), $("#sheet"), $("#editor")]) el.addEventListener("error", onImgError, true);

  // 掃描視窗
  $("#scanner").addEventListener("close", () => scanner?.stop());
  $("#scanner").addEventListener("click", (e) => {
    if (e.target.closest("[data-close]")) closeScanner();
  });
  $("#manual-form").addEventListener("submit", submitManualCode);
  $("#btn-torch").addEventListener("click", async () => {
    try {
      const on = await scanner.toggleTorch();
      $("#btn-torch").classList.toggle("active", on);
    } catch (_) {
      toast("這支手機不能從網頁開手電筒");
    }
  });
  $("#btn-flip").addEventListener("click", async () => {
    try {
      await scanner.switchCamera();
      showScanTools();
    } catch (e) {
      $("#scan-status").textContent = errMessage(e);
    }
  });
  $("#btn-zoom").addEventListener("click", async () => {
    const z = await scanner.cycleZoom();
    $("#btn-zoom").textContent = `放大 ${formatZoom(z)}`;
  });
  $(".scan-view").addEventListener("click", tapToFocus);
  // 開內建相機前先把網頁的鏡頭關掉，不然內建相機可能打不開
  $("#btn-photo").addEventListener("click", () => {
    scanner?.stop();
    $("#scan-status").textContent = "等你拍照…";
  });
  $("#scan-photo").addEventListener("change", scanFromPhoto);
  $("#scan-photo").addEventListener("cancel", () => {
    if ($("#scanner").open) openScanner();
  });

  // 下方面板
  const sheet = $("#sheet");
  sheet.addEventListener("click", (e) => {
    if (e.target === sheet) return dismissSheet(); // 點到外面的暗色區域
    if (e.target.closest("[data-close]")) return dismissSheet();
    const act = e.target.closest("[data-act]");
    if (act) state.sheetHandlers[act.dataset.act]?.(act);
  });
  sheet.addEventListener("cancel", () => state.flow++);

  // 編輯視窗
  const editor = $("#editor");
  editor.addEventListener("click", (e) => {
    if (e.target.closest("[data-close]")) editor.close();
  });
  editor.addEventListener("close", () => {
    if (ed.objectUrl) URL.revokeObjectURL(ed.objectUrl);
    ed.objectUrl = "";
  });
  $("#edit-form").addEventListener("submit", saveEditor);
  $("#edit-form").addEventListener("change", (e) => {
    if (e.target.name === "type") updateLabels();
  });
  $("#cover-camera").addEventListener("change", onCoverFile);
  $("#cover-file").addEventListener("change", onCoverFile);
  $("#cover-remove").addEventListener("click", () => {
    ed.blob = null;
    ed.external = "";
    ed.remove = true;
    updateCoverPreview();
  });
  $("#btn-delete").addEventListener("click", () => ed.item && deleteItem(ed.item));

  // 從別的 App 切回來時，順便抓另一台裝置新增的資料
  document.addEventListener("visibilitychange", () => {
    const busy = $("#editor").open || $("#scanner").open || $("#sheet").open;
    if (!document.hidden && state.entered && !busy && Date.now() - state.loadedAt > 60_000) reload();
  });
}
