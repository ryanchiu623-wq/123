import './admin.css';
import { roomUrl } from './api.js';
import { createPlayer, parseVideoId } from './live.js';
import { createRoomSocket } from './room-socket.js';
import { load, save } from './storage.js';

const TOKEN_KEY = 'newyear-admin';
const MAX_SHOWN = 100;
const TOAST_MS = 4000;
const TAIPEI_MS = 8 * 60 * 60 * 1000;

const DONE = {
  open: '聊天室已開啟',
  close: '聊天室已關閉',
  clear: '訊息已清空',
  delete: '已刪除這則訊息',
  mute: '已禁言，他的訊息也刪掉了',
  unmute: '已解除禁言',
  announce: '公告已更新',
  live: '直播設定已更新，開著的頁面都換過去了',
  remove: '已移除管理員',
};
const FAILED = {
  mute: '這則訊息已經不在了',
  live: '沒有儲存：網址要是單支 YouTube 影片，結束也要晚於開始',
};

const $ = (id) => document.getElementById(id);
const announceForm = $('announce');
const liveForm = $('live');
const messages = $('messages');
const player = createPlayer($('preview'));

// 時間一律用台灣時間顯示和解讀，不受管理員裝置的時區影響
const toInput = (time) => (time ? new Date(Date.parse(time) + TAIPEI_MS).toISOString().slice(0, 16) : '');
const fromInput = (value) => `${value}:00+08:00`;

function createButton(label, onClick, description = label) {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = label;
  button.setAttribute('aria-label', description);
  button.addEventListener('click', onClick);
  return button;
}

function createRow(tag, ...content) {
  const row = document.createElement(tag);
  const text = document.createElement('span');
  text.append(...content.filter((item) => !(item instanceof HTMLButtonElement)));
  row.append(text, ...content.filter((item) => item instanceof HTMLButtonElement));
  return row;
}

let toastTimer;
function toast(text, failed = false) {
  clearTimeout(toastTimer);
  $('toast').textContent = text;
  $('toast').classList.toggle('failed', failed);
  toastTimer = setTimeout(() => ($('toast').textContent = ''), TOAST_MS);
}

function act(type, detail) {
  if (!socket.send({ type, ...detail })) toast('還沒連上伺服器，等一下再試', true);
}

/* 登入：先用網址帶來的一次性代碼，不行再用這個瀏覽器記住的憑證 */

const code = new URLSearchParams(location.hash.slice(1)).get('login');
if (code) history.replaceState(null, '', location.pathname);
let keys = [code, load(TOKEN_KEY)].filter(Boolean);
// 在已經開著的頁面貼上登入連結時，瀏覽器不會自己重新載入
addEventListener('hashchange', () => location.reload());

function showLogin(note = '') {
  save(TOKEN_KEY, '');
  socket.stop();
  $('login-note').textContent = note;
  document.body.dataset.state = 'login';
}

function receiveAdmin(event) {
  if (!event.name) {
    const [failed] = keys;
    keys = keys.slice(1);
    if (keys.length) return socket.send({ type: 'login', key: keys[0] });
    return showLogin(
      failed === code ? '這個登入連結已經用過或過期了，請再拿一個新的。' : '登入已經失效，請重新登入。',
    );
  }

  if (event.token) {
    keys = [event.token];
    save(TOKEN_KEY, event.token);
  }
  document.body.dataset.state = 'ready';
  setStatus(event.name);
  showMuted(event.muted);
  showFriends(event);
}

/* 畫面 */

let adminName = '';
function setStatus(name, online = true) {
  adminName = name;
  $('who').textContent = online ? name : '連線中斷，重新連線中…';
}

let room = null;
let fileSettings = {};
let liveEdited = false;

// 停在最新訊息；往上翻舊訊息時不要拉回來
const isAtBottom = () => messages.scrollHeight - messages.scrollTop - messages.clientHeight < 40;

function showMessage({ id, name, text }) {
  const author = document.createElement('b');
  author.textContent = name;
  const stick = isAtBottom();
  messages.append(
    createRow(
      'li',
      author,
      ` ${text}`,
      createButton('刪除', () => act('delete', { id }), `刪除 ${name} 的訊息`),
      createButton('禁言', () => act('mute', { id }), `禁言 ${name}`),
    ),
  );
  if (messages.childElementCount > MAX_SHOWN) messages.firstElementChild.remove();
  if (stick) messages.scrollTop = messages.scrollHeight;
}

