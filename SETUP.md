# 設定教學（一步一步來）

這份教學會帶你把「我的收藏」放上網路，讓手機和電腦都能用同一份資料。
建議**用電腦**做設定（比較好複製貼上），大約需要 1 小時。中途卡住可以隨時停下來，下次從同一步繼續。

> 網站上的按鈕名稱偶爾會改版，跟這裡寫的不完全一樣也沒關係，找意思相近的就好。
> 很多網站有中文介面，括號裡是英文版的名稱。

## 總覽

| 步驟 | 在哪裡做 | 做什麼 |
|---|---|---|
| 1 | GitHub | 註冊、建立 repo、上傳檔案 |
| 2 | GitHub | 開啟 GitHub Pages，拿到網站網址 |
| 3 | Supabase | 註冊、建立專案 |
| 4 | Supabase | 建立資料表（貼一段 SQL） |
| 5 | Supabase + GitHub | 把連線設定填進 `js/config.js` |
| 6 | Google Cloud + Supabase | 設定 Google 登入 |
| 7 | Supabase | 設定網站網址 |
| 8 | 你的網站 + Supabase | 第一次登入，然後把門鎖上 |
| 9 | Supabase | 部署查詢小幫手（Edge Function） |
| 10 | Google Cloud、Discogs、Supabase | 申請兩把金鑰，放進 Supabase |
| 11 | 你的網站 | 測試 |
| 12 | 手機 | 加到主畫面 |

過程中你會拿到幾個值，建議先開一個記事本暫時記著（**做完後把記事本刪掉**，不要上傳到任何地方）：

- 網站網址（步驟 2）
- Supabase Project URL、Publishable key（步驟 5）
- Google 用戶端 ID、用戶端密鑰（步驟 6）
- Google Books 金鑰、Discogs token（步驟 10）

---

## 步驟 1：GitHub 帳號與 repo

1. 打開 <https://github.com/signup>，用 email 註冊，方案選免費（Free）。
2. 登入後，點右上角的 **＋** → **New repository**。
3. **Repository name** 填 `my-collection`（只能用英文小寫、數字、`-`；這個名字會出現在網址裡，之後的說明都用 `my-collection` 舉例）。
4. 選 **Public**（免費的 GitHub Pages 需要公開。放心，裡面不會有你的私人資料或秘密金鑰）。
5. 其他選項都不用勾，按 **Create repository**。
6. 在新 repo 的頁面，點 **uploading an existing file** 這個連結。
7. 打開這個專案的資料夾，把裡面**所有的檔案和資料夾**一起選起來，拖進網頁上的框框：
   `index.html`、`manifest.webmanifest`、`README.md`、`SETUP.md`、`css`、`js`、`icons`、`supabase`
   （還有一個隱藏檔 `.nojekyll`，看不到的話不傳也沒關係。）
8. 等檔案都出現在清單裡，按最下面綠色的 **Commit changes**。

## 步驟 2：開啟 GitHub Pages

1. 在 repo 頁面上方點 **Settings** → 左邊選單點 **Pages**。
2. **Build and deployment** 底下：
   - Source 選 **Deploy from a branch**
   - Branch 選 **main**，旁邊的資料夾選 **/ (root)**，按 **Save**。
3. 等 1～2 分鐘，重新整理這一頁，上方會出現 **Your site is live at …**，網址長得像：
   `https://你的帳號.github.io/my-collection/`
   這就是你的**網站網址**，記下來。
4. 點進去看看：出現「我的收藏」登入畫面，並寫著「還沒設定 Supabase」→ 這是正常的。

## 步驟 3：Supabase 專案

1. 打開 <https://supabase.com>，按 **Start your project**，選 **Continue with GitHub**（用剛剛的 GitHub 帳號登入最簡單）。
2. 如果要你建立組織（Organization）：名字隨便取，類型選 **Personal**，方案選 **Free**。
3. 按 **New project**：
   - **Name**：`my-collection`
   - **Database Password**：按 **Generate a password**，然後把密碼存進你的密碼管理器或安全的地方。這個網站用不到它，但以後救援資料可能需要。**不要**放進 GitHub。
   - **Region**：選 **Northeast Asia (Tokyo)**（離台灣近，比較快）。
   - 如果看到 **Enable Data API** 之類的選項，**保持勾選**。
4. 按 **Create new project**，等 1～2 分鐘建立完成。

## 步驟 4：建立資料表

