const PING_MS = 30 * 1000;
const PONG_TIMEOUT_MS = 5 * 1000;
const MAX_RETRY_MS = 60 * 1000;
const MAX_SHOWN = 100;
const NAME_KEY = 'newyear-chat-name';

const REJECTIONS = {
  slow: '說太快了，隔兩秒再送',
  busy: '訊息太多了，等一下再送',
  link: '不能傳網址',
  name: '這個暱稱不能用，換一個吧',
};

// 無痕模式或 Discord 內可能不能用 localStorage，頂多下次要重新取暱稱
function loadName() {
  try {
    return localStorage.getItem(NAME_KEY) ?? '';
  } catch {
    return '';
  }
}

function saveName(name) {
  try {
    localStorage.setItem(NAME_KEY, name);
  } catch {
    // 同上
  }
}

/** 聊天室。連上伺服器之前什麼都不顯示，所以聊天室壞掉時，頁面和沒有聊天室一樣。 */
export function createChat(url) {
  const $ = (id) => document.getElementById(id);
  const toggle = $('chat-button');
  const log = $('chat-log');
  const note = $('chat-note');
  const nameButton = $('chat-name');
  const input = $('chat-input');

  let enabled = false; // live.json 的開關
  let open = false; // 伺服器說聊天室有沒有開放
  let expanded = false;
  let unread = 0;
  let name = loadName();
  let notice = '';
  let sent = '';
  let atBottom = true;

  let socket = null;
  let heard = false;
  let attempts = 0;
  let retryTimer;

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
      log.replaceChildren();
      event.messages.forEach(append);
      if (!event.messages.length) unread = 0;
      notify('');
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

  function connect() {
    clearTimeout(retryTimer);
    if (!enabled || socket) return;
    const current = new WebSocket(url);
    socket = current;
    current.addEventListener('message', ({ data }) => {
      if (current !== socket) return;
      heard = true;
      if (data === 'pong') attempts = 0;
      else receive(JSON.parse(data));
    });
    current.addEventListener('close', () => {
      if (current === socket) reconnect();
    });
  }

  function reconnect() {
    socket = null;
    // 每次失敗就等久一點，免得斷線時大家不停重連，用光 Worker 的免費額度
    const wait = Math.min(MAX_RETRY_MS, 2000 * 2 ** attempts) * (0.5 + Math.random() / 2);
    attempts += 1;
    retryTimer = setTimeout(connect, wait);
    if (open) notify('連線中斷，重新連線中');
  }

  // 手機切到背景再回來時，連線常常已經斷了但瀏覽器不知道
  function checkConnection() {
    const current = socket;
    if (current?.readyState !== WebSocket.OPEN) return;
    heard = false;
    current.send('ping');
    setTimeout(() => {
      if (current !== socket || heard) return;
      reconnect();
      current.close();
    }, PONG_TIMEOUT_MS);
  }

  setInterval(checkConnection, PING_MS);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    if (socket) checkConnection();
    else connect();
  });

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
      saveName(name);
    } else {
      if (socket?.readyState !== WebSocket.OPEN) return;
      sent = value;
      socket.send(JSON.stringify({ name, text: value }));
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
        connect();
      } else {
        clearTimeout(retryTimer);
        const current = socket;
        socket = null;
        open = false;
        current?.close();
      }
      render();
    },
  };
}
