import { defineConfig } from 'vite';

export default defineConfig({
  server: {
    port: 5173,
    host: true,
  },
  build: {
    rollupOptions: { input: ["index.html", "full.html"] },
    target: 'es2022',
  },
});