1. Supabase 左邊選單點 **SQL Editor**，再點 **New query**（或 ＋）。
2. 用記事本打開專案裡的 `supabase/schema.sql`，**全選、複製**，貼到 SQL Editor 的編輯區。
3. 按右下角 **Run**。
   - 如果跳出「這段指令有破壞性操作」之類的警告：那是因為裡面有「先刪掉舊的權限規則再重建」，不會刪資料，按確認執行。
4. 看到 **Success. No rows returned** 就完成了。
5. 檢查一下：
   - 左邊 **Table Editor** 裡有一個 `items` 資料表。
   - 左邊 **Storage** 裡有一個叫 `covers` 的空間，標示為 Private（私人）。

## 步驟 5：把連線設定填進 `js/config.js`

需要兩個值：

**A. Project URL**
- 在 Supabase 專案首頁按上方的 **Connect**，或到 **Project Settings**（左下齒輪）→ **Data API**，可以看到 Project URL，長得像 `https://abcdefghijklmnop.supabase.co`。
- 找不到的話：看瀏覽器網址列，`/project/` 後面那串英文就是專案代號，Project URL 就是 `https://那串代號.supabase.co`。

**B. Publishable key**
- **Project Settings** → **API Keys**，複製 **Publishable key**（`sb_publishable_` 開頭）。
- ⚠ **不要**複製 **Secret key**（`sb_secret_` 開頭）。萬一貼錯，網站會拒絕啟動並提醒你。
- 如果你的畫面只有舊版的 `anon` `public` key，用那一把也可以。

**填到 GitHub 上：**
1. 在你的 GitHub repo 點進 `js` 資料夾 → `config.js`。
2. 按右上角的**鉛筆圖示**（Edit this file）。
3. 把兩個空的引號 `""` 填好，例如：
   ```js
   export const SUPABASE_URL = "https://abcdefghijklmnop.supabase.co";
   export const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_xxxxxxxxxxxx";
   ```
4. 按 **Commit changes** → 再按一次 **Commit changes**。
5. 等 1～2 分鐘，網站重新整理後，「還沒設定」的提示會消失。

> 為什麼這兩個值可以放在公開的 GitHub？Supabase 本來就設計讓它們放在網頁裡。真正保護資料的是步驟 4 建立的權限規則（Row Level Security）：沒登入的人什麼都讀不到，登入的人也只看得到自己的資料。

## 步驟 6：設定 Google 登入

### 6-1 先從 Supabase 複製 Callback URL
1. Supabase 左邊 **Authentication** → **Sign In / Providers**（有些版本叫 **Providers**）。
2. 在清單裡找到 **Google** 點開。
3. 找到 **Callback URL (for OAuth)**，長得像 `https://abcdefghijklmnop.supabase.co/auth/v1/callback`，複製起來。這個頁面先不要關。

### 6-2 在 Google Cloud 建立專案
1. 另開一個分頁，打開 <https://console.cloud.google.com>，用你的 Google 帳號登入。第一次會要你同意服務條款。
2. 點最上方的專案選單 → **新增專案**（New project）→ 名稱填 `my-collection` → **建立**。
3. 建好後，確認上方的專案選單顯示的是 `my-collection`（不是的話點選單切換過去）。

### 6-3 設定「登入畫面」
1. 在最上方的搜尋框輸入 **Google Auth Platform**，點進去 → 按 **開始使用**（Get started）。
2. 依序填：
   - 應用程式名稱：`我的收藏`
   - 使用者支援電子郵件：選你的 Gmail
   - 目標對象（Audience）：選 **外部**（External）
   - 聯絡資訊：填你的 Gmail
   - 勾選同意政策 → **建立**
3. 左邊點 **目標對象**（Audience）→ **測試使用者**（Test users）→ **新增使用者**（Add users）→ 輸入**你自己的 Gmail** → 儲存。
   - 發布狀態維持「**測試中**」（Testing）就好。這樣只有你列在這裡的帳號能通過 Google 登入，多一層保護。
4. 左邊點 **資料存取**（Data Access）→ **新增或移除範圍**（Add or remove scopes）→ 勾選 `openid`、`.../auth/userinfo.email`、`.../auth/userinfo.profile` 這三個 → **更新** → **儲存**。

### 6-4 建立 OAuth 用戶端
1. 左邊點 **用戶端**（Clients）→ **建立用戶端**（Create client）。
2. 應用程式類型：**網頁應用程式**（Web application）。名稱：`my-collection web`。
3. **已授權的 JavaScript 來源**（Authorized JavaScript origins）→ 新增 URI：
   `https://你的帳號.github.io`
   （只要到 `.io` 為止，**不要**加 `/my-collection/`，結尾也不要加斜線。）
