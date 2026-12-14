// 共用小工具

export const TYPE_LABEL = { book: "書", cd: "CD", vinyl: "黑膠" };

export function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[c]);
}

export function $(sel, root = document) {
  return root.querySelector(sel);
}

export function $$(sel, root = document) {
  return [...root.querySelectorAll(sel)];
}

export function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

export function debounce(fn, ms) {
  let t;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), ms);
  };
}

let toastTimer;
export function toast(message, kind = "") {
  const el = $("#toast");
  // 提示要蓋在所有視窗（掃描、編輯）上面，不然會被擋住看不到
  if (typeof el.showPopover === "function") {
    if (!el.hasAttribute("popover")) el.setAttribute("popover", "manual");
    if (el.matches(":popover-open")) el.hidePopover();
    el.showPopover(); // 重新打開，才會排到最新開的視窗上面
  } else {
    const host = [...document.querySelectorAll("dialog[open]")].pop() ?? document.body;
    if (el.parentElement !== host) host.append(el);
  }
  el.textContent = message;
  el.className = `toast show ${kind}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.className = "toast";
    toastTimer = setTimeout(() => {
      if (el.matches?.(":popover-open")) el.hidePopover();
    }, 250);
  }, kind === "error" ? 6000 : 3000);
}

export function formatDate(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("zh-TW", { year: "numeric", month: "2-digit", day: "2-digit" });
}

export function errMessage(e) {
  const m = String(e?.message ?? e ?? "發生錯誤");
  if (/Failed to fetch|NetworkError|Load failed/i.test(m)) return "連不上網路或伺服器，請確認網路後再試";
  return m;
}

// 用來搜尋：全形轉半形、忽略大小寫
export function normalizeText(s) {
  return String(s ?? "").normalize("NFKC").toLowerCase();
}

export function vibrate(pattern) {
  try {
    navigator.vibrate?.(pattern);
  } catch (_) {
    // 有些瀏覽器不支援震動
  }
}
