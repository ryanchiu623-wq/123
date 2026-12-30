import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ChatRoom, readLive, readMessage } from '../src/chat-room.js';

globalThis.WebSocketRequestResponsePair = class {};

const NOW = Date.parse('2026-12-31T23:59:00+08:00');
const CLOSES_AT = '2027-01-01T12:00:00+08:00';
const OWNER = { id: '111', name: 'Ryan' };
const FRIEND = { id: '222', name: '小明' };
const STRANGER = { id: '333', name: '路人' };
const clientId = (n) => `client-${String(n).padStart(12, '0')}`;

/** 用假的儲存空間與連線模擬 Durable Object 的執行環境。 */
async function createRoom(t, { store = new Map() } = {}) {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: NOW });
  const sockets = [];
  let ready;
  const ctx = {
    setWebSocketAutoResponse() {},
    blockConcurrencyWhile: (load) => (ready = load()),
    getWebSockets: () => sockets,
    storage: {
      alarm: null,
      get: async (keys) => new Map(keys.filter((k) => store.has(k)).map((k) => [k, structuredClone(store.get(k))])),
      put: async (key, value) => {
        for (const [k, v] of typeof key === 'string' ? [[key, value]] : Object.entries(key)) store.set(k, structuredClone(v));
      },
      deleteAll: async () => store.clear(),
      setAlarm: async (time) => (ctx.storage.alarm = time),
    },
  };
  const room = new ChatRoom(ctx, {
    CHAT_CLOSES_AT: CLOSES_AT,
    DISCORD_OWNER_ID: `${OWNER.id}\n`,
    SITE_URL: 'https://site.test/123/',
  });
  await ready;

  const join = () => {
    let attachment = null;
    const socket = {
      events: [],
      last: (type) => socket.events.findLast((event) => !type || event.type === type),
      send: (data) => socket.events.push(JSON.parse(data)),
      serializeAttachment: (value) => (attachment = structuredClone(value)),
      deserializeAttachment: () => structuredClone(attachment),
      emit: (event) => room.webSocketMessage(socket, typeof event === 'string' ? event : JSON.stringify(event)),
      say: (name, text, client) => socket.emit({ name, text, client }),
    };
    sockets.push(socket);
    return socket;
  };
  const loginCode = async (user) => {
    const reply = await room.command({ name: 'login', user });
    const { url } = reply.components[0].components[0];
    assert.match(url, /^https:\/\/site\.test\/123\/admin\.html#login=[\w-]{36}$/);
    return url.split('=')[1];
  };
  const loginAs = async (user) => {
    const socket = join();
    await socket.emit({ type: 'login', key: await loginCode(user) });
    assert.equal(socket.last('admin').name, user.name);
    return socket;
  };
  return { room, ctx, store, sockets, join, loginCode, loginAs };
}

test('訊息送給所有人，包含自己；斷線中的連線不影響其他人', async (t) => {
  const { sockets, join } = await createRoom(t);
  const ryan = join();
  sockets.push({ send: () => { throw new TypeError('closed'); }, deserializeAttachment: () => null });
  const friend = join();
  await ryan.say(' Ryan ', '新年\n快樂 👨‍👩‍👧', clientId(1));
  const expected = [{ type: 'message', id: NOW, name: 'Ryan', text: '新年 快樂 👨‍👩‍👧' }];
  assert.deepEqual(ryan.events, expected);
  assert.deepEqual(friend.events, expected);
});

test('不收的訊息只告訴本人原因', async (t) => {
  const { join } = await createRoom(t);
  const ryan = join();
  const friend = join();
  const attempts = [
    ['不是 JSON', 'invalid'],
    ['null', 'invalid'],
    [{ name: 'Ryan', text: '   ' }, 'invalid'],
    [{ name: 'Ryan', text: '哈'.repeat(101) }, 'invalid'],
    [{ name: '', text: '嗨' }, 'name'],
    [{ name: '一二三四五六七八九十一二三', text: '嗨' }, 'name'],
    [{ name: 'discord.gg', text: '嗨' }, 'name'],
    [{ name: 'Ryan', text: '看這個 https://evil.example/x' }, 'link'],
    [{ name: 'Ryan', text: 'discord.gg/abc' }, 'link'],
    [{ name: 'Ryan', text: 'ｗｗｗ．ｅｖｉｌ．ｃｏｍ' }, 'link'],
  ];
  for (const [data, reason] of attempts) {
    await ryan.emit(data);
    assert.deepEqual(ryan.last(), { type: 'rejected', reason }, JSON.stringify(data));
  }
  assert.deepEqual(friend.events, []);
});

