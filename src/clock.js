/**
 * 以伺服器時間為準的時鐘。
 * 校時後用 performance.now() 推進，使用者中途改系統時間也不受影響；尚未校時則用裝置時間。
 */
export function createClock({
  fetchTime,
  perfNow = () => performance.now(),
  dateNow = () => Date.now(),
  samples = 3,
}) {
  let base = null; // 伺服器時間 − perfNow
  let pending = null;

  async function run() {
    let best = null;
    for (let i = 0; i < samples; i++) {
      try {
        const start = perfNow();
        const serverMs = await fetchTime();
        const end = perfNow();
        if (!Number.isFinite(serverMs)) throw new Error('invalid server time');
        const rtt = end - start;
        // 假設來回延遲對稱；往返最短的樣本誤差上限最小。
        if (!best || rtt < best.rtt) best = { rtt, base: serverMs + rtt / 2 - end };
      } catch {
        // 單次失敗就看其他樣本
      }
    }
    if (best) base = best.base;
    return best !== null;
  }

  return {
    now: () => (base === null ? dateNow() : base + perfNow()),
    isSynced: () => base !== null,
    /** 回傳這次是否成功；同時多次呼叫只會跑一輪。 */
    sync() {
      pending ??= run().finally(() => {
        pending = null;
      });
      return pending;
    },
  };
}
