import { resolve } from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'electron-vite'

/** Bundled packages leave their own licence files behind, so the app carries this list of them. */
const license = { fileName: 'licenses.md' }
const shared = { '@shared': resolve('src/shared') }

export default defineConfig({
  // Only what `dependencies` has stays outside the bundle, and is packed as a folder of its own.
  main: {
    resolve: { alias: shared },
    build: {
      minify: true,
      license,
      // The PTY host runs as its own process and dictation in its own thread, so they need their own entry files.
      rollupOptions: { input: { index: resolve('src/main/index.ts'), 'pty-host': resolve('src/pty-host/index.ts'), 'voice-worker': resolve('src/main/services/voice/worker.ts') } }
    }
  },
  preload: {
    resolve: { alias: shared },
    build: {
      minify: true,
      rollupOptions: {
        input: resolve('src/preload/index.ts'),
        // Sandboxed preloads must be CommonJS.
        output: { format: 'cjs', entryFileNames: 'index.cjs' }
      }
    }
  },
  renderer: {
    root: 'src/renderer',
    resolve: { alias: { ...shared, '@': resolve('src/renderer/src') } },
    plugins: [react(), tailwindcss()],
    build: { minify: true, license, rollupOptions: { input: resolve('src/renderer/index.html') } }
  }
})
