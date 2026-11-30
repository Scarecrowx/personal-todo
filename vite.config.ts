import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// 开发期浏览器没有 CORS 豁免，坚果云 WebDAV 也不返回 CORS 头，
// 因此 dev server 代理到 /dav-proxy，生产环境走 Electron / Capacitor 的原生网络能力。
export default defineConfig({
  // 相对路径：Electron 用 loadFile 打开 dist/index.html 时不能用 /assets 绝对路径
  base: './',
  plugins: [react()],
  server: {
    port: 5173,
    host: '127.0.0.1',
    proxy: {
      '/dav-proxy': {
        target: 'https://dav.jianguoyun.com',
        changeOrigin: true,
        secure: true,
        rewrite: (p) => p.replace(/^\/dav-proxy/, '/dav'),
      },
    },
  },
  build: {
    outDir: 'dist',
    target: 'es2020',
  },
});
