import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { getLiveMode, parseVideoId } from '../src/live.js';

test('從各種 YouTube 網址取出影片 ID', () => {
  for (const url of [
    'https://www.youtube.com/watch?v=yEp1J9SnHts',
    ' https://m.youtube.com/watch?app=desktop&v=yEp1J9SnHts&t=10 ',
    'https://www.youtube.com/live/yEp1J9SnHts?si=abc',
    'https://youtu.be/yEp1J9SnHts?si=abc',
  ]) {
    assert.equal(parseVideoId(url), 'yEp1J9SnHts', url);
  }
});

test('拒絕不是 YouTube 影片的網址', () => {
  for (const url of [
    undefined,
    '',
    'yEp1J9SnHts',
    'https://www.youtube.com/@TaipeiCityNo1/streams',
    'https://www.youtube.com/channel/UCdXe3J_zZGBF-ZHnck1sggw',
    'https://evil.example/watch?v=yEp1J9SnHts',
    'https://youtube.com.evil.example/watch?v=yEp1J9SnHts',
    'https://www.youtube.com/watch?v=yEp1J9SnHts"><script>',
  ]) {
    assert.equal(parseVideoId(url), null, url);
  }
});

test('時間到自動展開，結束後收起，觀眾的選擇優先', () => {
  const live = { id: 'yEp1J9SnHts', from: '2026-12-31T23:50:00+08:00', until: '2027-01-01T00:30:00+08:00' };
  const at = (time, choice) => getLiveMode(live, Date.parse(`${time}+08:00`), choice);
  assert.equal(at('2026-12-31T23:49:59'), 'closed');
  assert.equal(at('2026-12-31T23:49:59', 'open'), 'open');
  assert.equal(at('2026-12-31T23:50:00'), 'open');
  assert.equal(at('2027-01-01T00:00:00', 'closed'), 'closed');
  assert.equal(at('2027-01-01T00:30:00', 'open'), 'off');
  assert.equal(getLiveMode({ ...live, id: null }, Date.parse(live.from), 'open'), 'off');
});

// 部署前會跑測試，live.json 寫錯就不會上線
test('public/live.json 的設定有效', () => {
  const live = JSON.parse(readFileSync(new URL('../public/live.json', import.meta.url)));
  if (live.youtube) assert.ok(parseVideoId(live.youtube), `看不懂的影片網址：${live.youtube}`);
  assert.ok(Date.parse(live.from) < Date.parse(live.until), 'from 必須早於 until');
});
