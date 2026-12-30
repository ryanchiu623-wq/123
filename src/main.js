import '@fontsource/big-shoulders-display/latin-700';
import './style.css';
import { apiBase, inDiscord, roomUrl } from './api.js';
import { createChat } from './chat.js';
import { createClock } from './clock.js';
import { FINAL_SECONDS, TARGET_MS, getState, msToNextTick } from './countdown.js';
import { createFireworks } from './fireworks.js';
import { createPlayer, getLiveMode, parseVideoId, watchUrl } from './live.js';
import { mountTower } from './tower.js';

const RESYNC_MS = 5 * 60 * 1000;
const RETRY_MS = 15 * 1000;

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);

async function fetchTime() {
  if (!apiBase) throw new Error('API base URL not set');
  const res = await fetch(`${apiBase}/api/time`, {
    cache: 'no-store',
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()).now;
}

const clock = createClock({ fetchTime });

// ?preview=15 會從跨年前 15 秒開始，用來驗收動畫
const previewSeconds = Number(params.get('preview'));
const previewShift =
  params.has('preview') && Number.isFinite(previewSeconds)
    ? TARGET_MS - previewSeconds * 1000 - Date.now()
    : null;
const now = () => (previewShift === null ? clock.now() : Date.now() + previewShift);

const fireworks = createFireworks($('fireworks'));
const lightTower = mountTower($('tower'));
const player = createPlayer($('player'));
const timeFormat = new Intl.DateTimeFormat('zh-TW', {
  timeZone: 'Asia/Taipei',
  year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit',
  hourCycle: 'h23',
});

function setDigits(el, text) {
  if (el.dataset.value === text) return;
  el.dataset.value = text;
  // 每個數字固定寬度，跳秒時版面才不會晃動
  el.replaceChildren(
    ...[...text].map((char) => {
      const span = document.createElement('span');
      span.textContent = char;
      return span;
    }),
  );
}

let settings = {}; // live.json
let override = null; // 管理員在線上改的直播設定，優先於 live.json
let live = {};
let liveMode = 'off';
let liveKey = '';
let liveChoice;

function updateLive() {
  const source = override ?? settings;
  live = { ...source, id: parseVideoId(source.youtube) };
}

async function loadLive() {
  try {
    const res = await fetch('./live.json', { cache: 'no-store', signal: AbortSignal.timeout(5000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    settings = await res.json();
    updateLive();
  } catch (error) {
    // 沿用上次讀到的設定；直播出問題不能影響倒數
    console.error('live.json:', error);
  }
}

function renderLive(current) {
  // Discord 的 CSP 不允許嵌入 YouTube，在 Activity 內只放開啟 YouTube 的按鈕
  liveMode = getLiveMode(live, current, inDiscord ? 'closed' : liveChoice);
  const title = live.title || '直播';
  const key = [liveMode, live.id, title].join();
  if (key !== liveKey) {
    liveKey = key;
    document.documentElement.dataset.live = liveMode;
    $('live-button').textContent =
      liveMode === 'open' ? '隱藏直播' : inDiscord ? `在 YouTube 看${title}` : `看${title}`;
    if (liveMode === 'open') player.show(live.id, title);
    else player.hide();
  }
  if (liveMode === 'open' && current >= Date.parse(live.from)) player.nudge(live.id, title);
}

// 公告列的高度算進上方的安全區域，其他東西就會自動往下讓
new ResizeObserver(() => {
  document.documentElement.style.setProperty('--notice', `${Math.ceil($('notice').getBoundingClientRect().height)}px`);
}).observe($('notice'));

function applyRoom(room) {
  override = room.live;
  $('notice').textContent = room.announcement;
  $('notice').hidden = !room.announcement;
  updateLive();
  render();
}

let chat;

// 聊天室出錯只記錄下來，不能影響倒數
function updateChat() {
  try {
    if (settings.chat) chat ??= createChat(roomUrl, { onRoom: applyRoom });
    chat?.setEnabled(Boolean(settings.chat));
  } catch (error) {
    console.error('chat:', error);
  }
}

let phase = null;
let timer;

function render() {
  clearTimeout(timer);
  const current = now();
  const state = getState(current);

  if (state.phase !== phase) {
    phase = state.phase;
    document.body.dataset.phase = phase;
    $('heading').textContent = phase === 'celebrate' ? '新年快樂' : '距離 2027 年還有';
    if (phase === 'celebrate') {
      fireworks.start();
      $('announce').textContent = '2027 新年快樂';
    } else {
      fireworks.stop();
    }
  }

  if (phase === 'waiting') {
    for (const unit of ['days', 'hours', 'minutes', 'seconds']) {
      setDigits($(unit), String(state[unit]).padStart(2, '0'));
    }
    lightTower(0);
  } else if (phase === 'final') {
    setDigits($('big'), String(state.total));
    $('announce').textContent = String(state.total);
    lightTower(FINAL_SECONDS + 1 - state.total);
  } else {
    setDigits($('big'), '2027');
    lightTower(FINAL_SECONDS);
  }

  $('clock').textContent = timeFormat.format(current);
  renderLive(current);
  // 多等幾毫秒，避免計時器提早觸發而停在同一秒
  timer = setTimeout(render, msToNextTick(current) + 4);
}

let syncTimer;
async function sync() {
  clearTimeout(syncTimer);
  // 不等它，校時優先
  loadLive().then(() => {
    render();
    updateChat();
  });
  const ok = await clock.sync();
  $('sync').textContent =
    previewShift !== null ? '預覽模式'
    : ok ? '已與伺服器校時'
    : clock.isSynced() ? '沿用上次校時'
    : '使用裝置時間';
  render();
  clearTimeout(syncTimer);
  // 加入隨機間隔，避免所有人同時打 API
  syncTimer = setTimeout(sync, ok ? RESYNC_MS + Math.random() * 60000 : RETRY_MS);
}

async function connectDiscord() {
  const clientId = import.meta.env.VITE_DISCORD_CLIENT_ID;
  // SDK 需要 Discord 帶入的 frame_id，在一般瀏覽器建立會丟出錯誤
  if (!params.has('frame_id')) return;
  if (!clientId) return console.error('VITE_DISCORD_CLIENT_ID is not set');
  const { DiscordSDK } = await import('@discord/embedded-app-sdk');
  const sdk = new DiscordSDK(clientId);
  await sdk.ready();
  return sdk;
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    render();
    sync();
  }
});

const discord = connectDiscord().catch((error) => console.error('Discord SDK:', error));

$('live-button').addEventListener('click', async () => {
  if (!inDiscord) {
    liveChoice = liveMode === 'open' ? 'closed' : 'open';
    render();
    return;
  }
  const sdk = await discord;
  await sdk?.commands.openExternalLink({ url: watchUrl(live.id) });
});

render();
sync();
