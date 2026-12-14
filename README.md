# 我的收藏

個人的書、CD、黑膠收藏管理網頁。手機掃條碼自動查資料，手機和電腦看到同一份收藏。

**第一次設定請看 [SETUP.md](SETUP.md)**（一步一步、白話說明）。

## 功能（第一版）

- Google 帳號登入，資料只有自己能讀寫
- 手機相機即時掃條碼（ISBN-13、EAN-13、UPC-A）；電腦可用視訊鏡頭或手動輸入
- 自動查資料
  - 台灣出版的書（978-957／978-986／978-626）：國家圖書館 → Google Books → Open Library
  - 其他書：Google Books → Open Library → 國家圖書館
  - CD／黑膠：MusicBrainz（封面用 Cover Art Archive）→ Discogs；同一個條碼有多個版本時列出來讓你選
  - 都查不到：手動輸入，並附「到博客來搜尋」等連結
- 封面自動抓；抓不到可以用手機拍照上傳（自動壓縮）
- 掃到已經有的條碼，會明顯提示「已經有了！」並顯示那一筆
- 封面牆／列表切換、依類型篩選、搜尋、排序
- 每一筆都能編輯、刪除
- 匯出 CSV 備份
- 繁體中文、手機優先、自動跟隨深色／淺色模式（也可以手動切換）
- 沒設定 Supabase 前，可以先用「示範模式」試用（資料只存在那台裝置）

## 為什麼沒有博客來自動查詢

博客來的搜尋頁有 Cloudflare 機器人驗證，程式抓不到，我們也不繞過它。查不到資料時，手動輸入畫面會有「到博客來搜尋」連結，讓你自己打開來看。

## 架構

- **網頁**：純靜態網頁（HTML／CSS／JavaScript），放在 GitHub Pages。
- **資料**：Supabase
  - 資料表 `items`，開啟 Row Level Security，只有登入的本人能讀寫。
  - Storage `covers`（私人），封面放在「使用者編號/」資料夾下，同樣只有本人能讀寫。
- **查詢小幫手**：Supabase Edge Function `lookup`，代替網頁查國家圖書館、Google Books、Open Library、Discogs，並代抓封面圖片。只接受已登入的使用者呼叫。
- MusicBrainz 和 Cover Art Archive 允許網頁直接呼叫，所以由瀏覽器直接查（MusicBrainz 每秒最多一次，程式會自動排隊和重試）。

## 檔案

| 檔案 | 用途 |
|---|---|
| `index.html` | 網頁本體 |
| `css/style.css` | 外觀 |
| `js/config.js` | Supabase 連線設定（**唯一需要你修改的檔案**） |
| `js/app.js` | 主程式：畫面、掃描流程、編輯 |
| `js/store.js` | 資料存取（Supabase／示範模式） |
| `js/lookup.js` | 自動查資料 |
| `js/scanner.js` | 相機掃條碼 |
| `js/barcode.js` | 條碼檢查與格式統一 |
| `js/image.js` | 照片壓縮 |
| `js/csv.js` | CSV 匯出 |
| `supabase/schema.sql` | 資料表、權限、封面空間（貼到 Supabase SQL Editor 執行） |
| `supabase/functions/lookup/index.ts` | 查詢小幫手（貼到 Supabase Edge Functions） |

## 隱私與安全

- 這個 repo 是公開的，裡面**沒有**任何收藏資料或秘密金鑰。
- `js/config.js` 裡的 Project URL 和 Publishable key 本來就設計成可以放在網頁裡；資料靠 Row Level Security 保護。
- Google 用戶端密鑰、Google Books 金鑰、Discogs token 只存在 Supabase 後台。
- 設定完成後會關閉 Supabase 的新使用者註冊，只有你的帳號能登入。
- 封面圖片會存到你自己的私人 Storage，瀏覽時不會一直連到外部網站。

## 第二版預留

資料表已經有 `reading_status`（未讀／閱讀中／讀完，只給書）和 `location`（台南／屏東）欄位，第一版畫面還沒用到。

## Supabase 免費版暫停

一週沒什麼使用會被暫停，資料不會不見。到 <https://supabase.com/dashboard> 點專案 → **Resume project** 即可恢復。詳見 [SETUP.md](SETUP.md#-supabase-免費版會暫停)。
