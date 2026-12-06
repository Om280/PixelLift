import { defineConfig, devices } from '@playwright/test'

// Fast UI suite: runs against `vite --mode e2e`, where model inference is replaced by
// deterministic mocks (see vite.config.ts). The real-model suite is playwright.real.config.ts.
export default defineConfig({
  testDir: 'e2e',
  testIgnore: 'real-models.spec.ts',
  timeout: 60_000, // cold dev server compiles on first request for 6 parallel browsers
  fullyParallel: true,
  reporter: 'list',
  use: { baseURL: 'http://localhost:5174', channel: 'msedge' },
  webServer: {
    command: 'npx vite --mode e2e --port 5174 --strictPort --bypass-lock',
    url: 'http://localhost:5174',
    reuseExistingServer: false,
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Edge'], channel: 'msedge', viewport: { width: 1440, height: 900 } } },
    { name: 'mobile', use: { channel: 'msedge', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } },
  ],
})
