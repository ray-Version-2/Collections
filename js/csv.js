// 匯出 CSV 備份（Excel、Google 試算表都能打開）

import { TYPE_LABEL } from "./util.js";

const READING = { unread: "未讀", reading: "閱讀中", finished: "讀完" };

const COLUMNS = [
  ["類型", (i) => TYPE_LABEL[i.type] ?? i.type],
  ["條碼", (i) => i.barcode],
  ["書名或專輯名", (i) => i.title],
  ["作者或歌手", (i) => i.creator],
  ["出版社或唱片公司", (i) => i.publisher],
  ["出版年", (i) => i.year],
  ["版本說明", (i) => i.edition],
  ["封面來源網址", (i) => i.cover_url],
  ["封面檔案（Supabase Storage）", (i) => i.cover_path],
  ["加入日期", (i) => (i.added_at ? new Date(i.added_at).toLocaleString("sv-SE").slice(0, 16) : "")],
  ["備註", (i) => i.note],
  ["閱讀狀態", (i) => READING[i.reading_status] ?? ""],
  ["放置地點", (i) => i.location],
  ["資料來源", (i) => i.source],
  ["編號", (i) => i.id],
];

function cellText(value) {
  let s = value === null || value === undefined ? "" : String(value);
  // 避免 Excel 把開頭是 = + - @ 的內容當成公式
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(items) {
  const lines = [COLUMNS.map(([h]) => cellText(h)).join(",")];
  for (const item of items) lines.push(COLUMNS.map(([, get]) => cellText(get(item))).join(","));
  return "﻿" + lines.join("\r\n") + "\r\n";
}

export function downloadCsv(items) {
  const blob = new Blob([toCsv(items)], { type: "text/csv;charset=utf-8" });
  const today = new Date().toLocaleDateString("sv-SE"); // YYYY-MM-DD
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `我的收藏備份-${today}.csv`;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}
