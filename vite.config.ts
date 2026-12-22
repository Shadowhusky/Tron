/// <reference types="vitest/config" />
import { createHash } from 'node:crypto'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

/** The built page runs its own scripts only and reaches nothing but Tron, whatever an answer or a file contains. */
const contentPolicy = (): Plugin => ({
  name: 'content-policy',
  apply: 'build',
  transformIndexHtml: {
    order: 'post',
    handler: (html) => {
      // A browser reads every line ending as \n before it compares.
      const inline = [...html.replace(/\r\n?/g, '\n').matchAll(/<script>([\s\S]*?)<\/script>/g)].map(([, code]) => `'sha256-${createHash('sha256').update(code).digest('base64')}'`)
      const content = [
        "default-src 'self'",
        `script-src 'self' 'wasm-unsafe-eval' ${inline.join(' ')}`,
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data: blob:",
        "font-src 'self' data:",
        "connect-src 'self' ws: wss: tron:",
        "frame-src http: https:",
        "object-src 'none'",
        "base-uri 'none'",
        "form-action 'none'",
      ].join('; ')
      return [{ tag: 'meta', injectTo: 'head-prepend', attrs: { 'http-equiv': 'Content-Security-Policy', content } }]
    },
  },
})

// https://vite.dev/config/
export default defineConfig(({ mode }) => ({
  plugins: [react(), tailwindcss(), contentPolicy()],
  test: {
    // Unit tests only — e2e/ is Playwright's, and .claude/worktrees holds
    // stale checkouts whose specs must not leak into vitest's glob.
    include: ['src/**/*.{test,spec}.{ts,tsx}'],
    // Some start real shells and servers, which takes a while on a busy computer.
    testTimeout: 20_000,
    hookTimeout: 20_000,
  },
  base: './', // Important: use relative paths for Electron
  build: {
    outDir: 'dist-react', // Build React app to dist-react to avoid conflict with Electron main
  },
  esbuild: {
    drop: mode === 'production' ? ['console', 'debugger'] : [],
  },
  server: {
    host: process.env.VITE_HOST || undefined,
    port: 5173,
    strictPort: true,
  },
}))
