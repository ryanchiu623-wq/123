const COLORS = ['#ffc65c', '#ff5a45', '#6fe0b4', '#fff1d0', '#ff9d7a', '#8fd3ff'];
const MAX_PARTICLES = 1400;
const pick = (list) => list[Math.floor(Math.random() * list.length)];
const between = (a, b) => a + Math.random() * (b - a);

/** 純視覺煙火，沒有音效。 */
export function createFireworks(canvas) {
  const ctx = canvas.getContext('2d');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let width = 0;
  let height = 0;
  let rockets = [];
  let sparks = [];
  let running = false;
  let startedAt = 0;
  let last = 0;
  let nextLaunch = 0;

  function resize() {
    const dpr = Math.min(devicePixelRatio || 1, 2);
    width = innerWidth;
    height = innerHeight;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (running && reduced.matches) drawStill();
  }

  function launch() {
    const targetY = between(height * 0.1, height * 0.45);
    const rise = height - targetY;
    const gravity = height * 0.5;
    rockets.push({
      x: between(width * 0.12, width * 0.88),
      y: height,
      vx: between(-0.03, 0.03) * width,
      vy: -Math.sqrt(2 * gravity * rise),
      gravity,
      color: pick(COLORS),
    });
  }

  function burst(x, y, color) {
    const count = Math.min(Math.round(between(70, 120)), MAX_PARTICLES - sparks.length);
    const radius = Math.min(width, height) * between(0.35, 0.6);
    const ring = Math.random() < 0.3;
    const accent = pick(COLORS);
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = radius * (ring ? between(0.9, 1) : Math.sqrt(Math.random()));
      const life = between(1.1, 2.1);
      sparks.push({
        x, y, px: x, py: y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        life, age: 0,
        color: Math.random() < 0.2 ? accent : color,
      });
    }
  }

  function frame(now) {
    if (!running) return;
    const dt = Math.min((now - last) / 1000, 0.05);
    last = now;

    // 淡出上一格並保持畫布透明，露出後面的夜空
    ctx.globalCompositeOperation = 'destination-out';
    ctx.globalAlpha = 1 - Math.exp(-dt * 7);
    ctx.fillRect(0, 0, width, height);
    ctx.globalCompositeOperation = 'lighter';

    if (now >= nextLaunch) {
      launch();
      // 第一分鐘密集，之後放慢，避免長時間耗電
      nextLaunch = now + (now - startedAt < 60000 ? between(180, 520) : between(900, 1800));
    }

    rockets = rockets.filter((r) => {
      r.vy += r.gravity * dt;
      r.x += r.vx * dt;
      r.y += r.vy * dt;
      if (r.vy >= 0) {
        burst(r.x, r.y, r.color);
        return false;
      }
      ctx.globalAlpha = 0.9;
      ctx.fillStyle = '#ffe2a8';
      ctx.fillRect(r.x - 1, r.y - 1, 2, 5);
      return true;
    });

    const drag = Math.exp(-dt * 1.9);
    ctx.lineWidth = 2;
    ctx.lineCap = 'round';
    sparks = sparks.filter((s) => {
      s.age += dt;
      if (s.age >= s.life) return false;
      s.px = s.x;
      s.py = s.y;
      s.vx *= drag;
      s.vy = s.vy * drag + 70 * dt;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      ctx.globalAlpha = 1 - s.age / s.life;
      ctx.strokeStyle = s.color;
      ctx.beginPath();
      ctx.moveTo(s.px, s.py);
      ctx.lineTo(s.x, s.y);
      ctx.stroke();
      return true;
    });

    requestAnimationFrame(frame);
  }

  // 使用者要求減少動態時，改畫靜止的煙火
  function drawStill() {
    ctx.clearRect(0, 0, width, height);
    ctx.lineWidth = 2;
    ctx.lineCap = 'round';
    ctx.globalAlpha = 0.8;
    const size = Math.min(width, height);
    [[0.18, 0.2, 0.15], [0.5, 0.13, 0.1], [0.87, 0.24, 0.17]].forEach(([fx, fy, fr], n) => {
      ctx.strokeStyle = COLORS[n];
      for (let i = 0; i < 28; i++) {
        const a = (i / 28) * Math.PI * 2;
        const outer = size * fr * (i % 2 ? 1 : 0.75);
        ctx.beginPath();
        ctx.moveTo(fx * width + Math.cos(a) * outer * 0.45, fy * height + Math.sin(a) * outer * 0.45);
        ctx.lineTo(fx * width + Math.cos(a) * outer, fy * height + Math.sin(a) * outer);
        ctx.stroke();
      }
    });
  }

  addEventListener('resize', resize);
  resize();

  return {
    start() {
      if (running) return;
      running = true;
      if (reduced.matches) return drawStill();
      startedAt = last = nextLaunch = performance.now();
      for (let i = 0; i < 4; i++) launch();
      requestAnimationFrame(frame);
    },
    stop() {
      running = false;
      rockets = [];
      sparks = [];
      ctx.clearRect(0, 0, width, height);
    },
  };
}