4. **已授權的重新導向 URI**（Authorized redirect URIs）→ 新增 URI：貼上 6-1 複製的 **Callback URL**。
5. 按 **建立**。畫面會顯示 **用戶端 ID** 和 **用戶端密鑰**（Client secret），**兩個都馬上複製下來**（密鑰之後可能不會再完整顯示；也可以按下載 JSON 保存）。

### 6-5 回到 Supabase 填好
1. 回到 6-1 的 Supabase Google 設定頁。
2. 打開 **Enable Sign in with Google**。
3. **Client IDs** 貼 用戶端 ID，**Client Secret (for OAuth)** 貼 用戶端密鑰。
4. 按 **Save**。

> 用戶端密鑰是秘密，**只放在 Supabase**，不要放進 GitHub。

## 步驟 7：在 Supabase 設定網站網址

1. Supabase → **Authentication** → **URL Configuration**。
2. **Site URL** 填你的網站網址：`https://你的帳號.github.io/my-collection/` → **Save**。
3. **Redirect URLs** → **Add URL** → 填 `https://你的帳號.github.io/my-collection/**`（結尾兩個星號）→ **Save**。

## 步驟 8：第一次登入，然後把門鎖上

1. 打開你的網站網址 → 按 **使用 Google 帳號登入** → 選你的帳號。
   - 如果出現「Google 尚未驗證這個應用程式」：因為是你自己做的，按「繼續」即可。
2. 回到網站，看到「我的收藏」主畫面就成功了。
3. **鎖門（很重要）**：Supabase → **Authentication** → **Sign In / Providers**，在上方 **User Signups** 區塊把 **Allow new users to sign up** **關掉** → **Save**。
   從此除了你之外，沒有人能建立帳號，就算有人知道你的網址也進不來。

## 步驟 9：部署查詢小幫手（Edge Function）

查國家圖書館、Discogs 要靠這支放在 Supabase 的小程式。

1. Supabase 左邊點 **Edge Functions** → **Deploy a new function** → **Via Editor**。
2. 如果要你選範本，選 **Hello World** 或直接開始都可以。
3. 把函式名稱（Function name）改成 **`lookup`**（一定要是這個名字，全部小寫）。
4. 刪掉編輯區裡原本的程式碼。用記事本打開專案裡的 `supabase/functions/lookup/index.ts`，**全選、複製**，貼進編輯區。
5. 按 **Deploy function**，等 10～30 秒出現成功訊息。
6. 進到 `lookup` 函式的設定（**Details** 或 **Settings** 分頁），找到 **Verify JWT**（可能叫 *Enforce JWT verification* 或 *Verify JWT with legacy secret*）的開關，**關掉**並儲存。
   - 為什麼要關：這個舊開關不認得新版的登入憑證，開著反而會讓網站查不到資料。程式裡已經自己檢查「是不是你本人登入」，關掉一樣安全。

## 步驟 10：申請金鑰，放進 Supabase

### A. Google Books 金鑰
1. 回到 Google Cloud（確認上方專案是 `my-collection`）。
2. 搜尋框輸入 **Books API** → 點進去 → **啟用**（Enable）。
3. 左上選單 → **API 和服務** → **憑證**（Credentials）→ **建立憑證** → **API 金鑰**。
4. 建立後點那把金鑰進去編輯：
   - **應用程式限制**：選「無」（是 Supabase 的伺服器在用，不是你的網頁）。
   - **API 限制**：選「限制金鑰」→ 只勾 **Books API** → **儲存**。
5. 複製金鑰。

### B. Discogs token
1. 登入 <https://www.discogs.com>（沒有帳號就註冊一個）。
2. 打開 <https://www.discogs.com/settings/developers>。
3. 按 **Generate new token**，複製產生的 token。

### C. 放進 Supabase Secrets
1. Supabase → **Edge Functions** → **Secrets**。
2. 新增兩筆（名字要一字不差，全部大寫）：

   | Name | Value |
   |---|---|
   | `GOOGLE_BOOKS_API_KEY` | 剛剛的 Google 金鑰 |
   | `DISCOGS_TOKEN` | 剛剛的 Discogs token |

3. 按 **Save**。

> 這兩把金鑰只存在 Supabase，不會出現在 GitHub 或網頁裡。

## 步驟 11：測試

