import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: { alias: { '@shared': resolve('src/shared'), '@': resolve('src/renderer/src') } },
  // Starting a process takes far longer on Windows.
  test: { include: ['src/**/*.test.{ts,tsx}'], testTimeout: process.platform === 'win32' ? 30_000 : 5_000 }
})
