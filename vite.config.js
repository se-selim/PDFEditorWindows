import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  base: './',
  build: {
    outDir: 'dist',
    target: 'chrome128',
    chunkSizeWarningLimit: 4000,
    rollupOptions: {
      output: {
        manualChunks: {
          pdfjs: ['pdfjs-dist/legacy/build/pdf.mjs'],
          pdflib: ['pdf-lib', '@pdf-lib/fontkit'],
          react: ['react', 'react-dom'],
        },
      },
    },
  },
  optimizeDeps: { exclude: ['tesseract.js'] },
  server: { port: 5173, strictPort: true },
});
