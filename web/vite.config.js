import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => ({
  base: './',
  plugins: [react(), mode === 'mock' && {
    name: 'mock-api-boundary',
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        if (!/^\/api(?:\/|\?|$)/.test(request.url || '')) return next();
        response.writeHead(503, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
        response.end(JSON.stringify({ error: { code: 'CLOUD_ERROR', message: '模拟请求未被拦截，请重新加载模拟服务；不会访问真实后端', retryable: false } }));
      });
    },
  }],
  build: { copyPublicDir: false },
  server: mode === 'mock' ? {} : {
    proxy: { '/api': { target: 'http://127.0.0.1:4000', changeOrigin: false } },
  },
  test: {
    environment: 'jsdom',
    css: true,
    setupFiles: ['./src/test/setup.js'],
    include: ['src/test/**/*.test.{js,jsx}'],
    restoreMocks: true,
  },
}));
