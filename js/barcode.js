// 條碼工具：檢查碼、ISBN-10 轉 13、UPC-A／EAN-13 統一格式

export function digitsOnly(s) {
  return String(s ?? "").replace(/[^0-9Xx]/g, "").toUpperCase();
}

// EAN-8 / UPC-A / EAN-13 / GTIN-14 的檢查碼
export function gtinValid(code) {
  if (!/^\d+$/.test(code) || ![8, 12, 13, 14].includes(code.length)) return false;
  const digits = code.split("").map(Number);
  const check = digits.pop();
  let sum = 0;
  let weight = 3;
  for (let i = digits.length - 1; i >= 0; i--) {
    sum += digits[i] * weight;
    weight = weight === 3 ? 1 : 3;
  }
  return (10 - (sum % 10)) % 10 === check;
}

export function isbn10Valid(d) {
  if (!/^\d{9}[\dX]$/.test(d)) return false;
  let sum = 0;
  for (let i = 0; i < 10; i++) sum += (d[i] === "X" ? 10 : Number(d[i])) * (10 - i);
  return sum % 11 === 0;
}

export function isbn10to13(d) {
  const core = "978" + d.slice(0, 9);
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += Number(core[i]) * (i % 2 ? 3 : 1);
  return core + ((10 - (sum % 10)) % 10);
}

/**
 * 把掃到或打進來的條碼整理成統一格式。
 * - ISBN-10 → ISBN-13
 * - 0 開頭的 EAN-13 → 12 碼 UPC-A（同一張 CD 不管掃成哪種都算同一個）
 * 回傳 { code, kind: "isbn" | "music", valid }
 */
export function normalizeBarcode(raw) {
  let d = digitsOnly(raw);
  if (d.length === 10 && isbn10Valid(d)) d = isbn10to13(d);
  if (d.includes("X")) return { code: d, kind: "music", valid: false };
  if (d.length === 13 && d.startsWith("0")) d = d.slice(1);
  if (d.length === 14 && d.startsWith("00")) d = d.slice(2);
  const valid = gtinValid(d);
  const kind = /^97[89]\d{10}$/.test(d) ? "isbn" : "music";
  return { code: d, kind, valid };
}

// 比對重複時用：同一個條碼可能的各種寫法
export function barcodeVariants(code) {
  const d = digitsOnly(code);
  const set = new Set([d]);
  if (d.length === 12) {
    set.add("0" + d);
    set.add("00" + d);
  }
  if (d.length === 13 && d.startsWith("0")) set.add(d.slice(1));
  return [...set].filter(Boolean);
}

export function stripLeadingZeros(code) {
  return digitsOnly(code).replace(/^0+/, "");
}

export function isTaiwanIsbn(code) {
  return /^978(957|986|626)/.test(code);
}

// 存檔前整理使用者手動輸入的條碼：看起來是條碼就統一格式，不是就原樣保留數字
export function cleanBarcodeInput(raw) {
  const text = String(raw ?? "").trim();
  if (!text) return "";
  const n = normalizeBarcode(text);
  if (n.valid) return n.code;
  return text.replace(/[\s-]/g, "");
}
