import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { test } from 'node:test';
import worker from '../src/worker.js';

const ORIGIN = 'https://ryanchiu623-wq.github.io';
const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const roomRequests = [];
const env = {
  ALLOWED_ORIGINS: ORIGIN,
  CHAT_ROOM: {
    getByName: () => ({
      async fetch(request, init) {
        roomRequests.push(init ? JSON.parse(init.body) : request.url);
        return Response.json({ content: '房間的回覆' });
      },
    }),
  },
  DISCORD_PUBLIC_KEY: Buffer.from(publicKey.export({ format: 'jwk' }).x, 'base64url').toString('hex'),
};

const call = (path, init) => worker.fetch(new Request(`https://worker.test${path}`, init), env);

function interact(payload, { sentBody, headers } = {}) {
  const body = JSON.stringify(payload);
  const timestamp = '1798000000';
  return call('/interactions', {
    method: 'POST',
    body: sentBody ?? body,
    headers: headers ?? {
      'X-Signature-Timestamp': timestamp,
      'X-Signature-Ed25519': sign(null, Buffer.from(timestamp + body), privateKey).toString('hex'),
    },
  });
}

test('/api/time 回傳毫秒時間，CORS 只開放指定來源', async () => {
  for (const path of ['/api/time', '/time']) {
    const res = await call(path, { headers: { Origin: ORIGIN } });
    assert.match(res.headers.get('content-type'), /application\/json/);
    assert.equal(res.headers.get('access-control-allow-origin'), ORIGIN);
    assert.ok(Math.abs((await res.json()).now - Date.now()) < 1000);
  }
  const other = await call('/api/time', { headers: { Origin: 'https://evil.example' } });
  assert.equal(other.headers.get('access-control-allow-origin'), null);
});

test('/health 不洩漏設定', async () => {
  assert.deepEqual(await (await call('/health')).json(), { status: 'ok' });
});

test('簽章正確：PING 與 /newyear', async () => {
  assert.deepEqual(await (await interact({ type: 1 })).json(), { type: 1 });
  const res = await interact({ type: 2, data: { name: 'newyear' } });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { type: 12 });
});

test('簽章錯誤、缺少或內容被竄改都回 401', async () => {
  const attempts = [
    { headers: {} },
    { headers: { 'X-Signature-Timestamp': '1', 'X-Signature-Ed25519': 'zz' } },
    { headers: { 'X-Signature-Timestamp': '1', 'X-Signature-Ed25519': '00'.repeat(64) } },
    { sentBody: '{"type":2}' },
  ];
  for (const attempt of attempts) assert.equal((await interact({ type: 1 }, attempt)).status, 401);
});

test('未知路徑與錯誤方法', async () => {
  assert.equal((await call('/nope')).status, 404);
  assert.equal((await call('/interactions')).status, 405);
});

test('/newyear-button 貼出公開按鈕，按下後開啟 Activity', async () => {
  const posted = await (await interact({ type: 2, data: { name: 'newyear-button' } })).json();
  assert.equal(posted.type, 4);
  assert.equal(posted.data.flags, undefined);
  const button = posted.data.components[0].components[0];
  const pressed = await interact({ type: 3, data: { custom_id: button.custom_id, component_type: 2 } });
  assert.deepEqual(await pressed.json(), { type: 12 });
});

test('不認得的按鈕不會開啟 Activity', async () => {
  const res = await interact({ type: 3, data: { custom_id: 'other', component_type: 2 } });
  assert.equal((await res.json()).type, 4);
});

test('聊天室只接受允許來源的 WebSocket 連線', async () => {
  const join = (path, headers) => call(path, { headers });
  const upgrade = { Upgrade: 'websocket' };
  assert.equal((await join('/api/chat', { Origin: ORIGIN })).status, 426);
  assert.equal((await join('/api/chat', { ...upgrade, Origin: 'https://evil.example' })).status, 403);
  assert.equal((await join('/chat', { ...upgrade, Origin: 'https://123.discordsays.com.evil.example' })).status, 403);
  assert.equal(roomRequests.length, 0);
  assert.equal((await join('/api/chat', { ...upgrade, Origin: ORIGIN })).status, 200);
  assert.equal((await join('/chat', { ...upgrade, Origin: 'https://1585672159295053857.discordsays.com' })).status, 200);
  assert.equal(roomRequests.length, 2);
});

test('管理指令連同驗過的身分轉給房間，回覆只有本人看得到', async () => {
  const run = async (data, who) => {
    roomRequests.length = 0;
    const { type, data: reply } = await (await interact({ type: 2, data, ...who })).json();
    assert.deepEqual([type, reply], [4, { content: '房間的回覆', flags: 64, allowed_mentions: { parse: [] } }]);
    return roomRequests[0];
  };
  const ryan = { id: '111', username: 'ryan', global_name: 'Ryan' };
  const ming = { id: '222', username: 'ming', global_name: null };
  const user = { id: '111', name: 'Ryan' };

  assert.deepEqual(
    await run({ name: 'newyear-chat', options: [{ name: 'action', value: 'close' }] }, { member: { user: ryan } }),
    { name: 'close', user },
  );
  // 在私訊裡用指令時沒有 member
  assert.deepEqual(
    await run({ name: 'newyear-admin', options: [{ type: 1, name: 'login', options: [] }] }, { user: ryan }),
    { name: 'login', user },
  );
  assert.deepEqual(
    await run(
      {
        name: 'newyear-admin',
        options: [{ type: 1, name: 'add', options: [{ type: 6, name: 'user', value: '222' }] }],
        resolved: { users: { 222: ming } },
      },
      { member: { user: ryan } },
    ),
    { name: 'add', user, target: { id: '222', name: 'ming' } },
  );
});
