import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  // Caminhos relativos: o app empacotado abre o index.html via file://
  base: './',
  plugins: [react()],
  server: {
    host: true,
    cors: true
  },
  build: {
    outDir: 'dist'
  }
});
