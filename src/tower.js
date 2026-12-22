// 台北 101 剪影，由下往上共 10 段（基座、8 節塔身、塔尖），對應最後 10 秒每秒點亮一段。
export function mountTower(host) {
  const parts = ['<path class="seg" d="M62 520 74 410h52l12 110z"/>'];
  for (let i = 0; i < 8; i++) {
    const bottom = 408 - i * 34;
    const top = bottom - 32;
    parts.push(
      `<g class="seg"><path d="M76 ${bottom} 68 ${top}h64l-8 ${bottom - top}z"/>` +
        `<path class="floors" d="M74 ${top + 9}h52M75 ${top + 17}h50M77 ${top + 25}h46"/></g>`,
    );
  }
  parts.push('<path class="seg" d="M80 134v-16h8V98h7V66h3V14h4v52h3v32h7v20h8v16z"/>');
  host.innerHTML = `<svg viewBox="50 0 100 520">${parts.join('')}</svg>`;

  const segments = [...host.querySelectorAll('.seg')];
  return (litCount) => segments.forEach((el, i) => el.classList.toggle('lit', i < litCount));
}
