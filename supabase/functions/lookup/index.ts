// @ts-nocheck
// =============================================================
// 我的收藏：查詢小幫手（Supabase Edge Function，名稱：lookup）
//
// 網頁不能直接去抓國家圖書館、Discogs 等網站（瀏覽器的跨網域限制，
// 而且 Discogs token 不能放在公開的網頁裡），所以由這支程式代查。
//
// 需要在 Supabase 後台 → Edge Functions → Secrets 加入：
//   GOOGLE_BOOKS_API_KEY  Google Books 金鑰（沒有的話 Google Books 常常會查不到）
//   DISCOGS_TOKEN         Discogs personal access token（CD／黑膠查不到時用）
//
// 只有登入你網站的人（也就是你）才能使用這支程式。
// =============================================================

const APP_UA = "PersonalCollectionApp/1.0 (personal, non-commercial)";
const TIMEOUT_MS = 12000;
const NCL = "https://isbn.ncl.edu.tw/NEW_ISBNNet/";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

// ---------- 進入點 ----------
async function handle(req) {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "只接受 POST" }, 405);
  try {
    const user = await getUser(req);
    if (!user) return json({ error: "請先登入" }, 401);

    const body = await req.json().catch(() => ({}));
    switch (body.action) {
      case "book":
        return json(await lookupBook(String(body.isbn ?? "")));
      case "discogs":
        return json(await lookupDiscogs(String(body.barcode ?? "")));
      case "image":
        return await proxyImage(String(body.url ?? ""));
      case "selftest":
        return json(await selfTest());
      default:
        return json({ error: "不認得的 action" }, 400);
    }
  } catch (e) {
    return json({ error: errText(e) }, 500);
  }
}

if (typeof Deno !== "undefined") Deno.serve(handle);

// ---------- 小工具 ----------
function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...CORS, "Content-Type": "application/json; charset=utf-8" },
  });
}

function errText(e) {
  if (e?.name === "TimeoutError") return "連線逾時";
  return String(e?.message ?? e);
}

function fetchT(url, opts = {}) {
  return fetch(url, { ...opts, signal: AbortSignal.timeout(TIMEOUT_MS) });
}

// 確認呼叫的人有登入（把網頁送來的登入憑證交給 Supabase Auth 檢查）
async function getUser(req) {
  const auth = req.headers.get("Authorization") ?? "";
  if (!auth.startsWith("Bearer ")) return null;
  const apikey = req.headers.get("apikey") ?? Deno.env.get("SUPABASE_ANON_KEY") ?? "";
  const res = await fetchT(`${Deno.env.get("SUPABASE_URL")}/auth/v1/user`, {
    headers: { Authorization: auth, apikey },
  });
  if (!res.ok) return null;
  const user = await res.json();
  return user?.id ? user : null;
}

