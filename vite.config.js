import { defineConfig } from 'vite';

export default defineConfig({
  // 相對路徑，不是 '/123/'：GitHub Pages 在 /123/ 底下載入，
  // Discord 代理則把 / 對應到 …github.io/123。寫死 /123/ 會在 Discord 內變成 /123/123/ 而 404。
  base: './',
  build: { rolldownOptions: { input: ['index.html', 'admin.html'] } },
});
