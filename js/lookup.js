// 自動查資料
// 書：交給查詢小幫手（Edge Function）依序查國家圖書館、Google Books、Open Library
// CD／黑膠：瀏覽器直接查 MusicBrainz 與 Cover Art Archive，查不到再請小幫手查 Discogs

import { barcodeVariants, stripLeadingZeros, isTaiwanIsbn } from "./barcode.js";
import { sleep } from "./util.js";

export function bookSourceOrder(isbn) {
  return isTaiwanIsbn(isbn)
    ? ["國家圖書館", "Google Books", "Open Library"]
    : ["Google Books", "Open Library", "國家圖書館"];
}

// ---------- 書 ----------
export async function lookupBook(store, isbn) {
  if (store.isDemo) return await lookupBookInBrowser(isbn);
  return await store.callFunction({ action: "book", isbn });
}

// 示範模式沒有小幫手，只能查允許網頁直接呼叫的 Open Library
async function lookupBookInBrowser(isbn) {
  const tried = [{ name: "國家圖書館", status: "skipped", message: "示範模式無法查詢" }];
  try {
    const res = await fetch(`https://openlibrary.org/api/books?bibkeys=ISBN:${isbn}&format=json&jscmd=data`);
    const d = (await res.json())[`ISBN:${isbn}`];
    tried.push({ name: "Open Library", status: d ? "found" : "notfound" });
    if (d) {
      return {
        isbn,
        tried,
        candidates: [{
          source: "openlibrary",
          sourceName: "Open Library",
          type: "book",
          title: d.subtitle ? `${d.title}：${d.subtitle}` : d.title,
          creator: (d.authors ?? []).map((a) => a.name).join("、"),
          publisher: (d.publishers ?? []).map((p) => p.name).join("、"),
          year: Number(String(d.publish_date ?? "").match(/\d{4}/)?.[0]) || null,
          edition: "",
          coverUrl: d.cover?.large ?? d.cover?.medium ?? "",
          sourceId: d.key ?? "",
        }],
      };
    }
  } catch (e) {
    tried.push({ name: "Open Library", status: "error", message: String(e.message ?? e) });
  }
  return { isbn, tried, candidates: [] };
}

// ---------- MusicBrainz ----------
const MB = "https://musicbrainz.org/ws/2/";
let mbNextAt = 0;

// MusicBrainz 規定每秒最多查一次；它忙的時候會回 503，就等一下再試
async function mbJson(url, onRetry) {
  const attempts = 6;
  for (let attempt = 0; attempt < attempts; attempt++) {
    const wait = mbNextAt - Date.now();
    if (wait > 0) await sleep(wait);
    mbNextAt = Date.now() + 1100;
    let res;
    try {
      res = await fetch(url, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(15000) });
    } catch (e) {
      if (attempt === attempts - 1) throw new Error("連不上 MusicBrainz");
      onRetry?.(attempt + 1);
      await sleep(1500);
      continue;
    }
    if (res.status === 503 || res.status === 429) {
      if (attempt === attempts - 1) break;
      onRetry?.(attempt + 1);
      await sleep(1500 + 1000 * attempt);
      continue;
    }
    if (!res.ok) throw new Error(`MusicBrainz 回應 HTTP ${res.status}`);
    return await res.json();
  }
  throw new Error("MusicBrainz 現在很忙，請稍後再試");
}

function kindFromFormats(formats) {
  const f = formats.join(" ").toLowerCase();
  if (f.includes("vinyl")) return "vinyl";
  if (f.includes("cd")) return "cd";
  return "";
}

function formatSummary(formats) {
  const counts = new Map();
  for (const f of formats) counts.set(f, (counts.get(f) ?? 0) + 1);
  return [...counts].map(([f, n]) => (n > 1 ? `${f} ×${n}` : f)).join(" + ");
}

