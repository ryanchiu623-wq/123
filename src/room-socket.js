const PING_MS = 30 * 1000;
const PONG_TIMEOUT_MS = 5 * 1000;
const MAX_RETRY_MS = 60 * 1000;

/** 連到活動共用的房間並保持連線，斷線會自己重連。onOpen 在每次連上時呼叫。 */
export function createRoomSocket(url, { onOpen, onEvent, onLost }) {
  let enabled = false;
  let socket = null;
  let heard = false;
  let attempts = 0;
  let retryTimer;

  function connect() {
    clearTimeout(retryTimer);
    if (!enabled || socket) return;
    const current = new WebSocket(url);
    socket = current;
    current.addEventListener('open', () => {
      if (current === socket) onOpen?.();
    });
    current.addEventListener('message', ({ data }) => {
      if (current !== socket) return;
      heard = true;
      if (data === 'pong') attempts = 0;
      else onEvent(JSON.parse(data));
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
    onLost();
  }

  // 手機切到背景再回來時，連線常常已經斷了但瀏覽器不知道
  function check() {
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

  setInterval(check, PING_MS);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    if (socket) check();
    else connect();
  });

  return {
    start() {
      enabled = true;
      connect();
    },
    stop() {
      enabled = false;
      clearTimeout(retryTimer);
      const current = socket;
      socket = null;
      current?.close();
    },
    /** 回傳有沒有送出去。 */
    send(event) {
      if (socket?.readyState !== WebSocket.OPEN) return false;
      socket.send(JSON.stringify(event));
      return true;
    },
  };
}
