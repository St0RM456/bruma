import { defineConfig } from '@playwright/test';

// UI tests in Chrome, with the native (Tauri) side mocked.
// Saving to disk is tested in Rust: `cargo test` inside src-tauri.
export default defineConfig({
  testDir: './tests',
  testMatch: '**/*.spec.js',
  workers: 1,
  timeout: 60000,
  reporter: 'list',
  use: { trace: 'retain-on-failure', locale: 'es-ES', viewport: { width: 380, height: 540 }, baseURL: 'http://127.0.0.1:5173' },
  // Plus the iPhone tests in WebKit, the same engine the iPhone uses.
  projects: [
    { name: 'chrome', use: { channel: 'chrome' } },
    { name: 'iphone-webkit', testMatch: /iphone(-perf)?\.spec\.js/, use: { browserName: 'webkit' } },
  ],
  webServer: { command: 'npx vite', url: 'http://127.0.0.1:5173', reuseExistingServer: true },
});
