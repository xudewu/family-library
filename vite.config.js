import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';

/** 桌面端运行在 Chromium（Electron）中，仅保留 woff2 字体子集，去掉重复的 woff 备份，减小安装包体积。 */
function woff2OnlyPlugin() {
  return {
    name: 'woff2-only',
    apply: 'build',
    generateBundle(_opts, bundle) {
      for (const [fileName, item] of Object.entries(bundle)) {
        if (item.type === 'asset' && fileName.endsWith('.woff')) {
          delete bundle[fileName];
        } else if (item.type === 'asset' && fileName.endsWith('.css') && typeof item.source === 'string') {
          item.source = item.source.replace(/,\s*url\([^)]*\.woff\)\s*format\(['"]woff['"]\)/g, '');
        }
      }
    },
  };
}

export default defineConfig({
  plugins: [react(), woff2OnlyPlugin()],
  server: {
    port: 5173,
    host: '127.0.0.1',
    proxy: {
      '/api': 'http://127.0.0.1:4173',
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    chunkSizeWarningLimit: 2500,
    rollupOptions: {
      input: {
        main: fileURLToPath(new URL('./index.html', import.meta.url)),
        mobile: fileURLToPath(new URL('./mobile.html', import.meta.url)),
      },
    },
  },
});
