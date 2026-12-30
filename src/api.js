export const inDiscord = location.hostname.endsWith('.discordsays.com');

// Discord 的 CSP 只允許經 URL Mapping 連外，所以在 Activity 內走同源的 /api；
// 其他環境用建置時設定的 Worker 網址。
export const apiBase = inDiscord ? location.origin : import.meta.env.VITE_API_BASE_URL?.replace(/\/+$/, '');

export const roomUrl = `${(apiBase || location.origin).replace(/^http/, 'ws')}/api/chat`;
