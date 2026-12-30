# 2027 跨年倒數 Discord Activity

前端放在 GitHub Pages，時間 API、聊天室與 Discord Interaction 由 Cloudflare Worker 處理。

## 本機開發

```sh
npm install
npm test
npm run dev          # 前端
npm run dev:worker   # Worker
```

網址加上 `?preview=15` 會從跨年前 15 秒開始播放，用來檢查最後 10 秒與煙火。

## 首次部署

1. **Repository → Settings → Pages**：Source 選 GitHub Actions。
2. **Settings → Secrets and variables → Actions → Secrets**：建立
   `DISCORD_TOKEN`、`DISCORD_CLIENT_ID`、`DISCORD_PUBLIC_KEY`、`CLOUDFLARE_API_TOKEN`、`CLOUDFLARE_ACCOUNT_ID`。
   只想把指令註冊到測試伺服器時，再加 `DISCORD_GUILD_ID`。
3. 推送到 `main`，或手動執行 **Deploy Worker**，從記錄取得 `https://newyear-2027.<子網域>.workers.dev`。
4. 同一頁的 **Variables** 建立 `WORKER_URL`，填入上面的網址，再重新執行 **Deploy Pages**。
5. **Discord Developer Portal**：
   - 啟用 Activities。
   - Interactions Endpoint URL：`https://newyear-2027.<子網域>.workers.dev/interactions`
   - URL Mappings（Target 不含 `https://`）：

     | Prefix | Target |
     | --- | --- |
     | `/api` | `newyear-2027.<子網域>.workers.dev` |
     | `/` | `ryanchiu623-wq.github.io/123` |

6. 把應用程式加入測試伺服器，執行 **Register Command**，然後在 Discord 輸入 `/newyear`。

## 釘選按鈕

有「管理伺服器」權限的人在頻道輸入 `/newyear-button`，會貼出「開啟跨年倒數」按鈕，再把那則訊息釘選即可。

## YouTube 直播

改 `public/live.json`，推送後約 30 秒上線，已經開著網頁的人幾分鐘內也會換過去：

- `youtube`：影片或直播網址，不能用頻道網址。留空就關閉這個功能。
- `title`：按鈕上的名稱。
- `from`、`until`：自動展開與結束的時間。`from` 之前觀眾可以自己按按鈕打開。

跨年當晚要臨時換影片，用管理員頁面比較快，開著的頁面會馬上換過去。

網頁版會直接嵌入播放器，預設靜音。Discord 的 CSP 不允許嵌入 YouTube，所以 Activity 內是開啟 YouTube 的按鈕。
有些影片的擁有者不允許嵌入，換網址後請用 `?preview=15` 確認播得出來。

## 聊天室

網頁和 Activity 共用同一間聊天室，不用登入，有網址的人都看得到、都能說話。
每人兩秒一則、100 字以內，不能傳網址，只保留最近 50 則。

- 自動結束：時間到會關閉並刪除所有訊息，時間在 `wrangler.toml` 的 `CHAT_CLOSES_AT`。
- 整個拿掉：把 `public/live.json` 的 `chat` 改成 `false`。

訊息存在 Cloudflare Durable Object，在免費方案的額度內。連不上聊天室時頁面不會顯示它，倒數不受影響。

## 管理員頁面

`https://ryanchiu623-wq.github.io/123/admin.html`，和倒數頁分開。可以刪除單則訊息、禁言、清空或關閉聊天室、發公告、換直播影片。

- 登入：在 Discord 輸入 `/newyear-admin login`，會私下拿到登入連結，10 分鐘內有效、只能用一次。登入後瀏覽器會記住，按「登出」才失效。
- 擁有者是 Discord 應用程式的擁有者。部署時由 `scripts/owner-id.mjs` 查出來寫進 Worker，不用另外設定。
- 讓朋友當管理員：擁有者輸入 `/newyear-admin add` 選人，用 `/newyear-admin remove` 或管理員頁面移除，移除後他會立刻被登出。
- 只想快速清空、關閉或開啟聊天室，也可以直接輸入 `/newyear-chat`。

禁言認的是瀏覽器，對方換一個瀏覽器或用無痕視窗就能再進來；擋不住時請先關閉聊天室。
公告、直播設定和管理員名單會在 `CHAT_CLOSES_AT` 一起清除，之後直播回到 `public/live.json` 的設定。

## 安全

Token 只放在 GitHub Secrets 或 Cloudflare Secret。`.env` 與 `.dev.vars` 已被 Git 忽略。
