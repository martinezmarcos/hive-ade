import { defineConfig } from 'vitest/config'

/** Runs the real app in a real window, so it stays out of `npm run check`. */
export default defineConfig({
  test: { include: ['e2e/**/*.test.ts'], testTimeout: 60_000, hookTimeout: 60_000 }
})