test('倒數時常打的字不會被當成網址', () => {
  for (const text of ['5.4.3.2.1 新年快樂', '10...9...8', '等等…ok…好', '現在 23:59.30', '3.14', '台北101.好美']) {
    assert.equal(readMessage({ name: 'Ryan', text }).text, text);
  }
});

test('同一個人兩秒一則，不影響別人', async (t) => {
  const { join } = await createRoom(t);
  const ryan = join();
  const friend = join();
  await ryan.say('Ryan', '1');
  await ryan.say('Ryan', '2');
  assert.deepEqual(ryan.last(), { type: 'rejected', reason: 'slow' });
  await friend.say('小明', '3');
  assert.equal(ryan.last().text, '3');
  t.mock.timers.tick(2000);
  await ryan.say('Ryan', '4');
  assert.equal(friend.last().text, '4');
});

test('洗版時整間聊天室有上限，額度會補回來', async (t) => {
  const { join } = await createRoom(t);
  const watcher = join();
  for (let i = 0; i < 60; i++) await join().say('路人', '洗版');
  assert.equal(watcher.events.length, 40);
  t.mock.timers.tick(1000);
  for (let i = 0; i < 60; i++) await join().say('路人', '洗版');
  assert.equal(watcher.events.length, 45);
});

test('只保留最近 50 則，休眠後重新啟動還在', async (t) => {
  const { store, join } = await createRoom(t);
  for (let i = 1; i <= 60; i++) {
    t.mock.timers.tick(1000);
    await join().say('Ryan', String(i));
  }
  t.mock.timers.tick(2000);
  t.mock.timers.reset();
  const { room } = await createRoom(t, { store });
  const { messages } = room.roomEvent();
  assert.equal(messages.length, 50);
  assert.equal(messages.at(-1).text, '60');
  assert.equal(new Set(messages.map(({ id }) => id)).size, 50);
});

test('登入代碼只能用一次、十分鐘過期；登入後重新連線不用再拿代碼', async (t) => {
  const { store, join, loginCode } = await createRoom(t);
  const code = await loginCode(OWNER);
  const first = join();
  await first.emit({ type: 'login', key: code });
  const { token, owner, name } = first.last();
  assert.deepEqual([owner, name], [true, 'Ryan']);

  const again = join();
  await again.emit({ type: 'login', key: code });
  assert.deepEqual(again.last(), { type: 'admin', name: null });

  const expired = await loginCode(OWNER);
  t.mock.timers.tick(10 * 60 * 1000);
  await again.emit({ type: 'login', key: expired });
  assert.equal(again.last().name, null);
  for (const key of ['', undefined, 'constructor', '__proto__']) {
    await again.emit({ type: 'login', key });
    assert.equal(again.last().name, null);
  }

  t.mock.timers.reset();
  const restarted = await createRoom(t, { store });
  const back = restarted.join();
  await back.emit({ type: 'login', key: token });
  assert.equal(back.last().name, 'Ryan');
  await back.emit({ type: 'logout', key: token });
  assert.equal(back.last().name, null);
  await back.emit({ type: 'login', key: token });
  assert.equal(back.last().name, null);
});

test('不是管理員就不能做任何管理動作，也看不到管理資料', async (t) => {
  const { room, join, loginAs } = await createRoom(t);
  const admin = await loginAs(OWNER);
  await join().say('Ryan', '嗨', clientId(1));
  const { id } = room.messages[0];
  const before = JSON.stringify(room.roomEvent());
  const visitor = join();
  for (const event of [
    { type: 'open' }, { type: 'close' }, { type: 'clear' }, { type: 'delete', id }, { type: 'mute', id },
    { type: 'announce', text: '駭' }, { type: 'live', live: null }, { type: 'remove', id: '222' }, { type: 'logout' },
  ]) {
    await visitor.emit(event);
    assert.deepEqual(visitor.last(), { type: 'admin', name: null }, event.type);
  }
  assert.equal(JSON.stringify(room.roomEvent()), before);
  assert.ok(!JSON.stringify(visitor.events).includes('client-'));
  assert.ok(!JSON.stringify(admin.events).includes('client-'), '管理員也不需要看到瀏覽器代號');

  for (const name of ['login', 'add', 'remove', 'clear', 'close', 'open']) {
    const reply = await room.command({ name, user: STRANGER, target: STRANGER });
    assert.match(reply.content, /不是管理員/, name);
    assert.equal(reply.components, undefined);
  }
  assert.equal(JSON.stringify(room.roomEvent()), before);
});