function showRoom(event) {
  room = event;
  const stick = isAtBottom();
  const { scrollTop } = messages;
  messages.replaceChildren();
  messages.dataset.empty = room.open ? '還沒有訊息' : '聊天室關閉中，大家看不到也不能說話。訊息還留著，重新開啟就會回來。';
  room.messages.forEach(showMessage);
  messages.scrollTop = stick ? messages.scrollHeight : scrollTop;

  document.body.classList.toggle('closed', !room.open);
  $('chat-state').textContent = room.open ? '開放中' : '已關閉';
  $('toggle-chat').textContent = room.open ? '關閉聊天室' : '開啟聊天室';
  $('announce-state').textContent = room.announcement ? `正在顯示：${room.announcement}` : '目前沒有公告。';
  $('withdraw').disabled = !room.announcement;
  $('restore').disabled = !room.live;
  if (!liveEdited) fillLive();
}

function showMuted(muted) {
  $('muted-block').hidden = !muted.length;
  $('muted').replaceChildren(
    ...muted.map(({ id, name }) =>
      createRow('li', name, createButton('解除', () => act('unmute', { id }), `解除 ${name} 的禁言`)),
    ),
  );
}

function showFriends({ owner, friends }) {
  $('friends').replaceChildren(
    ...friends.map(({ id, name }) =>
      createRow('li', name, ...(owner ? [createButton('移除', () => act('remove', { id }), `移除管理員 ${name}`)] : [])),
    ),
  );
  $('friends-hint').textContent = owner
    ? `${friends.length ? '' : '目前只有你。'}要加朋友，在 Discord 輸入 /newyear-admin add 再選他。`
    : '只有活動的擁有者可以新增或移除管理員。';
}

function fillLive() {
  const { youtube = '', title = '', from, until } = room?.live ?? fileSettings;
  const fields = liveForm.elements;
  fields.youtube.value = youtube;
  fields.title.value = title;
  fields.from.value = toInput(from);
  fields.until.value = toInput(until);
  liveEdited = false;
  player.hide();
  $('live-hint').textContent = room?.live ? '目前用的是管理員改過的設定。' : '目前用的是預設設定。';
}

/* 操作 */

$('toggle-chat').addEventListener('click', () => act(room.open ? 'close' : 'open'));
$('clear').addEventListener('click', () => {
  if (confirm('清空所有訊息？清掉就救不回來了。')) act('clear');
});

announceForm.addEventListener('submit', (event) => {
  event.preventDefault();
  act('announce', { text: announceForm.elements.text.value });
});
$('withdraw').addEventListener('click', () => act('announce', { text: '' }));

let previewId = null;
liveForm.addEventListener('input', ({ target }) => {
  liveEdited = true;
  if (target.name !== 'youtube') return;
  // 直接試播：這裡播得出來，倒數頁就播得出來
  const id = parseVideoId(target.value);
  if (!id) player.hide();
  else if (id !== previewId || !$('preview').firstChild) player.show(id, '試播');
  previewId = id;
  $('live-hint').textContent = id
    ? '下面播得出來，倒數頁就播得出來。'
    : target.value
      ? '這不是單支 YouTube 影片的網址，頻道網址不行。'
      : '留空就不放直播。';
});
liveForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const { youtube, title, from, until } = liveForm.elements;
  act('live', {
    live: { youtube: youtube.value, title: title.value, from: fromInput(from.value), until: fromInput(until.value) },
  });
});
$('restore').addEventListener('click', () => act('live', { live: null }));

$('logout').addEventListener('click', () => {
  socket.send({ type: 'logout', key: keys[0] });
  showLogin();
});

function receiveResult({ action, ok }) {
  toast(ok ? DONE[action] : (FAILED[action] ?? '沒有成功，重新整理後再試一次'), !ok);
  if (!ok) return;
  if (action === 'announce') announceForm.reset();
  if (action === 'live') fillLive();
}

const socket = createRoomSocket(roomUrl, {
  onOpen: () => socket.send({ type: 'login', key: keys[0] }),
  onLost: () => setStatus(adminName, false),
  onEvent(event) {
    if (event.type === 'room') showRoom(event);
    else if (event.type === 'message') showMessage(event);
    else if (event.type === 'admin') receiveAdmin(event);
    else if (event.type === 'result') receiveResult(event);
  },
});

if (keys.length) socket.start();
else showLogin();

try {
  fileSettings = await (await fetch('./live.json', { cache: 'no-store' })).json();
  if (room && !liveEdited) fillLive();
} catch (error) {
  console.error('live.json:', error);
}
