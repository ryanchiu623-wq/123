const MAX_NAME = 12;
const MAX_TEXT = 100;
const MAX_HISTORY = 50;
const MAX_SOCKETS = 500;
const SEND_INTERVAL_MS = 2000; // 每個連線
// 整間聊天室合計：跨年瞬間可以一口氣湧入 40 則，之後每秒補回 5 則的額度
const ROOM_BURST = 40;
const ROOM_PER_SECOND = 5;
const SAVE_DELAY_MS = 2000;

// 控制字元、零寬字元、文字方向控制；U+200D 是組合表情符號要用的，留著
const INVISIBLE = /(?!\u200d)[\p{Cc}\p{Cf}]/gu;
const LINK = /:\/\/|[a-z0-9-]\.[a-z]{2,}/i;

const clean = (value) =>
  typeof value === 'string' ? value.replace(INVISIBLE, ' ').replace(/\s+/g, ' ').trim() : '';
const hasLink = (text) => LINK.test(text.normalize('NFKC'));

/** 回傳 { name, text }；不收的訊息回傳 { reason }。 */
export function readMessage(data) {
  let input;
  try {
    input = JSON.parse(data);
  } catch {
    return { reason: 'invalid' };
  }
  const name = clean(input?.name);
  const text = clean(input?.text);
  if (!name || name.length > MAX_NAME || hasLink(name)) return { reason: 'name' };
  if (!text || text.length > MAX_TEXT) return { reason: 'invalid' };
  if (hasLink(text)) return { reason: 'link' };
  return { name, text };
}

/**
 * 整個活動共用的聊天室（Durable Object）。
 * 連線交給 WebSocket Hibernation 保管，沒人說話時會休眠，不吃免費額度。
 */
export class ChatRoom {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.closesAt = Date.parse(env.CHAT_CLOSES_AT);
    this.tokens = ROOM_BURST;
    this.refilledAt = Date.now();
    this.saveTimer = null;
    // 心跳由執行環境直接回覆，不必喚醒聊天室
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
    ctx.blockConcurrencyWhile(async () => {
      this.messages = (await ctx.storage.get('messages')) ?? [];
      this.closed = (await ctx.storage.get('closed')) ?? false;
    });
  }

  isOpen() {
    return !this.closed && Date.now() < this.closesAt;
  }

  roomEvent() {
    const open = this.isOpen();
    return { type: 'room', open, messages: open ? this.messages : [] };
  }

  broadcast(event) {
    const payload = JSON.stringify(event);
    for (const socket of this.ctx.getWebSockets()) {
      try {
        socket.send(payload);
      } catch {
        // 正在斷線的連線，不影響其他人
      }
    }
  }

  takeToken(now) {
    const refill = ((now - this.refilledAt) / 1000) * ROOM_PER_SECOND;
    this.tokens = Math.min(ROOM_BURST, this.tokens + refill);
    this.refilledAt = now;
    if (this.tokens < 1) return false;
    this.tokens -= 1;
    return true;
  }

  // 合併寫入：訊息再多，也不會用完每天的免費寫入次數
  saveSoon() {
    this.saveTimer ??= setTimeout(() => {
      this.saveTimer = null;
      this.ctx.storage.put('messages', this.messages);
    }, SAVE_DELAY_MS);
  }

  async fetch(request) {
    if (!request.headers.has('Upgrade')) return this.moderate(new URL(request.url).pathname.slice(1));
    if (this.ctx.getWebSockets().length >= MAX_SOCKETS) return new Response('chat is full', { status: 503 });
    if (this.isOpen() && (await this.ctx.storage.getAlarm()) !== this.closesAt) {
      await this.ctx.storage.setAlarm(this.closesAt);
    }
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);
    server.send(JSON.stringify(this.roomEvent()));
    return new Response(null, { status: 101, webSocket: client });
  }

  webSocketMessage(socket, data) {
    const reject = (reason) => socket.send(JSON.stringify({ type: 'rejected', reason }));
    if (!this.isOpen()) return socket.send(JSON.stringify(this.roomEvent()));
    if (typeof data !== 'string' || data.length > 1000) return reject('invalid');
    const { reason, name, text } = readMessage(data);
    if (reason) return reject(reason);
    const now = Date.now();
    if (now - (socket.deserializeAttachment() ?? 0) < SEND_INTERVAL_MS) return reject('slow');
    if (!this.takeToken(now)) return reject('busy');
    socket.serializeAttachment(now);
    this.messages = [...this.messages, { name, text }].slice(-MAX_HISTORY);
    this.broadcast({ type: 'message', name, text });
    this.saveSoon();
  }

  // 回覆關閉訊號，對方的瀏覽器才會馬上結束連線
  webSocketClose(socket) {
    socket.close();
  }

  /** 由 Worker 在驗過 Discord 簽章後呼叫：clear、close、open。連線都留著，頁面會立刻跟著變。 */
  async moderate(action) {
    if (action === 'open') this.closed = false;
    else this.messages = [];
    if (action === 'close') this.closed = true;
    await this.ctx.storage.put({ messages: this.messages, closed: this.closed });
    this.broadcast(this.roomEvent());
    return Response.json({ open: this.isOpen() });
  }

  /** 結束時間到：清空並通知還開著的頁面。 */
  async alarm() {
    // 結束時間改晚了，重新設定
    if (Date.now() < this.closesAt) return this.ctx.storage.setAlarm(this.closesAt);
    this.messages = [];
    await this.ctx.storage.deleteAll();
    this.broadcast(this.roomEvent());
  }
}
