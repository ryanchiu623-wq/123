# 2027 跨年倒數 Discord Activity

前端放在 GitHub Pages，時間 API 與 Discord Interaction 由 Cloudflare Worker 處理。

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

## 安全

Token 只放在 GitHub Secrets 或 Cloudflare Secret。`.env` 與 `.dev.vars` 已被 Git 忽略。
