import { ChatRoom } from './chat-room.js';

export { ChatRoom };

const PING = 1;
const APPLICATION_COMMAND = 2;
const MESSAGE_COMPONENT = 3;
const CHANNEL_MESSAGE = 4;
const LAUNCH_ACTIVITY = 12;
const EPHEMERAL = 64;
const LAUNCH_BUTTON_ID = 'launch-newyear';
const ACTIVITY_ORIGIN = /^https:\/\/\d+\.discordsays\.com$/;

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

const isAllowedOrigin = (origin, env) =>
  (env.ALLOWED_ORIGINS ?? '').split(',').some((item) => item.trim() === origin);

function corsHeaders(request, env) {
  const origin = request.headers.get('Origin');
  return {
    Vary: 'Origin',
    ...(origin && isAllowedOrigin(origin, env) && { 'Access-Control-Allow-Origin': origin }),
  };
}

const chatRoom = (env) => env.CHAT_ROOM.getByName('newyear', { locationHint: 'apac-ne' });

function joinChat(request, env) {
  if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
    return json({ error: 'websocket required' }, 426, { Upgrade: 'websocket' });
  }
  // 擋掉其他網站借用聊天室。沒有 Origin 的不是瀏覽器，擋了也沒意義
  const origin = request.headers.get('Origin');
  if (origin && !isAllowedOrigin(origin, env) && !ACTIVITY_ORIGIN.test(origin)) {
    return json({ error: 'origin not allowed' }, 403);
  }
  return chatRoom(env).fetch(request);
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

const privateReply = (data) =>
  json({ type: CHANNEL_MESSAGE, data: { ...data, flags: EPHEMERAL, allowed_mentions: { parse: [] } } });

const person = ({ id, username, global_name }) => ({ id, name: global_name ?? username });

// 誰能做什麼由房間判斷，這裡只負責轉交已經驗過簽章的指令
async function runCommand(interaction, env, name, target) {
  const { user } = interaction.member ?? interaction;
  const res = await chatRoom(env).fetch('https://chat/command', {
    method: 'POST',
    body: JSON.stringify({ name, user: person(user), target: target && person(target) }),
  });
  return privateReply(await res.json());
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
  if (interaction.type === APPLICATION_COMMAND && interaction.data?.name === 'newyear-chat') {
    return runCommand(interaction, env, interaction.data.options[0].value);
  }
  if (interaction.type === APPLICATION_COMMAND && interaction.data?.name === 'newyear-admin') {
    const [{ name, options }] = interaction.data.options;
    return runCommand(interaction, env, name, interaction.data.resolved?.users[options?.[0]?.value]);
  }
  if (interaction.type === MESSAGE_COMPONENT && interaction.data?.custom_id === LAUNCH_BUTTON_ID) {
    return json({ type: LAUNCH_ACTIVITY });
  }
  return privateReply({ content: '不支援這個指令。' });
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);

    // Discord 代理轉送時會去掉 /api 前綴，所以 /time、/chat 也接受
    if (pathname === '/api/time' || pathname === '/time') {
      const cors = corsHeaders(request, env);
      if (request.method === 'OPTIONS') {
        return new Response(null, { status: 204, headers: { ...cors, 'Access-Control-Allow-Methods': 'GET' } });
      }
      if (request.method !== 'GET') return json({ error: 'method not allowed' }, 405, { Allow: 'GET, OPTIONS' });
      return json({ now: Date.now() }, 200, cors);
    }

    if (pathname === '/api/chat' || pathname === '/chat') return joinChat(request, env);

    if (pathname === '/interactions') {
      if (request.method !== 'POST') return json({ error: 'method not allowed' }, 405, { Allow: 'POST' });
      return handleInteraction(request, env);
    }

    if (pathname === '/health') return json({ status: 'ok' });

    return json({ error: 'not found' }, 404);
  },
};
