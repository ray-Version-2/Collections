// 相機掃條碼：手機 Chrome 有內建的條碼辨識；電腦（Windows）沒有，就載入 ZXing 版本

import { normalizeBarcode } from "./barcode.js";

const PONYFILL = "https://cdn.jsdelivr.net/npm/barcode-detector@3.2.6/dist/es/ponyfill.min.js";
const FORMATS = ["ean_13", "upc_a"];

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

export class Scanner {
  constructor(video, { onCode, onStatus }) {
    this.video = video;
    this.onCode = onCode;
    this.onStatus = onStatus;
    this.stream = null;
    this.running = false;
    this.torchOn = false;
    this.deviceIndex = -1;
  }

  async start() {
    this.stop();
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error("這個瀏覽器不能開相機，請改用手動輸入");
    }
    this.onStatus("開啟相機中…");
    const devices = await this.cameras();
    const constraints = { audio: false, video: { width: { ideal: 1920 }, height: { ideal: 1080 } } };
    if (this.deviceIndex >= 0 && devices[this.deviceIndex]) {
      constraints.video.deviceId = { exact: devices[this.deviceIndex].deviceId };
    } else {
      constraints.video.facingMode = { ideal: "environment" };
    }
    try {
      this.stream = await navigator.mediaDevices.getUserMedia(constraints);
    } catch (e) {
      if (e.name === "NotAllowedError") throw new Error("沒有相機權限。請在瀏覽器網址列左邊的設定允許使用相機，或改用手動輸入");
      if (e.name === "NotFoundError" || e.name === "OverconstrainedError") throw new Error("找不到相機，請改用手動輸入");
      throw new Error("相機開不起來（" + e.name + "），請改用手動輸入");
    }
    this.video.srcObject = this.stream;
    this.video.setAttribute("playsinline", "");
    await this.video.play().catch(() => {});

    const track = this.track;
    try {
      await track.applyConstraints({ advanced: [{ focusMode: "continuous" }] });
    } catch (_) {
      // 不支援自動對焦設定就算了
    }

    this.onStatus("載入條碼辨識…");
    const detector = await getDetector();
    this.running = true;
    this.onStatus("把條碼放進框框裡");
    this.loop(detector);
  }

  get track() {
    return this.stream?.getVideoTracks()[0] ?? null;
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
    try {
      return Boolean(this.track?.getCapabilities?.().torch);
    } catch (_) {
      return false;
    }
  }

  async toggleTorch() {
    if (!this.canTorch) return false;
    this.torchOn = !this.torchOn;
    await this.track.applyConstraints({ advanced: [{ torch: this.torchOn }] });
    return this.torchOn;
  }

  async switchCamera() {
    const devices = await this.cameras();
    if (devices.length < 2) return;
    const currentId = this.track?.getSettings?.().deviceId;
    const current = devices.findIndex((d) => d.deviceId === currentId);
    this.deviceIndex = (current + 1) % devices.length;
    await this.start();
  }

  loop(detector) {
    let last = "";
    let lastAt = 0;
    const tick = async () => {
      if (!this.running) return;
      if (this.video.readyState >= 2 && this.video.videoWidth > 0) {
        try {
          const found = await detector.detect(this.video);
          for (const b of found) {
            const n = normalizeBarcode(b.rawValue);
            if (!n.valid) continue;
            const now = Date.now();
            // 連續兩次讀到同一個號碼才算數，避免讀錯
            if (n.code === last && now - lastAt < 1500) {
              this.running = false;
              this.onCode(n.code);
              return;
            }
            last = n.code;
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
    if (this.stream) {
      for (const t of this.stream.getTracks()) t.stop();
    }
    this.stream = null;
    this.torchOn = false;
    if (this.video) this.video.srcObject = null;
  }
}
