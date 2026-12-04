import { defineConfig } from 'vitest/config'
import { fileURLToPath } from 'node:url'

// The CLI / MCP tests run in plain Node (real ffmpeg, @napi-rs/canvas), not jsdom.
export default defineConfig({
  root: fileURLToPath(new URL('../..', import.meta.url)),
  test: {
    name: 'cli',
    environment: 'node',
    include: ['packages/cli/test/**/*.test.ts'],
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
})
