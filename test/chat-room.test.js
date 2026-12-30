import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ChatRoom, readMessage } from '../src/chat-room.js';

globalThis.WebSocketRequestResponsePair = class {};

const NOW = Date.parse('2026-12-31T23:59:00+08:00');
const say = (name, text) => JSON.stringify({ name, text });

/** 用假的儲存空間與連線模擬 Durable Object 的執行環境。 */
async function createRoom(t, { closesAt = '2027-01-01T12:00:00+08:00', store = new Map() } = {}) {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: NOW });
  const sockets = [];
  let ready;
  const ctx = {
    setWebSocketAutoResponse() {},
    blockConcurrencyWhile: (load) => (ready = load()),
    getWebSockets: () => sockets,
    storage: {
      alarm: null,
      get: async (key) => structuredClone(store.get(key)),
      put: async (key, value) => {
        for (const [k, v] of typeof key === 'string' ? [[key, value]] : Object.entries(key)) store.set(k, structuredClone(v));
      },
      deleteAll: async () => store.clear(),
      setAlarm: async (time) => (ctx.storage.alarm = time),
    },
  };
  const room = new ChatRoom(ctx, { CHAT_CLOSES_AT: closesAt });
  await ready;
  const join = () => {
    let attachment;
    const socket = {
      events: [],
      send: (data) => socket.events.push(JSON.parse(data)),
      serializeAttachment: (value) => (attachment = value),
      deserializeAttachment: () => attachment,
    };
    sockets.push(socket);
    return socket;
  };
  return { room, ctx, store, sockets, join };
}

test('訊息送給所有人，包含自己；斷線中的連線不影響其他人', async (t) => {
  const { room, sockets, join } = await createRoom(t);
  const ryan = join();
  sockets.push({ send: () => { throw new TypeError('closed'); } });
  const friend = join();
  room.webSocketMessage(ryan, say(' Ryan ', '新年\n快樂 👨‍👩‍👧'));
  const expected = [{ type: 'message', name: 'Ryan', text: '新年 快樂 👨‍👩‍👧' }];
  assert.deepEqual(ryan.events, expected);
  assert.deepEqual(friend.events, expected);
});

test('不收的訊息只告訴本人原因', async (t) => {
  const { room, join } = await createRoom(t);
  const ryan = join();
  const friend = join();
  const attempts = [
    ['不是 JSON', 'invalid'],
    [say('Ryan', '   '), 'invalid'],
    [say('Ryan', '哈'.repeat(101)), 'invalid'],
    [new ArrayBuffer(4), 'invalid'],
    [say('', '嗨'), 'name'],
    [say('一二三四五六七八九十一二三', '嗨'), 'name'],
    [say('discord.gg', '嗨'), 'name'],
    [say('Ryan', '看這個 https://evil.example/x'), 'link'],
    [say('Ryan', 'discord.gg/abc'), 'link'],
    [say('Ryan', 'ｗｗｗ．ｅｖｉｌ．ｃｏｍ'), 'link'],
  ];
  for (const [data, reason] of attempts) {
    room.webSocketMessage(ryan, data);
    assert.deepEqual(ryan.events.at(-1), { type: 'rejected', reason }, String(data));
  }
  assert.deepEqual(friend.events, []);
});

test('倒數時常打的字不會被當成網址', () => {
  for (const text of ['5.4.3.2.1 新年快樂', '10...9...8', '等等…ok…好', '現在 23:59.30', '3.14', '台北101.好美']) {
    assert.equal(readMessage(say('Ryan', text)).text, text.normalize());
  }
});

test('同一個人兩秒一則，不影響別人', async (t) => {
  const { room, join } = await createRoom(t);
  const ryan = join();
  const friend = join();
  room.webSocketMessage(ryan, say('Ryan', '1'));
  room.webSocketMessage(ryan, say('Ryan', '2'));
  assert.deepEqual(ryan.events.at(-1), { type: 'rejected', reason: 'slow' });
  room.webSocketMessage(friend, say('小明', '3'));
  assert.equal(ryan.events.at(-1).text, '3');
  t.mock.timers.tick(2000);
  room.webSocketMessage(ryan, say('Ryan', '4'));
  assert.equal(friend.events.at(-1).text, '4');
});

test('洗版時整間聊天室有上限，額度會補回來', async (t) => {
  const { room, join } = await createRoom(t);
  const watcher = join();
  for (let i = 0; i < 60; i++) room.webSocketMessage(join(), say('路人', '洗版'));
  assert.equal(watcher.events.length, 40);
  t.mock.timers.tick(1000);
  for (let i = 0; i < 60; i++) room.webSocketMessage(join(), say('路人', '洗版'));
  assert.equal(watcher.events.length, 45);
});

test('只保留最近 50 則，休眠後重新啟動還在', async (t) => {
  const { room, store, join } = await createRoom(t);
  for (let i = 1; i <= 60; i++) {
    t.mock.timers.tick(1000);
    room.webSocketMessage(join(), say('Ryan', String(i)));
  }
  t.mock.timers.tick(2000);
  t.mock.timers.reset();
  const { room: restarted } = await createRoom(t, { store });
  const { messages } = restarted.roomEvent();
  assert.equal(messages.length, 50);
  assert.deepEqual(messages.at(-1), { name: 'Ryan', text: '60' });
});

test('清空、關閉、開啟：頁面立刻收到，重新啟動後仍然有效', async (t) => {
  const { room, store, join } = await createRoom(t);
  const ryan = join();
  room.webSocketMessage(ryan, say('Ryan', '嗨'));
  assert.deepEqual(await (await room.moderate('clear')).json(), { open: true });
  assert.deepEqual(ryan.events.at(-1), { type: 'room', open: true, messages: [] });

  assert.deepEqual(await (await room.moderate('close')).json(), { open: false });
  assert.deepEqual(ryan.events.at(-1), { type: 'room', open: false, messages: [] });
  room.webSocketMessage(join(), say('Ryan', '還能說話嗎'));
  assert.deepEqual(ryan.events.at(-1), { type: 'room', open: false, messages: [] });

  t.mock.timers.reset();
  const { room: restarted } = await createRoom(t, { store });
  assert.equal(restarted.isOpen(), false);
  await restarted.moderate('open');
  assert.equal(restarted.isOpen(), true);
});

test('時間到自動清空並關閉，之後也開不起來', async (t) => {
  const { room, ctx, store, join } = await createRoom(t);
  const ryan = join();
  room.webSocketMessage(ryan, say('Ryan', '嗨'));
  t.mock.timers.tick(2000);
  assert.equal(store.get('messages').length, 1);

  await room.alarm(); // 還沒到時間（結束時間改晚了）
  assert.equal(ctx.storage.alarm, Date.parse('2027-01-01T12:00:00+08:00'));
  assert.equal(store.get('messages').length, 1);

  t.mock.timers.setTime(Date.parse('2027-01-01T12:00:00+08:00'));
  await room.alarm();
  assert.equal(store.size, 0);
  assert.deepEqual(ryan.events.at(-1), { type: 'room', open: false, messages: [] });
  assert.deepEqual(await (await room.moderate('open')).json(), { open: false });
});
