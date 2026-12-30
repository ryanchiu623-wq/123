import { Admins } from './admins.js';
import { parseVideoId, watchUrl } from './live.js';

const MAX_NAME = 12;
const MAX_TEXT = 100;
const MAX_ANNOUNCEMENT = 40;
const MAX_TITLE = 20;
const MAX_HISTORY = 50;
const MAX_SOCKETS = 500;
const SEND_INTERVAL_MS = 2000; // 每個連線
// 整間聊天室合計：跨年瞬間可以一口氣湧入 40 則，之後每秒補回 5 則的額度
const ROOM_BURST = 40;
const ROOM_PER_SECOND = 5;
const SAVE_DELAY_MS = 2000;

const SAVED_KEYS = ['messages', 'closed', 'muted', 'live', 'announcement', 'admins'];
const CHAT_REPLIES = { clear: '聊天室已清空。', close: '聊天室已關閉。', open: '聊天室已開啟。' };

// 控制字元、零寬字元、文字方向控制；U+200D 是組合表情符號要用的，留著
const INVISIBLE = /(?!\u200d)[\p{Cc}\p{Cf}]/gu;
const LINK = /:\/\/|[a-z0-9-]\.[a-z]{2,}/i;
const CLIENT_ID = /^[\w-]{16,64}$/;

const clean = (value) =>
  typeof value === 'string' ? value.replace(INVISIBLE, ' ').replace(/\s+/g, ' ').trim() : '';
const hasLink = (text) => LINK.test(text.normalize('NFKC'));

function parseEvent(data) {
  if (typeof data !== 'string' || data.length > 1000) return null;
  try {
    const event = JSON.parse(data);
    return typeof event === 'object' ? event : null;
  } catch {
    return null;
  }
}

/** 檢查觀眾的訊息，回傳 { name, text }；不收的回傳 { reason }。 */
export function readMessage(input) {
  const name = clean(input.name);
  const text = clean(input.text);
  if (!name || name.length > MAX_NAME || hasLink(name)) return { reason: 'name' };
  if (!text || text.length > MAX_TEXT) return { reason: 'invalid' };
  if (hasLink(text)) return { reason: 'link' };
  return { name, text };
}

/** 檢查管理員填的直播設定，不對就回傳 null。網址留空代表不放直播。 */
export function readLive(input) {
  const url = clean(input.youtube);
  const id = parseVideoId(url);
  const from = Date.parse(input.from);
  const until = Date.parse(input.until);
  if ((url && !id) || !(from < until)) return null;
  return {
    title: clean(input.title).slice(0, MAX_TITLE),
    youtube: id ? watchUrl(id) : '',
    from: new Date(from).toISOString(),
    until: new Date(until).toISOString(),
  };
}

function send(socket, payload) {
  try {
    socket.send(typeof payload === 'string' ? payload : JSON.stringify(payload));
  } catch {
    // 正在斷線的連線，不影響其他人
  }
}

/**
 * 整個活動共用的房間（Durable Object）：聊天訊息、公告、直播設定與管理員。
 * 連線交給 WebSocket Hibernation 保管，沒人說話時會休眠，不吃免費額度。
 */