function decodeEntities(s) {
  return s
    .replace(/&nbsp;|&ensp;|&emsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#0*39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)));
}

function cleanText(html) {
  return decodeEntities(String(html ?? "").replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();
}

function b64utf8(s) {
  const bytes = new TextEncoder().encode(s);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

function firstYear(s) {
  const m = String(s ?? "").match(/(1[5-9]\d\d|20\d\d)/);
  return m ? Number(m[1]) : null;
}

// 民國或西元年月（例：89/06、113/05、2001/03）→ 西元年
function rocYear(s) {
  const m = String(s ?? "").match(/(\d{2,4})/);
  if (!m) return null;
  const n = Number(m[1]);
  const y = n < 1000 ? n + 1911 : n;
  return y >= 1000 && y <= 2999 ? y : null;
}

function isbn10to13(s) {
  const d = String(s ?? "").replace(/[^0-9Xx]/g, "");
  if (d.length === 13) return d;
  if (d.length !== 10) return "";
  const core = "978" + d.slice(0, 9);
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += Number(core[i]) * (i % 2 ? 3 : 1);
  return core + ((10 - (sum % 10)) % 10);
}

// ---------- 書：依 ISBN 查詢 ----------
const BOOK_SOURCES = {
  ncl: { name: "國家圖書館", run: lookupNcl },
  google: { name: "Google Books", run: lookupGoogle },
  openlibrary: { name: "Open Library", run: lookupOpenLibrary },
};

async function lookupBook(raw) {
  const isbn = isbn10to13(raw);
  if (!/^97[89]\d{10}$/.test(isbn)) return { error: "ISBN 格式不正確", candidates: [], tried: [] };

  const taiwan = /^978(957|986|626)/.test(isbn);
  const order = taiwan ? ["ncl", "google", "openlibrary"] : ["google", "openlibrary", "ncl"];

  const tried = [];
  let candidates = [];
  for (const key of order) {
    // 已經有書名、作者、出版社、年份和封面，就不用再查下去
    if (candidates.length && candidates.every(isComplete)) break;
    const src = BOOK_SOURCES[key];
    try {
      const found = await src.run(isbn);
      tried.push({ source: key, name: src.name, status: found.length ? "found" : "notfound" });
      if (!found.length) continue;
      if (!candidates.length) {
        candidates = found;
      } else {
        // 後面的來源只用來補空白的欄位（例如封面）
        for (const c of candidates) fillMissing(c, found[0]);
      }
    } catch (e) {
      tried.push({ source: key, name: src.name, status: "error", message: errText(e) });
    }
  }
  return { isbn, candidates, tried };
}

function isComplete(c) {
  return c.title && c.creator && c.publisher && c.year && c.coverUrl;
}

function fillMissing(target, from) {
  for (const k of ["creator", "publisher", "year", "coverUrl"]) {
    if (!target[k] && from[k]) target[k] = from[k];
  }
}

// --- 國家圖書館書號中心 ---
function cookieHeader(jar) {
  return [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
}

function saveCookies(jar, res) {
  const list = typeof res.headers.getSetCookie === "function" ? res.headers.getSetCookie() : [];
  for (const line of list) {
    const pair = line.split(";")[0];
    const i = pair.indexOf("=");
    if (i > 0) jar.set(pair.slice(0, i).trim(), pair.slice(i + 1).trim());
  }
}

export function nclSearchBody(isbn, csrftoken) {
  const fields = [
    ["FO_SearchField0", "ISBN"],
    ["FO_SearchValue0", isbn],
    ["FB_clicked", "FB_開始查詢"],
    ["FB_pageSID", "Simple"],
    ["FO_Match", "2"],
    ["FO_每頁筆數", "10"],
    ["FO_目前頁數", "1"],
    ["FO_資料排序", "PubMonth_Pre DESC"],
    ["FB_ListOri", ""],
    ["csrftoken", csrftoken],
  ];
  const query = fields.map(([k, v]) => encodeURIComponent(k) + "=" + encodeURIComponent(v)).join("&");
  // 書號中心的網頁會把表單內容轉成 base64 放在 _b64 欄位送出，這裡照做
  return "_b64=" + encodeURIComponent(b64utf8(query));
}

function cell(rowHtml, name) {
  const re = new RegExp(`data-th="${name}"[^>]*>([\\s\\S]*?)</td>`);
  const m = rowHtml.match(re);
  return m ? cleanText(m[1]) : "";
}

// 解析搜尋結果列表
export function parseNclList(html) {
  const rows = html.match(/<tr>\s*<td[^>]*data-th="排序"[\s\S]*?<\/tr>/g) ?? [];
  return rows
    .map((row) => {
      const detail = row.match(/href='(main_DisplayRecord\.php\?[^']*)'/)?.[1] ?? "";
      return {
        title: cell(row, "書名"),
        creator: cell(row, "作者"),
        publisher: cell(row, "出版者"),
        year: rocYear(cell(row, "日期")),
        detailPath: decodeEntities(detail),
      };
    })
    .filter((r) => r.title);
}

// 解析單筆詳細資料：版次、裝訂方式
export function parseNclDetail(html, isbn) {
  const edition = cleanText(html.match(/aria-label="出版版次">出版版次<\/td>\s*<td>([\s\S]*?)<\/td>/)?.[1] ?? "");
  let binding = "";
  const isbnCells = html.match(/data-th="ISBN\(裝訂方式\)"[^>]*>([\s\S]*?)<\/td>/g) ?? [];
  for (const c of isbnCells) {
    const text = cleanText(c.replace(/^[^>]*>/, ""));
    if (text.replace(/[^0-9X]/g, "").startsWith(isbn)) {
      binding = text.match(/\(([^)]+)\)/)?.[1]?.trim() ?? "";
      break;
    }
  }
  return { edition, binding };
}

// 版次和裝訂方式只在不是「初版」「平裝」時才寫進版本說明，避免每本都一樣
export function nclEditionText({ edition, binding }) {
  const parts = [];
  if (edition && !/^初版/.test(edition)) parts.push(edition);
  if (binding && binding !== "平裝") parts.push(binding);
  return parts.join("．");
}

async function lookupNcl(isbn) {
  const jar = new Map();
  const headers = { "User-Agent": APP_UA, "Accept-Language": "zh-TW,zh;q=0.9" };

  const home = await fetchT(NCL, { headers });
  saveCookies(jar, home);
  const homeHtml = await home.text();
  const token = homeHtml.match(/name="csrftoken"\s+value="([^"]+)"/)?.[1];
  if (!token) throw new Error("書號中心網頁格式改變（找不到 csrftoken）");

  const res = await fetchT(NCL + "H30_SearchBooks.php?Pact=DisplayAll4Simple", {
    method: "POST",
    headers: {
      ...headers,
      "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
      Cookie: cookieHeader(jar),
      Referer: NCL,
      Origin: "https://isbn.ncl.edu.tw",
    },
    body: nclSearchBody(isbn, token),
  });
  saveCookies(jar, res);
  if (!res.ok) throw new Error(`書號中心回應 HTTP ${res.status}`);
  const rows = parseNclList(await res.text()).slice(0, 5);
  if (!rows.length) return [];

  const cover = await nclCover(isbn);

  const results = [];
  for (const row of rows) {
    let extra = { edition: "", binding: "" };
    if (row.detailPath) {
      try {
        const d = await fetchT(NCL + row.detailPath, {
          headers: { ...headers, Cookie: cookieHeader(jar), Referer: NCL + "H30_SearchBooks.php" },
        });
        if (d.ok) extra = parseNclDetail(await d.text(), isbn);
      } catch (_) {
        // 詳細資料拿不到也沒關係
      }
    }
    results.push({
      source: "ncl",
      sourceName: "國家圖書館",
      type: "book",
      title: row.title,
      creator: row.creator,
      publisher: row.publisher,
      year: row.year,
      edition: nclEditionText(extra),
      coverUrl: cover,
    });
  }
  return results;
}

// 書號中心的封面：有封面回傳圖片，沒有的話會轉址（302）到預設圖
async function nclCover(isbn) {
  const url = `${NCL}main_DisplayResults.php?Pact=ShowFronPage&Pisbn=${isbn}`;
  try {
    const res = await fetchT(url, { redirect: "manual", headers: { "User-Agent": APP_UA } });
    const type = res.headers.get("content-type") ?? "";
    await res.body?.cancel();
    return res.status === 200 && type.startsWith("image/") ? url : "";
  } catch (_) {
    return "";
  }
}

// --- Google Books ---
async function lookupGoogle(isbn) {
  const key = Deno.env.get("GOOGLE_BOOKS_API_KEY") ?? "";
  const keyParam = key ? `&key=${encodeURIComponent(key)}` : "";
  const res = await fetchT(
    `https://www.googleapis.com/books/v1/volumes?q=isbn:${isbn}&country=TW&maxResults=5${keyParam}`,
    { headers: { "User-Agent": APP_UA } },
  );
  if (res.status === 429) {
    throw new Error(key ? "Google Books 今天的額度用完了" : "Google Books 需要金鑰（請設定 GOOGLE_BOOKS_API_KEY）");
  }
  if (!res.ok) throw new Error(`Google Books 回應 HTTP ${res.status}`);
  const data = await res.json();
  const items = (data.items ?? []).filter((it) =>
    (it.volumeInfo?.industryIdentifiers ?? []).some((id) => isbn10to13(id.identifier) === isbn)
  );
  if (!items.length) return [];

  const first = items[0];
  let images = first.volumeInfo?.imageLinks ?? {};
  // 列表只有小縮圖，另外查一次單筆資料拿比較大的封面
  try {
    const d = await fetchT(`https://www.googleapis.com/books/v1/volumes/${first.id}?country=TW${keyParam}`, {
      headers: { "User-Agent": APP_UA },
    });
    if (d.ok) images = (await d.json()).volumeInfo?.imageLinks ?? images;
  } catch (_) {
    // 用小縮圖就好
  }
  const vi = first.volumeInfo ?? {};
  return [{
    source: "google",
    sourceName: "Google Books",
    type: "book",
    title: vi.subtitle ? `${vi.title}：${vi.subtitle}` : (vi.title ?? ""),
    creator: (vi.authors ?? []).join("、"),
    publisher: vi.publisher ?? "",
    year: firstYear(vi.publishedDate),
    edition: "",
    coverUrl: googleImage(images),
    sourceId: first.id,
  }];
}

function googleImage(links) {
  const url = links.medium ?? links.small ?? links.large ?? links.thumbnail ?? links.smallThumbnail ?? "";
  return url.replace(/^http:/, "https:").replace(/&edge=curl/g, "");
}

// --- Open Library ---
async function lookupOpenLibrary(isbn) {
  const res = await fetchT(
    `https://openlibrary.org/api/books?bibkeys=ISBN:${isbn}&format=json&jscmd=data`,
    { headers: { "User-Agent": APP_UA } },
  );
  if (!res.ok) throw new Error(`Open Library 回應 HTTP ${res.status}`);
  const d = (await res.json())[`ISBN:${isbn}`];
  if (!d) return [];
  return [{
    source: "openlibrary",
    sourceName: "Open Library",
    type: "book",
    title: d.subtitle ? `${d.title}：${d.subtitle}` : (d.title ?? ""),
    creator: (d.authors ?? []).map((a) => a.name).join("、"),
    publisher: (d.publishers ?? []).map((p) => p.name).join("、"),
    year: firstYear(d.publish_date),
    edition: "",
    coverUrl: d.cover?.large ?? d.cover?.medium ?? "",
    sourceId: d.key ?? "",
  }];
}

// ---------- CD／黑膠：Discogs ----------
function barcodeVariants(code) {
  const d = String(code ?? "").replace(/\D/g, "");
  const set = new Set([d]);
  if (d.length === 13 && d.startsWith("0")) set.add(d.slice(1));
  if (d.length === 12) set.add("0" + d);
  return [...set].filter(Boolean);
}

function discogsKind(formats) {
  const f = (formats ?? []).join(" ").toLowerCase();
  if (f.includes("vinyl") || /\blp\b/.test(f)) return "vinyl";
  if (f.includes("cd")) return "cd";
  return "";
}

const DISCOGS_GENERIC = new Set(["CD", "Vinyl", "LP", "Album", "Compilation", "Single", "EP", "Reissue", "Stereo", "12\"", "7\"", "10\"", "33 ⅓ RPM", "45 RPM", "CDr", "Mini-Album", "Maxi-Single"]);

async function lookupDiscogs(raw) {
  const token = Deno.env.get("DISCOGS_TOKEN") ?? "";
  if (!token) return { candidates: [], error: "還沒設定 DISCOGS_TOKEN" };
  const headers = { "User-Agent": APP_UA, Authorization: `Discogs token=${token}` };

  for (const code of barcodeVariants(raw)) {
    const res = await fetchT(
      `https://api.discogs.com/database/search?barcode=${encodeURIComponent(code)}&type=release&per_page=25`,
      { headers },
    );
    if (res.status === 401) return { candidates: [], error: "DISCOGS_TOKEN 無效" };
    if (res.status === 429) return { candidates: [], error: "Discogs 查詢太頻繁，請等一分鐘" };
    if (!res.ok) return { candidates: [], error: `Discogs 回應 HTTP ${res.status}` };
    const data = await res.json();
    const results = data.results ?? [];
    if (!results.length) continue;

    return {
      candidates: results.map((r) => {
        const [artist, ...rest] = String(r.title ?? "").split(" - ");
        const title = rest.length ? rest.join(" - ") : artist;
        const formats = r.format ?? [];
        const special = formats.filter((f) => !DISCOGS_GENERIC.has(f));
        const cover = r.cover_image && !/spacer\.gif/.test(r.cover_image) ? r.cover_image : "";
        return {
          source: "discogs",
          sourceName: "Discogs",
          type: discogsKind(formats),
          title,
          creator: rest.length ? artist.replace(/\s*\(\d+\)$/, "") : "",
          publisher: [...new Set(r.label ?? [])].slice(0, 2).join("、"),
          year: Number(r.year) || null,
          edition: special.join("、"),
          coverUrl: cover,
          thumbUrl: r.thumb || cover,
          country: r.country ?? "",
          catno: r.catno ?? "",
          formatText: formats.join(", "),
          sourceId: String(r.id ?? ""),
        };
      }),
    };
  }
  return { candidates: [] };
}

// ---------- 封面圖片代抓（讓網頁可以把封面存進自己的 Storage） ----------
const IMAGE_HOSTS = [
  /(^|\.)isbn\.ncl\.edu\.tw$/,
  /(^|\.)books\.google\.com$/,
  /(^|\.)books\.googleusercontent\.com$/,
  /(^|\.)googleusercontent\.com$/,
  /(^|\.)openlibrary\.org$/,
  /(^|\.)archive\.org$/,
  /(^|\.)coverartarchive\.org$/,
  /(^|\.)discogs\.com$/,
];

async function proxyImage(raw) {
  let url;
  try {
    url = new URL(raw.replace(/^http:/, "https:"));
  } catch (_) {
    return json({ error: "網址格式不正確" }, 400);
  }
  for (let hop = 0; hop < 6; hop++) {
    if (url.protocol !== "https:" && url.protocol !== "http:") return json({ error: "不支援的網址" }, 400);
    if (!IMAGE_HOSTS.some((re) => re.test(url.hostname))) return json({ error: "不允許的圖片來源" }, 400);
    const res = await fetchT(url.href, { redirect: "manual", headers: { "User-Agent": APP_UA } });
    if ([301, 302, 303, 307, 308].includes(res.status)) {
      const loc = res.headers.get("location");
      await res.body?.cancel();
      if (!loc) break;
      url = new URL(loc, url);
      continue;
    }
    if (!res.ok) return json({ error: `圖片來源回應 HTTP ${res.status}` }, 502);
    let type = (res.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
    if (type === "image/pjpeg") type = "image/jpeg";
    if (!type.startsWith("image/")) {
      await res.body?.cancel();
      return json({ error: "這個網址不是圖片" }, 502);
    }
    const buf = await res.arrayBuffer();
    if (buf.byteLength > 15 * 1024 * 1024) return json({ error: "圖片太大" }, 413);
    return new Response(buf, { headers: { ...CORS, "Content-Type": type, "Cache-Control": "no-store" } });
  }
  return json({ error: "轉址次數太多" }, 502);
}

// ---------- 自我檢查（網頁「測試查詢服務」按鈕會用到） ----------
async function selfTest() {
  const hasDiscogsToken = Boolean(Deno.env.get("DISCOGS_TOKEN"));
  return {
    hasGoogleKey: Boolean(Deno.env.get("GOOGLE_BOOKS_API_KEY")),
    hasDiscogsToken,
    checks: [
      { name: "國家圖書館", ...(await probe(() => lookupNcl("9789573317241"))) },
      { name: "Google Books", ...(await probe(() => lookupGoogle("9780747532743"))) },
      { name: "Open Library", ...(await probe(() => lookupOpenLibrary("9780747532743"))) },
      {
        name: "Discogs",
        ...(hasDiscogsToken
          ? await probe(async () => {
            const r = await lookupDiscogs("843930013562");
            if (r.error) throw new Error(r.error);
            return r.candidates;
          })
          : { status: "skipped", message: "還沒設定 DISCOGS_TOKEN" }),
      },
    ],
  };
}

async function probe(fn) {
  const t = Date.now();
  try {
    const r = await fn();
    return { status: r.length ? "ok" : "notfound", ms: Date.now() - t };
  } catch (e) {
    return { status: "error", message: errText(e), ms: Date.now() - t };
  }
}
