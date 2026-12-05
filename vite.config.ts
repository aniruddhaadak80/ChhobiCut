/// <reference types="vitest/config" />
import { createHash } from 'node:crypto'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'
import { ROUTES } from './src/seo/routes'
import { DEFAULT_SIGNALING, parseSignalingList } from './src/collab/room'

// BASE_PATH=/ChhobiCut/ for GitHub Pages, "/" (default) for Vercel / local.
const base = process.env.BASE_PATH ?? '/'

// Prerendered pages other than the home page (guides, /bn/, /hi/). The service worker must not
// answer them with the cached index.html (wrong title, description and language): they load from
// the network and are kept for offline use once visited.
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const PAGE_PATHS = new RegExp(`^${escapeRe(base)}(?:${ROUTES.filter((r) => r.path).map((r) => escapeRe(r.path)).join('|')})(?:index\\.html)?$`)

/**
 * Content-Security-Policy for the built app, as a <meta> tag (GitHub Pages cannot send headers).
 * Build only: the dev server injects inline scripts for HMR. Inline scripts in index.html are
 * allowed by hash, so adding or editing one updates the policy automatically.
 * - Model weights stream from the Hugging Face hub (huggingface.co redirects to *.hf.co CDNs).
 * - Whisper / ONNX / ffmpeg / MediaPipe compile WebAssembly: 'wasm-unsafe-eval', never 'unsafe-eval'.
 * - Media, previews and exports are object URLs (blob:); custom fonts load from blob: or data:.
 * - Workers are same-origin module files; blob: covers runtimes that spawn helper workers.
 * - The edit agent talks to local LLM servers (Ollama :11434, LM Studio :1234, any localhost port)
 *   and, only when the user adds a key, to OpenRouter / OpenAI / Gemini.
 * - Trusted Types: every DOM XSS sink (innerHTML, script src, new Worker, ...) goes through the
 *   default policy in src/security/trusted-types.ts: HTML and script strings are refused, script
 *   URLs must be same-origin or blob:.
 * - Live collaboration (src/collab) opens a WebSocket to its signaling server only: the public
 *   y-webrtc server by default, or the servers in VITE_COLLAB_SIGNALING (self-hosting). The
 *   signaling server relays encrypted offers only; edits flow peer-to-peer over WebRTC data
 *   channels, which connect-src does not govern. See docs/COLLAB.md and SECURITY.md (T10).
 * frame-ancestors cannot be set from a meta tag; vercel.json sends X-Frame-Options: DENY instead.
 */
function contentSecurityPolicy(): Plugin {
  const hfHosts = 'https://huggingface.co https://*.huggingface.co https://*.hf.co'
  const llmHosts = 'http://localhost:* http://127.0.0.1:* https://openrouter.ai https://api.openai.com https://generativelanguage.googleapis.com'
  // Exact origins only (no wildcards); ws://localhost is allowed for a local signaling server.
  const custom = parseSignalingList(process.env.VITE_COLLAB_SIGNALING)
  const signaling = (custom.length ? custom : [...DEFAULT_SIGNALING]).map((u) => new URL(u).origin.replace(/^http/, 'ws')).join(' ')
  return {
    name: 'chhobicut-csp',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(html) {
        // index.html is our own file: find its inline classic scripts with a plain scan.
        const hashes: string[] = []
        let at = 0
        for (;;) {
          const open = html.indexOf('<script', at)
          if (open < 0) break
          const tagEnd = html.indexOf('>', open)
          const close = html.indexOf('</script>', tagEnd)
          if (tagEnd < 0 || close < 0) break
          const attrs = html.slice(open + 7, tagEnd)
          at = close + 9
          if (attrs.includes('src=') || attrs.includes('application/ld+json')) continue
          hashes.push(`'sha256-${createHash('sha256').update(html.slice(tagEnd + 1, close)).digest('base64')}'`)
        }
        const policy = [
          "default-src 'self'",
          `script-src 'self' 'wasm-unsafe-eval' ${hashes.join(' ')}`.trim(),
          "style-src 'self' 'unsafe-inline'",
          "img-src 'self' data: blob:",
          "media-src 'self' data: blob:",
          "font-src 'self' data: blob:",
          `connect-src 'self' data: blob: ${hfHosts} ${llmHosts} ${signaling}`,
          "worker-src 'self' blob:",
          "manifest-src 'self'",
          "object-src 'none'",
          "base-uri 'self'",
          "form-action 'self'",
          "frame-src 'none'",
          // DOM XSS sinks only take values from the default policy in src/security/trusted-types.ts.
          // MediaPipe creates its own "goog#html" policy for its self-hosted loader script URL.
          "require-trusted-types-for 'script'",
          'trusted-types default goog#html',
        ].join('; ')
        const anchor = '<meta charset="UTF-8" />'
        if (!html.includes(anchor)) throw new Error('index.html: <meta charset> not found, cannot place the CSP')
        return html.replace(anchor, `${anchor}\n    <meta http-equiv="Content-Security-Policy" content="${policy}" />`)
      },
    },
  }
}