test('刪除單則訊息；禁言會連他的訊息一起清掉，解除後又能說話', async (t) => {
  const { room, join, loginAs } = await createRoom(t);
  const admin = await loginAs(OWNER);
  const [spammer, friend] = [join(), join()];
  await spammer.say('搗蛋鬼', '洗版一', clientId(9));
  await friend.say('小明', '你好', clientId(1));
  t.mock.timers.tick(2000);
  await spammer.say('換了暱稱', '洗版二', clientId(9));
  const texts = () => friend.last('room').messages.map(({ text }) => text);

  await admin.emit({ type: 'delete', id: room.messages[0].id });
  assert.deepEqual(admin.last(), { type: 'result', action: 'delete', ok: true });
  assert.deepEqual(texts(), ['你好', '洗版二']);

  await admin.emit({ type: 'mute', id: room.messages[1].id });
  assert.deepEqual(texts(), ['你好']);
  const [muted] = admin.last('admin').muted;
  assert.equal(muted.name, '換了暱稱');
  t.mock.timers.tick(2000);
  await spammer.say('搗蛋鬼', '還能說嗎', clientId(9));
  assert.deepEqual(spammer.last(), { type: 'rejected', reason: 'muted' });
  await join().say('搗蛋鬼', '換一條連線', clientId(9));
  assert.deepEqual(texts(), ['你好']);
  await friend.say('小明', '安靜多了', clientId(1));
  assert.equal(admin.last('message').text, '安靜多了');

  await admin.emit({ type: 'mute', id: 12345 });
  assert.equal(admin.last().ok, false);
  await admin.emit({ type: 'unmute', id: muted.id });
  await spammer.say('搗蛋鬼', '我會乖', clientId(9));
  assert.equal(friend.last().text, '我會乖');
});

test('關閉再開啟聊天室，訊息還在；清空才會刪掉', async (t) => {
  const { store, join, loginAs } = await createRoom(t);
  const admin = await loginAs(OWNER);
  const ryan = join();
  await ryan.say('Ryan', '嗨');
  await admin.emit({ type: 'close' });
  assert.deepEqual([ryan.last('room').open, ryan.last('room').messages], [false, []]);
  await join().say('Ryan', '還能說話嗎');
  assert.equal(ryan.last().type, 'room');

  t.mock.timers.reset();
  const { room } = await createRoom(t, { store });
  assert.equal(room.isOpen(), false);
  assert.equal((await room.command({ name: 'open', user: OWNER })).content, '聊天室已開啟。');
  assert.equal(room.roomEvent().messages.length, 1);
  await room.command({ name: 'clear', user: OWNER });
  assert.deepEqual([room.isOpen(), room.roomEvent().messages], [true, []]);
});

test('公告與直播設定立刻送到所有頁面，重新啟動還在', async (t) => {
  const { store, join, loginAs } = await createRoom(t);
  const admin = await loginAs(OWNER);
  const viewer = join();
  await admin.emit({ type: 'announce', text: '  直播改到 新的連結 \n' });
  assert.equal(viewer.last().announcement, '直播改到 新的連結');
  const live = { title: '台中跨年', youtube: 'https://youtu.be/abcdefghijk?si=x', from: '2026-12-31T23:30:00+08:00', until: '2027-01-01T01:00:00+08:00' };
  await admin.emit({ type: 'live', live });
  assert.deepEqual(viewer.last().live, {
    title: '台中跨年',
    youtube: 'https://www.youtube.com/watch?v=abcdefghijk',
    from: '2026-12-31T15:30:00.000Z',
    until: '2026-12-31T17:00:00.000Z',
  });
  await admin.emit({ type: 'live', live: { ...live, youtube: 'https://evil.example/' } });
  assert.deepEqual(admin.last(), { type: 'result', action: 'live', ok: false });

  t.mock.timers.reset();
  const restarted = await createRoom(t, { store });
  assert.equal(restarted.room.roomEvent().announcement, '直播改到 新的連結');
  const again = await restarted.loginAs(OWNER);
  await again.emit({ type: 'live', live: null });
  await again.emit({ type: 'announce', text: '' });
  assert.deepEqual([restarted.room.live, restarted.room.announcement], [null, '']);
});

