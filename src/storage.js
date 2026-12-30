// 無痕模式或 Discord 內可能不能用 localStorage，那就只在這次開啟期間有效
export function load(key) {
  try {
    return localStorage.getItem(key) ?? '';
  } catch {
    return '';
  }
}

export function save(key, value) {
  try {
    if (value) localStorage.setItem(key, value);
    else localStorage.removeItem(key);
  } catch {
    // 同上
  }
}