1. 打開網站 → 右上角 **⋯** → **測試查詢服務**，等 10～20 秒。
2. 國家圖書館、Google Books、Open Library、Discogs 都顯示 ✓ 正常就完成了。
   - **國家圖書館失敗**：把畫面上的錯誤訊息告訴我，我們再一起調整查詢順序。
   - **Google Books 失敗**：檢查步驟 10-A 有沒有啟用 Books API、Secret 名稱有沒有打對。
   - **Discogs 失敗**：重新產生 token，再貼一次。
3. 實際掃一本書、一張 CD 試試看。

## 步驟 12：在 Samsung 手機上使用

1. 用手機的 **Chrome** 打開網站網址，登入同一個 Google 帳號。
2. 第一次按「掃描條碼」會詢問相機權限 → **允許**。
3. 加到主畫面：Chrome 右上 **⋮** → **加到主畫面**（或「安裝應用程式」）。以後點桌面上的圖示就能直接用。
4. 手機和電腦登入同一個帳號，看到的就是同一份資料。另一台裝置新增的東西，切回網頁時會自動更新；也可以按 **⋯** → **重新整理資料**。

---

## ⚠ Supabase 免費版會暫停

- 如果**一週內都沒什麼使用**，Supabase 會把專案暫停，網站會變成載入失敗或登不進去。暫停前會寄 email 通知你。
- **資料不會消失。** 恢復方法：
  1. 打開 <https://supabase.com/dashboard> 登入。
  2. 點你的專案（會標示 Paused）。
  3. 按 **Resume project**（恢復專案）→ 確認。
  4. 等幾分鐘，專案恢復正常後，回網站重新整理。
- 暫停後一年內都可以這樣恢復。
- 預防：**每週打開網站一次**就不會被暫停。
- 網站選單裡的「網站打不開？」也有同樣的說明。

## 什麼東西放在哪裡？

| 東西 | 放在哪 | 可以公開嗎 |
|---|---|---|
| Supabase Project URL、Publishable key | GitHub 的 `js/config.js` | 可以（設計上就是給網頁用的） |
| Google 用戶端 ID | Supabase 的 Google 設定 | 可以，但不需要放 GitHub |
| Google 用戶端密鑰 | 只放 Supabase 的 Google 設定 | **不行** |
| Google Books 金鑰、Discogs token | 只放 Supabase Edge Function Secrets | **不行** |
| Supabase Secret key（`sb_secret_`）、service_role key | 哪裡都不要放，這個網站用不到 | **不行** |
| 資料庫密碼 | 你的密碼管理器 | **不行** |
| 你的收藏資料、封面照片 | Supabase（只有你登入才看得到） | — |

萬一不小心把秘密貼到 GitHub：到原本申請的網站把它**作廢、重新產生**一把新的（光是刪掉 GitHub 上的檔案不夠，舊版本還查得到）。

## 以後要更新程式

- **網頁**：在 GitHub repo 找到要換的檔案 → 鉛筆圖示編輯，或用 **Add file → Upload files** 上傳新版覆蓋 → Commit changes。等 1～2 分鐘生效。手機上看不到變化的話，關掉網頁重開。
- **查詢小幫手**：Supabase → Edge Functions → `lookup` → **Code** → 貼上新的程式碼 → **Deploy updates**。

## 常見問題

**登入後又回到登入畫面，或出現 `redirect_uri_mismatch`**
檢查步驟 6-4 和步驟 7 的網址：要 `https`、帳號和 repo 名稱正確；Google 那邊的重新導向 URI 要和 Supabase 的 Callback URL 一模一樣。

**出現「這個 Google 帳號不能登入」**
步驟 8 已經關閉註冊，而你用的是另一個 Google 帳號。換回你自己的帳號登入。

**查書時出現「查詢小幫手還沒部署」**
步驟 9 的函式名稱要是 `lookup`。

**查書時出現「請先登入」、401，或「連不上查詢小幫手」**
最常見的原因是步驟 9 第 6 點的 Verify JWT 開關沒有關掉。也請確認函式名稱是 `lookup`、而且有部署成功。

**相機打不開**
在 Chrome 網址列左邊的圖示 → 權限 → 相機 → 允許。電腦的視訊鏡頭常常對不到焦，直接打條碼數字比較快。

**書背面有兩個條碼**
台灣的書常常有兩個條碼，請掃 **978** 開頭的那一個（ISBN）。

**CSV 用 Excel 打開，條碼變成 9.79E+12**
那只是 Excel 的顯示方式，資料沒有壞。選取那一欄 → 儲存格格式改成「數值」、小數位數 0；或改用 Google 試算表打開。
