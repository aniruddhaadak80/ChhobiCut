# Self-hosting ChhobiCut

ChhobiCut is a static single-page app. Build once, serve the `dist/` folder anywhere.

```bash
npm ci
npm run build          # served at the domain root
BASE_PATH=/sub/path/ npm run build   # served under a sub-path
```

`vite.config.ts` reads `BASE_PATH` (default `/`). The GitHub Pages workflow sets it to `/ChhobiCut/`.

## Recommended headers

| Header | Value | Why |
|---|---|---|
| `Cross-Origin-Opener-Policy` | `same-origin` | Enables cross-origin isolation |
| `Cross-Origin-Embedder-Policy` | `credentialless` | With COOP, unlocks `SharedArrayBuffer` for multi-threaded WASM (faster transcription fallback and encoding) without blocking the Hugging Face model downloads |
| `Cache-Control` on `/assets/*` | `public, max-age=31536000, immutable` | Hashed bundles never change |
| `Cache-Control` on `/sw.js` | `no-cache` | Lets the PWA pick up new releases |

Without these headers the app still works; WASM simply runs single-threaded. GitHub Pages cannot set custom headers.

## GitHub Pages

1. Fork, then **Settings → Pages → Source: GitHub Actions**.
2. Push to `main`. `.github/workflows/deploy-pages.yml` builds and deploys.
3. Renamed the fork? Change `BASE_PATH` / `VITE_BASE` in that workflow to `/<repo-name>/`.

## Vercel

Import the repo. `vercel.json` sets the build, SPA rewrites, caching and isolation headers.

## Netlify

`netlify.toml`:

```toml
[build]
  command = "npm run build"
  publish = "dist"

[[redirects]]
  from = "/*"
  to = "/index.html"
  status = 200

[[headers]]
  for = "/*"
  [headers.values]
    Cross-Origin-Opener-Policy = "same-origin"
    Cross-Origin-Embedder-Policy = "credentialless"
```

## Cloudflare Pages

Build command `npm run build`, output `dist`. Add a `public/_headers` file in your fork:

```text
/*
  Cross-Origin-Opener-Policy: same-origin
  Cross-Origin-Embedder-Policy: credentialless
```

## nginx

```nginx
server {
  listen 80;
  root /var/www/chhobicut;   # contents of dist/
  index index.html;

  add_header Cross-Origin-Opener-Policy same-origin always;
  add_header Cross-Origin-Embedder-Policy credentialless always;

  location /assets/ { add_header Cache-Control "public, max-age=31536000, immutable"; }
  location = /sw.js { add_header Cache-Control "no-cache"; }
  location / { try_files $uri $uri/ /index.html; }

  types { application/wasm wasm; }
}
```

## Offline and models

Whisper weights are fetched from the Hugging Face hub on first use and cached by the service worker (`oc-models` cache). To serve them from your own host for fully air-gapped use, mirror the `onnx-community/whisper-*_timestamped` repositories and point the engine at your mirror (see `src/engine/models.ts`).
