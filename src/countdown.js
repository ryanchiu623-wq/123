// 2027-01-01 00:00:00 Asia/Taipei
export const TARGET_MS = Date.UTC(2026, 11, 31, 16, 0, 0);
export const FINAL_SECONDS = 10;

/** 依校正後的時間算出目前畫面狀態。秒數無條件進位，所以歸零的瞬間正好是 00:00:00。 */
export function getState(nowMs, targetMs = TARGET_MS) {
  const remainingMs = targetMs - nowMs;
  const total = Math.max(0, Math.ceil(remainingMs / 1000));
  return {
    phase: total === 0 ? 'celebrate' : total <= FINAL_SECONDS ? 'final' : 'waiting',
    total,
    days: Math.floor(total / 86400),
    hours: Math.floor(total / 3600) % 24,
    minutes: Math.floor(total / 60) % 60,
    seconds: total % 60,
  };
}

/** 距離下一次秒數改變還有幾毫秒（1–1000）。 */
export function msToNextTick(nowMs) {
  return 1000 - (((nowMs % 1000) + 1000) % 1000);
}