export class ChatRoom {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.closesAt = Date.parse(env.CHAT_CLOSES_AT);
    this.siteUrl = env.SITE_URL;
    this.ownerId = env.DISCORD_OWNER_ID?.trim();
    this.tokens = ROOM_BURST;
    this.refilledAt = Date.now();
    this.saveTimer = null;
    // 心跳由執行環境直接回覆，不必喚醒房間
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
    ctx.blockConcurrencyWhile(async () => {
      this.load(Object.fromEntries(await ctx.storage.get(SAVED_KEYS)));
    });
  }

  load({ messages = [], closed = false, muted = [], live = null, announcement = '', admins } = {}) {
    // 加入管理員功能之前存的訊息沒有 id 和 by
    this.messages = messages.map((message, index) => ({ id: index + 1, by: `old-${index}`, ...message }));
    this.closed = closed;
    this.muted = muted;
    this.live = live;
    this.announcement = announcement;
    this.admins = new Admins(this.ownerId, admins);
  }

  save() {
    const { messages, closed, muted, live, announcement } = this;
    return this.ctx.storage.put({ messages, closed, muted, live, announcement, admins: this.admins.data });
  }

  // 合併寫入：訊息再多，也不會用完每天的免費寫入次數
  saveSoon() {
    this.saveTimer ??= setTimeout(() => {
      this.saveTimer = null;
      this.ctx.storage.put('messages', this.messages);
    }, SAVE_DELAY_MS);
  }

  hasEnded() {
    return !(Date.now() < this.closesAt);
  }

  isOpen() {
    return !this.closed && !this.hasEnded();
  }

  /** 給所有人看的狀態。不能帶出 by：那是用來認人禁言的，外流就能冒用。 */
  roomEvent() {
    const open = this.isOpen();
    return {
      type: 'room',
      open,
      messages: open ? this.messages.map(({ id, name, text }) => ({ id, name, text })) : [],
      live: this.live,
      announcement: this.announcement,
    };
  }

  adminEvent({ id, name }) {
    return {
      type: 'admin',
      name,
      owner: this.admins.isOwner(id),
      friends: this.admins.data.friends,
      muted: this.muted.map((person) => ({ id: person.id, name: person.name })),
    };
  }

  broadcast(event) {
    const payload = JSON.stringify(event);
    for (const socket of this.ctx.getWebSockets()) send(socket, payload);
  }

  tellAdmins() {
    for (const socket of this.ctx.getWebSockets()) {
      const { admin } = { ...socket.deserializeAttachment() };
      if (admin) send(socket, this.adminEvent(admin));
    }
  }

  async fetch(request) {
    if (!request.headers.has('Upgrade')) return Response.json(await this.command(await request.json()));
    if (this.ctx.getWebSockets().length >= MAX_SOCKETS) return new Response('chat is full', { status: 503 });
    if (!this.hasEnded() && (await this.ctx.storage.getAlarm()) !== this.closesAt) {
      await this.ctx.storage.setAlarm(this.closesAt);
    }
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);
    send(server, this.roomEvent());
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(socket, data) {
    const event = parseEvent(data);
    if (!event) return send(socket, { type: 'rejected', reason: 'invalid' });
    if (!event.type) return this.say(socket, event);
    if (event.type === 'login') return this.login(socket, event.key);

    // 每次都重新查名單，被移除的管理員就算還連著也不能再操作
    const { admin } = { ...socket.deserializeAttachment() };
    if (!this.admins.isAdmin(admin?.id)) return this.signOut(socket);
    if (event.type === 'logout') {
      this.admins.logout(event.key);
      await this.save();
      return this.signOut(socket);
    }
    const ok =
      event.type === 'remove'
        ? this.admins.isOwner(admin.id) && (await this.removeFriend(event.id))
        : await this.manage(event);
    send(socket, { type: 'result', action: event.type, ok });
  }

  // 回覆關閉訊號，對方的瀏覽器才會馬上結束連線
  webSocketClose(socket) {
    socket.close();
  }

  say(socket, input) {
    const reject = (reason) => send(socket, { type: 'rejected', reason });
    if (!this.isOpen()) return send(socket, this.roomEvent());
    const { reason, name, text } = readMessage(input);
    if (reason) return reject(reason);

    // 禁言認的是瀏覽器自己帶來的代號；舊頁面沒有代號，就認這條連線
    const state = { id: crypto.randomUUID(), ...socket.deserializeAttachment() };
    const by = typeof input.client === 'string' && CLIENT_ID.test(input.client) ? input.client : state.id;
    if (this.muted.some((person) => person.by === by)) return reject('muted');

    const now = Date.now();
    if (now - (state.last ?? 0) < SEND_INTERVAL_MS) return reject('slow');
    if (!this.takeToken(now)) return reject('busy');
    socket.serializeAttachment({ ...state, last: now });

    const id = Math.max(now, (this.messages.at(-1)?.id ?? 0) + 1);
    this.messages = [...this.messages, { id, name, text, by }].slice(-MAX_HISTORY);
    this.broadcast({ type: 'message', id, name, text });
    this.saveSoon();
  }

  takeToken(now) {
    const refill = ((now - this.refilledAt) / 1000) * ROOM_PER_SECOND;
    this.tokens = Math.min(ROOM_BURST, this.tokens + refill);
    this.refilledAt = now;
    if (this.tokens < 1) return false;
    this.tokens -= 1;
    return true;
  }

  async login(socket, key) {
    const session = this.hasEnded() ? null : this.admins.login(key);
    if (!session) return this.signOut(socket);
    const { token, ...admin } = session;
    if (token !== key) await this.save(); // 用掉了一次性代碼
    socket.serializeAttachment({ ...socket.deserializeAttachment(), admin });
    send(socket, { ...this.adminEvent(admin), token });
  }

  signOut(socket) {
    socket.serializeAttachment({ ...socket.deserializeAttachment(), admin: null });
    send(socket, { type: 'admin', name: null });
  }

  async removeFriend(id) {
    this.admins.remove(id);
    await this.save();
    for (const socket of this.ctx.getWebSockets()) {
      if (socket.deserializeAttachment()?.admin?.id === id) this.signOut(socket);
    }
    this.tellAdmins();
    return true;
  }

  /** 執行管理動作並通知所有頁面；內容不對就回傳 false。呼叫前要先確認身分。 */
  async manage(event) {
    if (this.hasEnded() || !this.apply(event)) return false;
    await this.save();
    this.broadcast(this.roomEvent());
    this.tellAdmins();
    return true;
  }

  apply(event) {
    switch (event.type) {
      case 'open':
        this.closed = false;
        return true;
      case 'close':
        this.closed = true;
        return true;
      case 'clear':
        this.messages = [];
        return true;
      case 'delete':
        this.messages = this.messages.filter(({ id }) => id !== event.id);
        return true;
      case 'mute': {
        const message = this.messages.find(({ id }) => id === event.id);
        if (!message) return false;
        this.muted.push({ id: message.id, name: message.name, by: message.by });
        this.messages = this.messages.filter(({ by }) => by !== message.by);
        return true;
      }
      case 'unmute':
        this.muted = this.muted.filter(({ id }) => id !== event.id);
        return true;
      case 'announce':
        this.announcement = clean(event.text).slice(0, MAX_ANNOUNCEMENT);
        return true;
      case 'live': {
        // null 代表恢復成 live.json 的設定
        const live = event.live && readLive(event.live);
        if (event.live && !live) return false;
        this.live = live ?? null;
        return true;
      }
      default:
        return false;
    }
  }

  /** 執行 Discord 指令，回傳要私下回覆的內容。Worker 已經驗過簽章，user 可信。 */
  async command({ name, user, target }) {
    const { admins } = this;
    if (this.hasEnded()) return { content: '活動已經結束了。' };
    if (!admins.isAdmin(user.id)) {
      return { content: '你不是管理員。活動的擁有者可以用 `/newyear-admin add` 把你加進來。' };
    }
    if (Object.hasOwn(CHAT_REPLIES, name)) {
      await this.manage({ type: name });
      return { content: CHAT_REPLIES[name] };
    }
    if (name === 'login') {
      const url = `${this.siteUrl}admin.html#login=${admins.createCode(user)}`;
      await this.save();
      return {
        content: '按下面的按鈕登入管理員頁面。連結 10 分鐘內有效，只能用一次，不要傳給別人。',
        components: [{ type: 1, components: [{ type: 2, style: 5, label: '登入管理員頁面', url }] }],
      };
    }

    if (!admins.isOwner(user.id)) return { content: '只有活動的擁有者可以新增或移除管理員。' };
    if (name === 'add') {
      if (admins.isAdmin(target.id)) return { content: `${target.name} 已經是管理員了。` };
      admins.add(target);
      await this.save();
      this.tellAdmins();
      return { content: `已把 ${target.name} 設為管理員。請他在 Discord 輸入 \`/newyear-admin login\` 登入。` };
    }
    if (admins.isOwner(target.id) || !admins.isAdmin(target.id)) {
      return { content: `${target.name} 不在可以移除的名單裡。` };
    }
    await this.removeFriend(target.id);
    return { content: `已移除 ${target.name} 的管理員權限。` };
  }

  /** 結束時間到：全部清掉，並通知還開著的頁面。 */
  async alarm() {
    // 結束時間改晚了，重新設定
    if (!this.hasEnded()) return this.ctx.storage.setAlarm(this.closesAt);
    this.load();
    await this.ctx.storage.deleteAll();
    this.broadcast(this.roomEvent());
  }
}