test('直播設定的檢查', () => {
  const from = '2026-12-31T23:30:00+08:00';
  const until = '2027-01-01T01:00:00+08:00';
  assert.equal(readLive({ title: 'x', youtube: '', from, until }).youtube, '', '留空代表不放直播');
  assert.equal(readLive({ title: '超'.repeat(30), youtube: '', from, until }).title.length, 20);
  for (const bad of [
    { youtube: 'https://www.youtube.com/@x', from, until },
    { youtube: '', from: until, until: from },
    { youtube: '', from: '', until },
    '亂傳',
  ]) assert.equal(readLive(bad), null, JSON.stringify(bad));
});

test('朋友當管理員：能管聊天室，不能管名單；被移除後馬上失效', async (t) => {
  const { room, join, loginCode, loginAs } = await createRoom(t);
  const owner = await loginAs(OWNER);
  assert.match((await room.command({ name: 'add', user: OWNER, target: FRIEND })).content, /已把 小明 設為管理員/);
  assert.deepEqual(owner.last().friends, [FRIEND]);
  assert.match((await room.command({ name: 'add', user: OWNER, target: FRIEND })).content, /已經是管理員/);
  assert.match((await room.command({ name: 'add', user: FRIEND, target: STRANGER })).content, /只有活動的擁有者/);

  const friend = await loginAs(FRIEND);
  assert.equal(friend.last().owner, false);
  await friend.emit({ type: 'announce', text: '小明的公告' });
  assert.equal(owner.last('room').announcement, '小明的公告');
  await friend.emit({ type: 'remove', id: FRIEND.id });
  assert.deepEqual(friend.last(), { type: 'result', action: 'remove', ok: false });

  const unused = await loginCode(FRIEND);
  const { token } = friend.events.find((event) => event.token);
  await owner.emit({ type: 'remove', id: FRIEND.id });
  assert.deepEqual(owner.last('admin').friends, []);
  assert.deepEqual(friend.last(), { type: 'admin', name: null });
  await friend.emit({ type: 'announce', text: '還能發嗎' });
  assert.equal(room.announcement, '小明的公告');
  for (const key of [unused, token]) {
    const socket = join();
    await socket.emit({ type: 'login', key });
    assert.equal(socket.last().name, null, '舊的登入連結和憑證都要失效');
  }
  assert.match((await room.command({ name: 'remove', user: OWNER, target: FRIEND })).content, /不在可以移除的名單/);
  assert.match((await room.command({ name: 'remove', user: OWNER, target: OWNER })).content, /不在可以移除的名單/);
});

test('讀得懂加入管理員功能之前存的資料與連線', async (t) => {
  const store = new Map([['messages', [{ name: 'A', text: '舊一' }, { name: 'B', text: '舊二' }]], ['closed', false]]);
  const { room, join, loginAs } = await createRoom(t, { store });
  const old = join();
  old.serializeAttachment(NOW - 5000); // 舊版只存上次說話的時間
  await old.say('A', '舊頁面還能說話');
  assert.equal(old.last().text, '舊頁面還能說話');
  const admin = await loginAs(OWNER);
  await admin.emit({ type: 'mute', id: room.roomEvent().messages[0].id });
  assert.deepEqual(room.roomEvent().messages.map(({ text }) => text), ['舊二', '舊頁面還能說話']);
});

test('時間到全部清掉並關閉，之後什麼都不能做', async (t) => {
  const { room, ctx, store, join, loginAs } = await createRoom(t);
  const admin = await loginAs(OWNER);
  const ryan = join();
  await ryan.say('Ryan', '嗨');
  await admin.emit({ type: 'announce', text: '公告' });

  await room.alarm(); // 還沒到時間（結束時間改晚了）
  assert.equal(ctx.storage.alarm, Date.parse(CLOSES_AT));
  assert.equal(room.announcement, '公告');

  t.mock.timers.setTime(Date.parse(CLOSES_AT));
  await room.alarm();
  assert.equal(store.size, 0);
  assert.deepEqual(ryan.last(), { type: 'room', open: false, messages: [], live: null, announcement: '' });
  await admin.emit({ type: 'announce', text: '還能發嗎' });
  assert.equal(admin.last().ok, false);
  assert.match((await room.command({ name: 'login', user: OWNER })).content, /結束/);
  assert.equal(store.size, 0);
});
