import { defineConfig } from 'vite';

export default defineConfig({
  // Thousands of files the game never reads, which other programs write all the time. `public` and `tools` have to be watched.
  server: { watch: { ignored: ['**/docs/**', '**/assets-src/**', '**/dist/**'] } },
});
