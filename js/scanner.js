// 相機掃條碼：手機 Chrome 有內建的條碼辨識；電腦（Windows）沒有，就載入 ZXing 版本
//
// 網頁開的鏡頭常常比手機內建相機糊，主要是因為手機貼太近、超過鏡頭最近的對焦距離。
// 所以這裡會：預設放大 2 倍（手機可以拿遠一點）、可以點畫面重新對焦、
// 記住你選的鏡頭，另外也提供「拍照辨識」改用手機內建相機拍。

import { normalizeBarcode } from "./barcode.js";

const PONYFILL = "https://cdn.jsdelivr.net/npm/barcode-detector@3.2.6/dist/es/ponyfill.min.js";
const FORMATS = ["ean_13", "upc_a"];
const PREF_KEY = "collection.camera";
const DEFAULT_ZOOM = 2;

let detectorPromise = null;

async function createDetector() {
  if ("BarcodeDetector" in window) {
    try {
      const supported = await window.BarcodeDetector.getSupportedFormats();
      const usable = FORMATS.filter((f) => supported.includes(f));
      if (usable.includes("ean_13")) return new window.BarcodeDetector({ formats: usable });
    } catch (_) {
      // 內建的不能用，改用 ZXing
    }
  }
  const mod = await import(PONYFILL);
  return new mod.BarcodeDetector({ formats: FORMATS });
}

export function getDetector() {
  detectorPromise ??= createDetector().catch((e) => {
    detectorPromise = null;
    throw e;
  });
  return detectorPromise;
}

function loadPref() {
  try {
    return JSON.parse(localStorage.getItem(PREF_KEY)) ?? {};
  } catch (_) {
    return {};
  }
}

function savePref(patch) {
  try {
    localStorage.setItem(PREF_KEY, JSON.stringify({ ...loadPref(), ...patch }));
  } catch (_) {
    // 存不了就算了
  }
}

function firstValidCode(found) {
  for (const b of found ?? []) {
    const n = normalizeBarcode(b.rawValue);
    if (n.valid) return n.code;
  }
  return null;
}

// 把照片畫到畫布上（可以只取中間一塊、可以縮小），給條碼辨識用
function drawPart(bitmap, { crop = 1, maxSide = 0 } = {}) {
  const sw = Math.round(bitmap.width * crop);
  const sh = Math.round(bitmap.height * crop);
  const sx = Math.round((bitmap.width - sw) / 2);
  const sy = Math.round((bitmap.height - sh) / 2);
  const scale = maxSide ? Math.min(1, maxSide / Math.max(sw, sh)) : 1;
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(sw * scale));
  canvas.height = Math.max(1, Math.round(sh * scale));
  canvas.getContext("2d").drawImage(bitmap, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
  return canvas;
}

// 從一張照片找條碼（「拍照辨識」用）。找不到回傳 null
export async function decodeImageFile(file) {
  const detector = await getDetector();
  let bitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch (_) {
    throw new Error("這張照片打不開，請換一張（JPG 或 PNG）");
  }
  try {
    const attempts = [
      () => bitmap,
      () => drawPart(bitmap, { maxSide: 1600 }),
      () => drawPart(bitmap, { crop: 0.5, maxSide: 1600 }),
    ];
    for (const make of attempts) {
      try {
        const code = firstValidCode(await detector.detect(make()));
        if (code) return code;
      } catch (_) {
        // 換下一種方式再試
      }
    }
    return null;
  } finally {
    bitmap.close?.();
  }
}

export class Scanner {
  constructor(video, { onCode, onStatus }) {
    this.video = video;
    this.onCode = onCode;
    this.onStatus = onStatus;
    this.stream = null;
    this.running = false;
    this.torchOn = false;
    this.deviceIndex = -1;
    this.adv = {};
    this.zoomLevel = 1;
  }

  async start() {
    this.stop();
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error("這個瀏覽器不能開相機，請改用手動輸入");
    }
    this.onStatus("開啟相機中…");
    const devices = await this.cameras();
    const pref = loadPref();
    let deviceId = "";
    if (this.deviceIndex >= 0 && devices[this.deviceIndex]) deviceId = devices[this.deviceIndex].deviceId;
    else if (pref.deviceId && devices.some((d) => d.deviceId === pref.deviceId)) deviceId = pref.deviceId;

