// 資料存取：正式版用 Supabase；示範模式把資料存在這台裝置的瀏覽器（IndexedDB）

import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from "./config.js";

const SUPABASE_JS = "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.0/+esm";
const FIELDS = [
  "type", "barcode", "title", "creator", "publisher", "year", "edition",
  "cover_url", "note", "source", "source_id", "reading_status", "location",
];

function pick(obj) {
  const out = {};
  for (const k of FIELDS) if (k in obj) out[k] = obj[k] === "" ? null : obj[k];
  return out;
}

function jwtRole(key) {
  try {
    const payload = JSON.parse(atob(key.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
    return payload.role ?? "";
  } catch (_) {
    return "";
  }
}

// 檢查 config.js 有沒有填、有沒有誤填秘密金鑰
export function checkConfig() {
  const url = String(SUPABASE_URL ?? "").trim().replace(/\/+$/, "");
  const key = String(SUPABASE_PUBLISHABLE_KEY ?? "").trim();
  if (!url || !key) return { ok: false, reason: "missing" };
  if (/^sb_secret_/i.test(key) || jwtRole(key) === "service_role") return { ok: false, reason: "secret" };
  if (!/^https:\/\//i.test(url)) return { ok: false, reason: "url" };
  return { ok: true, url, key };
}

function friendlyError(error) {
  const m = String(error?.message ?? error ?? "");
  if (/JWT expired|invalid JWT|not authenticated/i.test(m)) return new Error("登入已過期，請重新登入");
  if (/row-level security/i.test(m)) return new Error("沒有權限（請確認已登入正確的帳號）");
  if (/Failed to fetch|NetworkError|Load failed/i.test(m)) return new Error("連不上 Supabase。如果很久沒用，專案可能被暫停了，請到 Supabase 後台按 Resume project");
  return new Error(m || "發生錯誤");
}

// ---------------------------------------------------------------
// Supabase 版
// ---------------------------------------------------------------
const SIGNED_CACHE_KEY = "collection.signedCovers";
const SIGNED_TTL = 7 * 24 * 3600; // 封面臨時網址有效 7 天

export class SupabaseStore {
  constructor({ url, key }) {
    this.url = url;
    this.key = key;
    this.isDemo = false;
    this.session = null;
    this.signed = this.loadSignedCache();
  }

  async init() {
    const { createClient } = await import(SUPABASE_JS);
    this.sb = createClient(this.url, this.key, {
      auth: { flowType: "pkce", persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
    });
    const { data, error } = await this.sb.auth.getSession();
    if (error) throw friendlyError(error);
    this.session = data.session;
    this.sb.auth.onAuthStateChange((_event, session) => {
      this.session = session;
      this.onAuth?.(session);
    });
    return this.session;
  }

  get user() {
    return this.session?.user ?? null;
  }

  async signIn() {
    const { error } = await this.sb.auth.signInWithOAuth({
      provider: "google",
      options: {
        redirectTo: location.origin + location.pathname,
        queryParams: { prompt: "select_account" },
      },
    });
    if (error) throw friendlyError(error);
  }

  async signOut() {
    localStorage.removeItem(SIGNED_CACHE_KEY);
    this.signed = {};
    await this.sb.auth.signOut();
  }

  async list() {
    const all = [];
    const page = 1000;
    for (let from = 0; ; from += page) {
      const { data, error } = await this.sb
        .from("items")
        .select("*")
        .order("added_at", { ascending: false })
        .range(from, from + page - 1);
      if (error) throw friendlyError(error);
      all.push(...data);
      if (data.length < page) break;
    }
    return all;
  }

  async findByBarcodes(codes) {
    if (!codes.length) return [];
    const { data, error } = await this.sb.from("items").select("*").in("barcode", codes);
    if (error) throw friendlyError(error);
    return data;
  }

  async create(fields, coverBlob) {
    const id = crypto.randomUUID();
    const row = { id, ...pick(fields) };
    if (coverBlob) row.cover_path = await this.upload(id, coverBlob);
    const { data, error } = await this.sb.from("items").insert(row).select().single();
    if (error) {
      if (row.cover_path) this.removeFile(row.cover_path);
      throw friendlyError(error);
    }
    return data;
  }

  // cover: { blob } 換新封面、{ remove: true } 移除封面、不給就不動
  async update(item, fields, cover = {}) {
    const patch = pick(fields);
    const oldPath = item.cover_path;
    if (cover.blob) patch.cover_path = await this.upload(item.id, cover.blob);
    else if (cover.remove) {
      patch.cover_path = null;
      patch.cover_url = null;
    }
    const { data, error } = await this.sb.from("items").update(patch).eq("id", item.id).select().single();
    if (error) {
      if (patch.cover_path) this.removeFile(patch.cover_path);
      throw friendlyError(error);
    }
    if (oldPath && oldPath !== data.cover_path) this.removeFile(oldPath);
    return data;
  }

  async remove(item) {
    const { error } = await this.sb.from("items").delete().eq("id", item.id);
    if (error) throw friendlyError(error);
    if (item.cover_path) this.removeFile(item.cover_path);
  }

  async upload(id, blob) {
    const path = `${this.user.id}/${id}-${Date.now()}.jpg`;
    const { error } = await this.sb.storage.from("covers").upload(path, blob, {
      contentType: "image/jpeg",
      cacheControl: "31536000",
      upsert: false,
    });
    if (error) throw friendlyError(error);
    return path;
  }

  async removeFile(path) {
    try {
      await this.sb.storage.from("covers").remove([path]);
    } catch (_) {
      // 刪不掉舊封面不影響使用
    }
  }

  loadSignedCache() {
    try {
      const raw = JSON.parse(localStorage.getItem(SIGNED_CACHE_KEY) ?? "{}");
      const now = Date.now();
      const fresh = {};
      for (const [k, v] of Object.entries(raw)) if (v.e - now > 24 * 3600 * 1000) fresh[k] = v;
      return fresh;
    } catch (_) {
      return {};
    }
  }

  saveSignedCache() {
    try {
      localStorage.setItem(SIGNED_CACHE_KEY, JSON.stringify(this.signed));
    } catch (_) {
      // 空間不夠就不快取
    }
  }

  // 私人封面要先換成有期限的網址才能顯示
  async coverUrls(items) {
    const need = items.map((i) => i.cover_path).filter((p) => p && !this.signed[p]);
    for (let i = 0; i < need.length; i += 100) {
      const chunk = need.slice(i, i + 100);
      const { data, error } = await this.sb.storage.from("covers").createSignedUrls(chunk, SIGNED_TTL);
      if (error) break;
      const exp = Date.now() + SIGNED_TTL * 1000;
      for (const r of data) if (r.signedUrl && !r.error) this.signed[r.path] = { u: r.signedUrl, e: exp };
    }
    if (need.length) this.saveSignedCache();
    const map = new Map();
    for (const it of items) if (it.cover_path && this.signed[it.cover_path]) map.set(it.cover_path, this.signed[it.cover_path].u);
    return map;
  }

  // 呼叫查詢小幫手（Edge Function: lookup）
  async callFunction(body, { binary = false } = {}) {
    const { data } = await this.sb.auth.getSession();
    const token = data.session?.access_token;
    if (!token) throw new Error("登入已過期，請重新登入");
    let res;
    try {
      res = await fetch(`${this.url}/functions/v1/lookup`, {
        method: "POST",
        headers: { "Content-Type": "application/json", apikey: this.key, Authorization: `Bearer ${token}` },
        body: JSON.stringify(body),
      });
    } catch (_) {
      throw new Error("連不上查詢小幫手（Edge Function）");
    }
    if (res.status === 404) throw new Error("查詢小幫手還沒部署（Edge Function「lookup」）");
    if (binary) {
      if (!res.ok) throw new Error(`封面下載失敗（HTTP ${res.status}）`);
      return await res.blob();
    }
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json.error || json.msg || `查詢小幫手錯誤（HTTP ${res.status}）`);
    return json;
  }

  async fetchImage(url) {
    return await this.callFunction({ action: "image", url }, { binary: true });
  }
}

// ---------------------------------------------------------------
// 示範模式：不需要任何帳號，資料只存在這個瀏覽器
// ---------------------------------------------------------------
function idb(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export class DemoStore {
  constructor() {
    this.isDemo = true;
    this.urls = new Map();
  }

  async init() {
    const open = indexedDB.open("collection-demo", 1);
    open.onupgradeneeded = () => {
      open.result.createObjectStore("items", { keyPath: "id" });
      open.result.createObjectStore("covers");
    };
    this.db = await idb(open);
    return { user: this.user };
  }

  get user() {
    return { id: "demo", email: "示範模式（資料只存在這台裝置）" };
  }

  tx(name, mode = "readonly") {
    return this.db.transaction(name, mode).objectStore(name);
  }

  async signIn() {}
  async signOut() {}

  async list() {
    const all = await idb(this.tx("items").getAll());
    return all.sort((a, b) => b.added_at.localeCompare(a.added_at));
  }

  async findByBarcodes(codes) {
    const all = await this.list();
    return all.filter((i) => codes.includes(i.barcode));
  }

  async create(fields, coverBlob) {
    const now = new Date().toISOString();
    const item = { id: crypto.randomUUID(), ...pick(fields), cover_path: null, added_at: now, updated_at: now };
    if (coverBlob) item.cover_path = await this.saveCover(item.id, coverBlob);
    await idb(this.tx("items", "readwrite").put(item));
    return item;
  }

  async update(item, fields, cover = {}) {
    const next = { ...item, ...pick(fields), updated_at: new Date().toISOString() };
    if (cover.blob) next.cover_path = await this.saveCover(item.id, cover.blob);
    else if (cover.remove) {
      next.cover_path = null;
      next.cover_url = null;
    }
    await idb(this.tx("items", "readwrite").put(next));
    if (item.cover_path && item.cover_path !== next.cover_path) await idb(this.tx("covers", "readwrite").delete(item.cover_path));
    return next;
  }

  async remove(item) {
    await idb(this.tx("items", "readwrite").delete(item.id));
    if (item.cover_path) await idb(this.tx("covers", "readwrite").delete(item.cover_path));
  }

  async saveCover(id, blob) {
    const path = `demo/${id}-${Date.now()}.jpg`;
    await idb(this.tx("covers", "readwrite").put(blob, path));
    return path;
  }

  async coverUrls(items) {
    const map = new Map();
    for (const it of items) {
      if (!it.cover_path) continue;
      if (!this.urls.has(it.cover_path)) {
        const blob = await idb(this.tx("covers").get(it.cover_path));
        if (blob) this.urls.set(it.cover_path, URL.createObjectURL(blob));
      }
      if (this.urls.has(it.cover_path)) map.set(it.cover_path, this.urls.get(it.cover_path));
    }
    return map;
  }

  async callFunction() {
    throw new Error("示範模式沒有查詢小幫手");
  }

  async fetchImage() {
    throw new Error("示範模式不能代抓封面");
  }
}