export default defineConfig({
  base,
  plugins: [
    contentSecurityPolicy(),
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: null,
      includeAssets: ['favicon.svg', 'favicon-32.png', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png'],
      manifest: {
        id: base,
        name: 'ChhobiCut — local-first AI video editor',
        short_name: 'ChhobiCut',
        description:
          'Free, open-source, local-first AI video editor: captions in 90+ languages, edit by text, smart cuts, reframing and MP4 export. Nothing is uploaded.',
        lang: 'en',
        dir: 'ltr',
        categories: ['photo', 'productivity', 'entertainment', 'utilities'],
        // Same colour as <meta name="theme-color"> and the dark theme background.
        theme_color: '#0b0b12',
        background_color: '#0b0b12',
        display: 'standalone',
        start_url: base,
        scope: base,
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          { src: 'favicon.svg', sizes: 'any', type: 'image/svg+xml' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,woff2,webmanifest,wav}'],
        maximumFileSizeToCacheInBytes: 30 * 1024 * 1024,
        navigateFallback: 'index.html',
        navigateFallbackDenylist: [PAGE_PATHS],
        globIgnores: ['**/ort-wasm*', '**/ffmpeg-core*', '**/vision_wasm*', '**/sample/**'],
        runtimeCaching: [
          {
            // Navigations the precache and the index.html fallback leave alone, i.e. the guide and
            // translated pages in PAGE_PATHS: fresh from the network, cached for offline.
            urlPattern: ({ request }) => request.mode === 'navigate',
            handler: 'NetworkFirst',
            options: { cacheName: 'oc-pages', networkTimeoutSeconds: 4, expiration: { maxEntries: 30 } },
          },
          {
            // onnxruntime-web (~27 MB) is cached the first time captions are generated, not on install.
            urlPattern: ({ url }) => /\/assets\/ort-wasm[^/]*\.(wasm|mjs)$/.test(url.pathname),
            handler: 'CacheFirst',
            options: { cacheName: 'oc-runtime', expiration: { maxEntries: 6 } },
          },
          {
            // RNNoise noise-removal wasm (~110 kB): fetched the first time noise removal runs.
            urlPattern: ({ url }) => /\/assets\/rnnoise[^/]*\.wasm$/.test(url.pathname),
            handler: 'CacheFirst',
            options: { cacheName: 'oc-rnnoise', expiration: { maxEntries: 2 } },
          },
          {
            // Self-hosted ffmpeg.wasm core (~32 MB, single-threaded): only fetched when the export
            // falls back to ffmpeg, then cached for offline use.
            urlPattern: ({ url }) => /\/assets\/ffmpeg-core[^/]*\.(wasm|js)$/.test(url.pathname),
            handler: 'CacheFirst',
            options: { cacheName: 'oc-ffmpeg', expiration: { maxEntries: 4 } },
          },
          {
            // MediaPipe face detector runtime (~15 MB) + BlazeFace model: fetched on first auto-reframe, then offline.
            urlPattern: ({ url }) => /\/assets\/vision_wasm[^/]*\.(wasm|js)$/.test(url.pathname) || url.pathname.endsWith('.tflite'),
            handler: 'CacheFirst',
            options: { cacheName: 'oc-vision', expiration: { maxEntries: 6 } },
          },
          {
            urlPattern: ({ url }) => url.pathname.includes('/sample/'),
            handler: 'CacheFirst',
            options: { cacheName: 'oc-sample', expiration: { maxEntries: 4 } },
          },
          {
            // Whisper model weights from the Hugging Face hub: cache-first so the app works offline after first use.
            urlPattern: /^https:\/\/(huggingface\.co|cdn-lfs.*\.hf\.co|.*\.hf\.co)\//,
            handler: 'CacheFirst',
            options: {
              cacheName: 'oc-models',
              expiration: { maxEntries: 60, maxAgeSeconds: 60 * 60 * 24 * 90 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
          {
            urlPattern: /^https:\/\/(cdn\.jsdelivr\.net|fonts\.(googleapis|gstatic)\.com)\//,
            handler: 'CacheFirst',
            options: {
              cacheName: 'oc-cdn',
              expiration: { maxEntries: 80, maxAgeSeconds: 60 * 60 * 24 * 90 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
        ],
      },
    }),
  ],
  worker: { format: 'es' },
  // ffmpeg.wasm and its core must not be pre-bundled: the class spawns its worker via new URL(import.meta.url).
  optimizeDeps: { exclude: ['@ffmpeg/ffmpeg', '@ffmpeg/core'] },
  build: { target: 'es2022', chunkSizeWarningLimit: 2000 },
  test: {
    environment: 'jsdom',
    globals: false,
    include: ['src/**/*.test.{ts,tsx}'],
    setupFiles: ['src/test-setup.ts'],
  },
})
