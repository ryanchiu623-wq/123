const YOUTUBE = 'https://www.youtube.com';
const VIDEO_ID = /^[\w-]{11}$/;
const RETRY_MS = 60 * 1000;

/** 從 YouTube 影片、直播或分享網址取出影片 ID。頻道網址不行：頻道直播的嵌入實測播不出來。 */
export function parseVideoId(input) {
  let url;
  try {
    url = new URL(String(input ?? '').trim());
  } catch {
    return null;
  }
  const host = url.hostname.replace(/^(www|m)\./, '');
  const [first, second] = url.pathname.split('/').filter(Boolean);
  let id = null;
  if (host === 'youtu.be') id = first;
  else if (host === 'youtube.com') id = first === 'live' ? second : url.searchParams.get('v');
  return VIDEO_ID.test(id ?? '') ? id : null;
}

export const watchUrl = (id) => `${YOUTUBE}/watch?v=${id}`;

/** off：不顯示；closed：只有按鈕；open：播放器展開。choice 是觀眾自己按過的結果，優先於時間。 */
export function getLiveMode({ id, from, until }, nowMs, choice) {
  if (!id || nowMs >= Date.parse(until)) return 'off';
  return choice ?? (nowMs >= Date.parse(from) ? 'open' : 'closed');
}

export function createPlayer(mount) {
  let frame = null;
  let waiting = false;
  let loadedAt = 0;

  function show(id, title) {
    const params = new URLSearchParams({
      autoplay: 1,
      mute: 1, // 預設靜音，想聽聲音的人自己開
      playsinline: 1,
      rel: 0,
      enablejsapi: 1,
      origin: location.origin,
    });
    frame = document.createElement('iframe');
    frame.title = title;
    frame.allow = 'autoplay; encrypted-media; fullscreen; picture-in-picture';
    frame.referrerPolicy = 'strict-origin-when-cross-origin'; // 沒有 Referer 時 YouTube 會拒絕播放
    frame.src = `${YOUTUBE}/embed/${id}?${params}`;
    // 請播放器回報狀態，nudge 才知道有沒有真的開始播
    frame.addEventListener('load', ({ target }) =>
      target.contentWindow?.postMessage(JSON.stringify({ event: 'listening' }), YOUTUBE),
    );
    waiting = false;
    loadedAt = performance.now();
    mount.replaceChildren(frame);
  }

  addEventListener('message', ({ source, origin, data }) => {
    if (!frame || origin !== YOUTUBE || source !== frame.contentWindow) return;
    let message;
    try {
      message = JSON.parse(data);
    } catch {
      return;
    }
    const state = message.info?.playerState; // -1 未開始、5 待播，0–3 都代表播過了
    if (message.event === 'onError' || state === -1 || state === 5) waiting = true;
    else if (state >= 0) waiting = false;
  });

  return {
    show,
    hide() {
      frame = null;
      mount.replaceChildren();
    },
    /** 直播晚開播或卡在等待畫面時重新載入；沒收到「未開始」的回報就不動它。 */
    nudge(id, title) {
      if (waiting && performance.now() - loadedAt > RETRY_MS) show(id, title);
    },
  };
}
