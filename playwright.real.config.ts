import { defineConfig } from '@playwright/test'

// Opt-in: runs the REAL models (downloads ~190 MB on first run). `npm run test:real`
export default defineConfig({
  testDir: 'e2e',
  testMatch: 'real-models.spec.ts',
  timeout: 15 * 60_000,
  reporter: 'list',
  use: { baseURL: 'http://localhost:5175', channel: 'msedge', viewport: { width: 1440, height: 900 } },
  webServer: {
    // The production build, not the dev server: worker and chunk problems only show up there.
    command: 'npm run build && npx vite preview --port 5175 --strictPort',
    timeout: 120_000,
    url: 'http://localhost:5175',
    reuseExistingServer: false,
  },
})
