import { defineConfig, devices } from '@playwright/test'

const PORT = Number(process.env.PW_PORT ?? 4173)
const DEV_PORT = Number(process.env.PW_DEV_PORT ?? 4174)
// PW_BASE_URL=http://host:port/ tests an already running build (e.g. another branch) and skips its webServer.
const EXTERNAL = process.env.PW_BASE_URL
// PW_DEV_URL does the same for the Vite dev server used by e2e/export-api.spec.ts.
const EXTERNAL_DEV = process.env.PW_DEV_URL

const desktop = { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } }

export default defineConfig({
  testDir: 'e2e',
  timeout: 120_000,
  // Tests are independent (no beforeAll or serial groups), so CI shards split by test rather than
  // by file: whole files kept the heavy journey / export / agent specs together in shard 1.
  // With --workers=1 every test still runs one at a time.
  fullyParallel: true,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  // 'list' in CI too: per-test durations in the job log are what shard balancing is tuned from.
  reporter: process.env.CI ? [['github'], ['list'], ['html', { open: 'never' }]] : 'list',
  globalSetup: './e2e/global-setup.ts',
  use: {
    trace: 'retain-on-failure',
    acceptDownloads: true,
  },
  projects: [
    // The production build (what ships to GitHub Pages / Vercel).
    { name: 'chromium', testIgnore: /export-api\.spec\.ts/, use: { ...desktop, baseURL: EXTERNAL ?? `http://localhost:${PORT}/` } },
    // Export pipeline driven directly through src/export on the dev server.
    { name: 'export-api', testMatch: /export-api\.spec\.ts/, use: { ...desktop, baseURL: EXTERNAL_DEV ?? `http://localhost:${DEV_PORT}/` } },
  ],
  webServer: [
    ...(EXTERNAL
      ? []
      : [
          {
            // Set PW_SKIP_BUILD=1 to test an existing dist/ (faster locally).
            command: `${process.env.PW_SKIP_BUILD ? '' : 'npm run build && '}npx vite preview --port ${PORT} --strictPort`,
            url: `http://localhost:${PORT}/`,
            reuseExistingServer: !process.env.CI,
            timeout: 240_000,
          },
        ]),
    ...(EXTERNAL_DEV
      ? []
      : [
          {
            command: `npx vite --port ${DEV_PORT} --strictPort`,
            url: `http://localhost:${DEV_PORT}/`,
            reuseExistingServer: !process.env.CI,
            timeout: 120_000,
          },
        ]),
  ],
})
