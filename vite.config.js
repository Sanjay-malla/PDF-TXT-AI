
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  // Replace YOUR-REPOSITORY with your GitHub repository name
  base: '/YOUR-REPOSITORY/',

  plugins: [react()],

  worker: {
    format: 'es',
  },

  build: {
    target: 'esnext',
    chunkSizeWarningLimit: 1500,
    rollupOptions: {
      output: {
        manualChunks: {
          pdfjs: ['pdfjs-dist'],
          tesseract: ['tesseract.js'],
          jszip: ['jszip'],
        },
      },
    },
  },

  optimizeDeps: {
    include: ['pdfjs-dist', 'tesseract.js', 'jszip'],
  },
});
