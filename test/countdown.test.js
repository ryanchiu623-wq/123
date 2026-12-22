import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createClock } from '../src/clock.js';
import { TARGET_MS, getState, msToNextTick } from '../src/countdown.js';

test('目標是台灣時間 2027-01-01 00:00:00', () => {
  assert.equal(TARGET_MS, Date.parse('2027-01-01T00:00:00+08:00'));
});

test('最後 10 秒與歸零的邊界', () => {
  const at = (ms) => getState(TARGET_MS - ms);
  assert.deepEqual([at(10001).phase, at(10001).total], ['waiting', 11]);
  assert.deepEqual([at(10000).phase, at(10000).total], ['final', 10]);
  assert.deepEqual([at(1).phase, at(1).total], ['final', 1]);
  assert.equal(at(0).phase, 'celebrate');
  assert.equal(at(-86400000).phase, 'celebrate');
});

test('拆成天時分秒', () => {
  const s = getState(TARGET_MS - (((2 * 24 + 3) * 60 + 4) * 60 + 5) * 1000);
  assert.deepEqual([s.days, s.hours, s.minutes, s.seconds], [2, 3, 4, 5]);
});

test('下一次跳秒的間隔', () => {
  assert.equal(msToNextTick(5000), 1000);
  assert.equal(msToNextTick(5999), 1);
});

test('校時採用往返最短的樣本並修正裝置誤差', async () => {
  let perf = 0;
  const server = () => 1_000_000 + perf;
  // 每組為 [去程, 回程]
  const trips = [[400, 100], [10, 10], [300, 0]];
  const clock = createClock({
    perfNow: () => perf,
    dateNow: () => 42,
    fetchTime: async () => {
      const [out, back] = trips.shift();
      perf += out;
      const value = server();
      perf += back;
      return value;
    },
  });
  assert.equal(clock.now(), 42);
  assert.equal(await clock.sync(), true);
  assert.equal(clock.now(), server());
  perf += 5000;
  assert.equal(clock.now(), server());
});

test('校時失敗時保留上次結果', async () => {
  let fail = false;
  const clock = createClock({
    perfNow: () => 0,
    dateNow: () => 42,
    fetchTime: async () => {
      if (fail) throw new Error('offline');
      return 1000;
    },
  });
  await clock.sync();
  fail = true;
  assert.equal(await clock.sync(), false);
  assert.equal(clock.now(), 1000);
});
