# src/engine dependencies

Runtime
- `@huggingface/transformers` (already in package.json, ^4.3.2) — Whisper via ONNX Runtime.
- `onnxruntime-web` — comes with transformers.js (exact version pinned by it). `worker.ts` imports
  `onnxruntime-web/ort-wasm-simd-threaded.asyncify.{mjs,wasm}?url` so Vite self-hosts the WASM runtime
  (~27 MB, ~6.8 MB gzip) instead of transformers.js' jsDelivr default. Works with npm hoisting; with pnpm,
  add `onnxruntime-web` at the same version transformers.js pins.

Dev / tests
- `vitest` (already present). Unit tests are pure and run in the default jsdom env.
- `onnxruntime-node` (pulled in by transformers.js) — only for the opt-in real-model test:
  `OC_WHISPER_E2E=1 npx vitest run src/engine` (downloads ~41 MB tiny q8 model + a public-domain clip;
  the French case also needs `ffmpeg` on PATH and is skipped otherwise).

Hosting notes
- Model weights come from huggingface.co (cached by transformers.js in the Cache API, and by the PWA's
  `oc-models` runtime cache). That is the only third-party host the engine contacts.
- Do not serve the app with `Cross-Origin-Embedder-Policy: require-corp`: HF responses lack CORP headers
  and model fetches fail. Use `credentialless` if COEP is ever needed (e.g. multithreaded ffmpeg.wasm).
- Add `wasm` to the PWA `globPatterns` only if you want the 27 MB runtime precached; otherwise it is
  fetched on first transcription.