    const video = { width: { ideal: 1920 }, height: { ideal: 1080 } };
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: deviceId ? { ...video, deviceId: { exact: deviceId } } : { ...video, facingMode: { ideal: "environment" } },
      });
    } catch (e) {
      if (e.name === "NotAllowedError") throw new Error("沒有相機權限。請在瀏覽器網址列左邊的設定允許使用相機，或改用手動輸入");
      // 記住的鏡頭不見了，改用預設的後鏡頭再試一次
      if (deviceId && (e.name === "NotFoundError" || e.name === "OverconstrainedError")) {
        savePref({ deviceId: "" });
        this.deviceIndex = -1;
        return this.start();
      }
      if (e.name === "NotFoundError" || e.name === "OverconstrainedError") throw new Error("找不到相機，請改用手動輸入");
      if (e.name === "NotReadableError") throw new Error("相機被其他程式占用中，請關掉其他用到相機的 App 再試");
      throw new Error("相機開不起來（" + e.name + "），請改用手動輸入");
    }
    this.video.srcObject = this.stream;
    this.video.setAttribute("playsinline", "");
    await this.video.play().catch(() => {});

    // 自動對焦＋預設放大，手機就不用貼太近（太近會對不到焦）
    this.adv = {};
    this.zoomLevel = 1;
    const caps = this.caps();
    if (caps.focusMode?.includes("continuous")) await this.applyAdv({ focusMode: "continuous" });
    const zoom = this.zoomInfo;
    if (zoom) await this.setZoom(pref.zoom ?? Math.min(DEFAULT_ZOOM, zoom.max));

    this.onStatus("載入條碼辨識…");
    const detector = await getDetector();
    this.running = true;
    this.onStatus("把條碼放進框框裡");
    this.loop(detector);
  }

  get track() {
    return this.stream?.getVideoTracks()[0] ?? null;
  }

  caps() {
    try {
      return this.track?.getCapabilities?.() ?? {};
    } catch (_) {
      return {};
    }
  }

  // 對焦、放大、手電筒這類設定一起套用，避免互相蓋掉
  async applyAdv(patch) {
    const track = this.track;
    if (!track) return false;
    Object.assign(this.adv, patch);
    try {
      await track.applyConstraints({
        width: { ideal: 1920 },
        height: { ideal: 1080 },
        advanced: [{ ...this.adv }],
      });
      return true;
    } catch (_) {
      for (const k of Object.keys(patch)) delete this.adv[k];
      return false;
    }
  }

  async cameras() {
    try {
      const list = await navigator.mediaDevices.enumerateDevices();
      return list.filter((d) => d.kind === "videoinput");
    } catch (_) {
      return [];
    }
  }

  get canTorch() {
    return Boolean(this.caps().torch);
  }

  async toggleTorch() {
    if (!this.canTorch) return false;
    this.torchOn = !this.torchOn;
    await this.applyAdv({ torch: this.torchOn });
    return this.torchOn;
  }

  // 有放大功能才回傳 {min, max, step}
  get zoomInfo() {
    const z = this.caps().zoom;
    return z && Number(z.max) >= 1.5 ? z : null;
  }

  async setZoom(value) {
    const z = this.zoomInfo;
    if (!z) return 1;
    const step = Number(z.step) || 0.1;
    const v = Math.min(z.max, Math.max(z.min, Math.round(value / step) * step));
    if (await this.applyAdv({ zoom: v })) {
      this.zoomLevel = this.track?.getSettings?.().zoom ?? v;
    }
    return this.zoomLevel;
  }

  // 1× → 2× → 3× → 1×（依手機能放大的範圍）
  async cycleZoom() {
    const z = this.zoomInfo;
    if (!z) return 1;
    let levels = [1, 2, 3].filter((l) => l >= z.min - 0.01 && l <= z.max + 0.01);
    if (!levels.length) levels = [z.min, z.max];
    const next = levels.find((l) => l > this.zoomLevel + 0.05) ?? levels[0];
    await this.setZoom(next);
    savePref({ zoom: next });
    return this.zoomLevel;
  }

  // 點畫面重新對焦。x、y 是 0～1 的位置。手機不支援就回傳 false
  async focusAt(x, y) {
    const modes = this.caps().focusMode ?? [];
    if (!modes.length) return false;
    const mode = modes.includes("single-shot") ? "single-shot" : modes.includes("continuous") ? "continuous" : "";
    if (!mode) return false;
    // 先切到別的模式再切回來，逼鏡頭重新對焦一次
    if (mode === "continuous" && modes.includes("manual")) await this.applyAdv({ focusMode: "manual" });
    const ok = await this.applyAdv({ focusMode: mode });
    // 有些手機可以指定「對焦在點的地方」；不支援也沒關係，上面已經重新對焦了
    if (ok && navigator.mediaDevices.getSupportedConstraints?.().pointsOfInterest) {
      try {
        await this.track.applyConstraints({
          width: { ideal: 1920 },
          height: { ideal: 1080 },
          advanced: [{ ...this.adv, pointsOfInterest: [{ x, y }] }],
        });
      } catch (_) {
        // 不支援就算了
      }
    }
    if (ok && mode === "single-shot" && modes.includes("continuous")) {
      clearTimeout(this.refocusTimer);
      this.refocusTimer = setTimeout(() => {
        if (this.stream) this.applyAdv({ focusMode: "continuous" });
      }, 2500);
    }
    return ok;
  }

  async switchCamera() {
    const devices = await this.cameras();
    if (devices.length < 2) return;
    const currentId = this.track?.getSettings?.().deviceId;
    const current = devices.findIndex((d) => d.deviceId === currentId);
    this.deviceIndex = (current + 1) % devices.length;
    await this.start();
    const id = this.track?.getSettings?.().deviceId;
    if (id) savePref({ deviceId: id });
  }

  loop(detector) {
    let last = "";
    let lastAt = 0;
    const tick = async () => {
      if (!this.running) return;
      if (this.video.readyState >= 2 && this.video.videoWidth > 0) {
        try {
          const code = firstValidCode(await detector.detect(this.video));
          if (code) {
            const now = Date.now();
            // 連續兩次讀到同一個號碼才算數，避免讀錯
            if (code === last && now - lastAt < 1500) {
              this.running = false;
              this.onCode(code);
              return;
            }
            last = code;
            lastAt = now;
          }
        } catch (_) {
          // 偶爾辨識失敗，下一張再試
        }
      }
      if (this.running) this.timer = setTimeout(tick, 120);
    };
    tick();
  }

  stop() {
    this.running = false;
    clearTimeout(this.timer);
    clearTimeout(this.refocusTimer);
    if (this.stream) {
      for (const t of this.stream.getTracks()) t.stop();
    }
    this.stream = null;
    this.torchOn = false;
    this.adv = {};
    if (this.video) this.video.srcObject = null;
  }
}
