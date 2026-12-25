const PING = 1;
const APPLICATION_COMMAND = 2;
const MESSAGE_COMPONENT = 3;
const CHANNEL_MESSAGE = 4;
const LAUNCH_ACTIVITY = 12;
const EPHEMERAL = 64;
const LAUNCH_BUTTON_ID = 'launch-newyear';

// 可以釘選的公開訊息，按鈕沒有期限
const launchButtonMessage = {
  content: '**2027 跨年倒數**\n按下按鈕，一起倒數到台灣時間 2027 年 1 月 1 日 00:00。',
  components: [
    {
      type: 1,
      components: [{ type: 2, style: 1, label: '開啟跨年倒數', custom_id: LAUNCH_BUTTON_ID }],
    },
  ],
};

const json = (body, status = 200, headers = {}) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'no-store', ...headers } });

function corsHeaders(request, env) {
  const origin = request.headers.get('Origin');
  const allowed = (env.ALLOWED_ORIGINS ?? '').split(',').map((item) => item.trim());
  return {
    Vary: 'Origin',
    ...(origin && allowed.includes(origin) && { 'Access-Control-Allow-Origin': origin }),
  };
}

function hexToBytes(hex, length) {
  if (!hex || hex.length !== length * 2 || /[^0-9a-f]/i.test(hex)) return null;
  return Uint8Array.from(hex.match(/../g), (pair) => parseInt(pair, 16));
}

async function verifySignature(request, body, publicKeyHex) {
  const signature = hexToBytes(request.headers.get('X-Signature-Ed25519'), 64);
  const timestamp = request.headers.get('X-Signature-Timestamp');
  const publicKey = hexToBytes(publicKeyHex, 32);
  if (!signature || !timestamp || !publicKey) return false;
  const key = await crypto.subtle.importKey('raw', publicKey, { name: 'Ed25519' }, false, ['verify']);
  return crypto.subtle.verify('Ed25519', key, signature, new TextEncoder().encode(timestamp + body));
}

async function handleInteraction(request, env) {
  if (!env.DISCORD_PUBLIC_KEY) {
    console.error('DISCORD_PUBLIC_KEY is not set');
    return json({ error: 'server not configured' }, 500);
  }

  // 簽章是針對原始內容計算的，必須先驗證再解析 JSON
  const body = await request.text();
  if (!(await verifySignature(request, body, env.DISCORD_PUBLIC_KEY.trim()))) {
    return json({ error: 'invalid request signature' }, 401);
  }

  const interaction = JSON.parse(body);
  if (interaction.type === PING) return json({ type: PING });
  if (interaction.type === APPLICATION_COMMAND && interaction.data?.name === 'newyear') {
    return json({ type: LAUNCH_ACTIVITY });
  }
  if (interaction.type === APPLICATION_COMMAND && interaction.data?.name === 'newyear-button') {
    return json({ type: CHANNEL_MESSAGE, data: launchButtonMessage });
  }
  if (interaction.type === MESSAGE_COMPONENT && interaction.data?.custom_id === LAUNCH_BUTTON_ID) {
    return json({ type: LAUNCH_ACTIVITY });
  }
  return json({ type: CHANNEL_MESSAGE, data: { content: '不支援這個指令。', flags: EPHEMERAL } });
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);

    // Discord 代理轉送時可能去掉 /api 前綴，所以 /time 也接受
    if (pathname === '/api/time' || pathname === '/time') {
      const cors = corsHeaders(request, env);
      if (request.method === 'OPTIONS') {
        return new Response(null, { status: 204, headers: { ...cors, 'Access-Control-Allow-Methods': 'GET' } });
      }
      if (request.method !== 'GET') return json({ error: 'method not allowed' }, 405, { Allow: 'GET, OPTIONS' });
      return json({ now: Date.now() }, 200, cors);
    }

    if (pathname === '/interactions') {
      if (request.method !== 'POST') return json({ error: 'method not allowed' }, 405, { Allow: 'POST' });
      return handleInteraction(request, env);
    }

    if (pathname === '/health') return json({ status: 'ok' });

    return json({ error: 'not found' }, 404);
  },
};