function mbCandidate(r) {
  const formats = (r.media ?? []).map((m) => m.format).filter(Boolean);
  const labels = [...new Set((r["label-info"] ?? [])
    .map((li) => li.label?.name)
    .filter((n) => n && !/^\[no label\]$/i.test(n)))];
  const catno = (r["label-info"] ?? []).map((li) => li["catalog-number"]).find((c) => c && c !== "[none]") ?? "";
  const rg = r["release-group"]?.id ?? "";
  return {
    source: "musicbrainz",
    sourceName: "MusicBrainz",
    sourceId: r.id,
    releaseGroupId: rg,
    type: kindFromFormats(formats),
    title: r.title ?? "",
    creator: (r["artist-credit"] ?? []).map((a) => (a.name ?? a.artist?.name ?? "") + (a.joinphrase ?? "")).join("").trim(),
    publisher: labels.slice(0, 2).join("、"),
    year: Number(String(r.date ?? "").slice(0, 4)) || null,
    edition: r.disambiguation ?? "",
    country: r.country ?? "",
    catno,
    formatText: formatSummary(formats),
    status: r.status ?? "",
    thumbUrl: `https://coverartarchive.org/release/${r.id}/front-250`,
    thumbFallback: rg ? `https://coverartarchive.org/release-group/${rg}/front-250` : "",
    coverUrl: "",
  };
}

export async function searchMusicBrainz(code, { onRetry } = {}) {
  const query = `barcode:(${barcodeVariants(code).join(" OR ")})`;
  const data = await mbJson(`${MB}release/?query=${encodeURIComponent(query)}&fmt=json&limit=50`, onRetry);
  const target = stripLeadingZeros(code);
  const list = (data.releases ?? [])
    .filter((r) => stripLeadingZeros(r.barcode) === target)
    .map(mbCandidate);
  // 實體 CD／黑膠、正式發行的排前面
  const rank = (c) => (c.type ? 0 : 2) + (c.status === "Official" ? 0 : 1);
  return list.sort((a, b) => rank(a) - rank(b) || String(a.year ?? 9999).localeCompare(String(b.year ?? 9999)));
}

// 找這個版本的封面：先找這個版本，沒有就找同一張專輯其他版本的封面
async function caaFront(url) {
  try {
    const res = await fetch(url, { headers: { Accept: "application/json" } });
    if (!res.ok) return "";
    const data = await res.json();
    const front = (data.images ?? []).find((i) => i.front) ?? null;
    if (!front) return "";
    const t = front.thumbnails ?? {};
    return (t["500"] ?? t.large ?? front.image ?? "").replace(/^http:/, "https:");
  } catch (_) {
    return "";
  }
}

export async function resolveMusicBrainzCover(cand) {
  let url = await caaFront(`https://coverartarchive.org/release/${cand.sourceId}`);
  if (!url && cand.releaseGroupId) url = await caaFront(`https://coverartarchive.org/release-group/${cand.releaseGroupId}`);
  return url;
}

// ---------- Discogs（透過小幫手） ----------
export async function searchDiscogs(store, code) {
  if (store.isDemo) return { candidates: [], error: "示範模式無法查 Discogs" };
  return await store.callFunction({ action: "discogs", barcode: code });
}

// MusicBrainz 有資料但沒有封面時，試著從 Discogs 找同一個條碼的封面
export async function discogsCover(store, code, type) {
  try {
    const r = await searchDiscogs(store, code);
    const list = (r.candidates ?? []).filter((c) => c.coverUrl);
    const same = list.find((c) => c.type === type) ?? list[0];
    return same?.coverUrl ?? "";
  } catch (_) {
    return "";
  }
}

// ---------- 給「查不到」時用的外部搜尋連結 ----------
export function externalSearchLinks(code, kind) {
  const q = encodeURIComponent(code);
  if (kind === "isbn") {
    return [
      { label: "到博客來搜尋", url: `https://search.books.com.tw/search/query/key/${q}/cat/all` },
      { label: "Google 搜尋", url: `https://www.google.com/search?q=${q}` },
    ];
  }
  return [
    { label: "到 Discogs 網站搜尋", url: `https://www.discogs.com/search/?q=${q}&type=all` },
    { label: "Google 搜尋", url: `https://www.google.com/search?q=${q}` },
  ];
}
