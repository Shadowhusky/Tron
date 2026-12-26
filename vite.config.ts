/// <reference types="vitest/config" />
import { createHash } from 'node:crypto'
import type { AnyNode, Plugin as Style } from 'postcss'
import { defineConfig, type Plugin, type Rollup } from 'vite'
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

const HOVER = /:hover(?![-\w])/
/** Without a mouse, `:is(:hover, :focus-visible)` still means the focus, and `.button:hover` nothing at all. */
const withoutHover = (selector: string) => selector.replace(/:hover\s*,\s*|,\s*:hover(?=\s*[,)])/g, '')
const needsMouse = (at?: AnyNode): boolean => !!at && ((at.type === 'atrule' && /hover: ?hover/.test(at.params)) || needsMouse(at.parent as AnyNode))

/** A finger would leave the look of a mouse above whatever it has tapped last, until it taps something else. */
const hoverNeedsMouse: Style = {
  postcssPlugin: 'hover-needs-mouse',
  OnceExit(root, { AtRule }) {
    root.walkRules(HOVER, (rule) => {
      if (needsMouse(rule)) return
      const others = rule.selectors.map(withoutHover).filter((selector) => !HOVER.test(selector))
      if (others.length) rule.cloneBefore({ selectors: others })
      const media = new AtRule({ name: 'media', params: '(any-hover: hover)' })
      rule.replaceWith(media)
      media.append(rule.clone({ selectors: rule.selectors.filter((selector) => HOVER.test(selector)) }))
    })
  },
}

const isAtStart = (id: string, infoOf: Rollup.GetModuleInfo, seen = new Set<string>()): boolean => {
  if (seen.has(id)) return false
  seen.add(id)
  const info = infoOf(id)
  return !!info && (info.isEntry || info.importers.some((by) => isAtStart(by, infoOf, seen)))
}
/** What the page needs of others at its start. That stays the same from one version to the next, so a device keeps it. The icons change too often. */
const libraries: Rollup.GetManualChunk = (id, { getModuleInfo }) =>
  /\/node_modules\/(?!.*\/?lucide-react\/)/.test(id) && isAtStart(id, getModuleInfo) ? 'libraries' : undefined

// https://vite.dev/config/
export default defineConfig(({ mode }) => ({
  plugins: [react(), tailwindcss(), contentPolicy()],
  css: { postcss: { plugins: [hoverNeedsMouse] } },
  test: {
    // Unit tests only — e2e/ is Playwright's, and .claude/worktrees holds
    // stale checkouts whose specs must not leak into vitest's glob.
    include: ['src/**/*.{test,spec}.{ts,tsx}'],
    // Some start real shells and servers, which takes a while on a busy computer.
    testTimeout: 20_000,
    // On its way through the runner, a line that is logged in the last moment of a test ends the whole run with an error.
    disableConsoleIntercept: true,
    hookTimeout: 20_000,
  },
  base: './', // Important: use relative paths for Electron
  build: {
    outDir: 'dist-react', // Build React app to dist-react to avoid conflict with Electron main
    rollupOptions: { output: { manualChunks: libraries } },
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
