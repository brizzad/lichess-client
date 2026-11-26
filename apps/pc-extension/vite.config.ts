import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';

export default defineConfig({
  plugins: [react()],
  base: './',
  build: {
    outDir: 'dist-base',
    emptyOutDir: true,
    rollupOptions: {
      input: {
        review: path.resolve(__dirname, 'review.html'),
        popup: path.resolve(__dirname, 'popup.html'),
        plugins: path.resolve(__dirname, 'plugins.html'),
      },
    },
  },
});
