import { createRoomSocket } from './room-socket.js';
import { load, save } from './storage.js';

const MAX_SHOWN = 100;
const NAME_KEY = 'newyear-chat-name';
const CLIENT_KEY = 'newyear-chat-client';

const REJECTIONS = {
  slow: '說太快了，隔兩秒再送',
  busy: '訊息太多了，等一下再送',
  link: '不能傳網址',
  name: '這個暱稱不能用，換一個吧',
  muted: '你被管理員禁言了',
};

/**
 * 聊天室。連上伺服器之前什麼都不顯示，所以聊天室壞掉時，頁面和沒有聊天室一樣。
 * 公告和管理員改過的直播設定也從同一條連線送來，由 onRoom 接手。
 */
export function createChat(url, { onRoom }) {
  const $ = (id) => document.getElementById(id);
  const toggle = $('chat-button');
  const log = $('chat-log');
  const note = $('chat-note');
  const nameButton = $('chat-name');
  const input = $('chat-input');

  // 隨機代號，只有伺服器看得到，管理員禁言時用來認出同一個瀏覽器
  const client = load(CLIENT_KEY) || crypto.randomUUID();
  save(CLIENT_KEY, client);

  let enabled = false; // live.json 的開關
  let open = false; // 伺服器說聊天室有沒有開放
  let expanded = false;
  let unread = 0;
  let name = load(NAME_KEY);
  let notice = '';
  let sent = '';
  let atBottom = true;

  const socket = createRoomSocket(url, {
    onEvent: receive,
    onLost() {
      if (open) notify('連線中斷，重新連線中');
    },
  });

  function render() {
    document.documentElement.dataset.chat = !enabled || !open ? 'off' : expanded ? 'open' : 'closed';
    toggle.textContent = expanded ? '收起聊天室' : unread ? `聊天室 ${unread > 99 ? '99+' : unread}` : '聊天室';
    toggle.setAttribute('aria-expanded', String(expanded));
    nameButton.hidden = !name;
    nameButton.textContent = name;
    nameButton.setAttribute('aria-label', `改暱稱，目前是 ${name}`);
    input.placeholder = name ? '說點什麼' : '取個暱稱';
    input.setAttribute('aria-label', input.placeholder);
    input.maxLength = name ? 100 : 12;
    $('chat-submit').textContent = name ? '送出' : '加入';
    note.textContent = notice || (name ? '' : '有這個網址的人都看得到聊天內容');
  }

  function notify(text) {
    notice = text;
    render();
  }

  function append(message) {
    const line = document.createElement('p');
    const author = document.createElement('b');
    author.textContent = message.name;
    line.append(author, ' ', message.text);
    log.append(line);
    if (log.childElementCount > MAX_SHOWN) log.firstElementChild.remove();
  }

  // 停在最新訊息；往上翻舊訊息時不要拉回來
  const follow = () => {
    if (atBottom) log.scrollTop = log.scrollHeight;
  };

  function receive(event) {
    if (event.type === 'room') {
      open = event.open;
      const { scrollTop } = log;
      log.replaceChildren();
      event.messages.forEach(append);
      log.scrollTop = scrollTop;
      if (!event.messages.length) unread = 0;
      notify('');
      onRoom(event);
    } else if (event.type === 'message') {
      append(event);
      if (!expanded) {
        unread += 1;
        render();
      }
    } else if (event.type === 'rejected') {
      if (event.reason === 'name') name = '';
      else if (!input.value) input.value = sent;
      notify(REJECTIONS[event.reason] ?? '這則訊息送不出去');
    }
    follow();
  }

  toggle.addEventListener('click', () => {
    expanded = !expanded;
    unread = 0;
    atBottom = true;
    render();
  });

  nameButton.addEventListener('click', () => {
    input.value = name;
    name = '';
    notify('');
    input.focus();
  });

  $('chat-form').addEventListener('submit', (event) => {
    event.preventDefault();
    const value = input.value.trim().slice(0, input.maxLength);
    if (!value) return;
    if (!name) {
      name = value;
      save(NAME_KEY, name);
    } else {
      if (!socket.send({ name, text: value, client })) return;
      sent = value;
      atBottom = true;
    }
    input.value = '';
    notify('');
  });

  // iOS 收起鍵盤後，頁面可能停在被往上推的位置
  input.addEventListener('blur', () => scrollTo(0, 0));

  log.addEventListener('scroll', () => {
    atBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 40;
  });
  new ResizeObserver(follow).observe(log);

  render();

  return {
    setEnabled(value) {
      if (value === enabled) return;
      enabled = value;
      if (enabled) {
        socket.start();
      } else {
        socket.stop();
        open = false;
        onRoom({ live: null, announcement: '' });
      }
      render();
    },
  };
}
