import { defineConfig } from 'vite';

export default defineConfig({
  // Percorsi relativi: il gioco funziona sotto /gift/ su GitHub Pages e in qualsiasi sottocartella.
  base: './',
  define: { __BUILD__: JSON.stringify(Date.now().toString(36)) },
  build: { target: 'es2022', chunkSizeWarningLimit: 900 },
});
