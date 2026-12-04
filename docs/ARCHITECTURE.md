# 🏗️ ChhobiCut architecture

ChhobiCut is a **static single-page app** built on the [OpenCaptions](https://github.com/aniruddhaadak80/OpenCaptions) engine, plus a Node CLI and MCP server (`packages/cli`) that reuse the same engine. There is no backend: transcription, AI, rendering and encoding all run in the user's browser tab, mostly inside Web Workers. This document explains how the pieces fit so you can find your way around before your first PR.

## The big picture

```mermaid
flowchart TB
    subgraph Main["Main thread (React UI)"]
        direction TB
        UI["components/<br/>Editor · Preview · Timeline · panels · palette"]
        ST["state/<br/>project store · persist (IndexedDB)"]
        PL["app/player.ts<br/>preview playback, skips cut ranges"]
        RF["reframe/analyze.ts<br/>MediaPipe face track → crop path"]
        TE["textedit/ + timeline/<br/>edit by text → cut model"]
        RD["render/<br/>captions · overlays · frame (Canvas 2D)"]
        UI <--> ST
        UI --> PL
        UI --> TE --> ST
        RF --> ST
        PL --> RD
    end

    subgraph W1["Whisper worker (engine/)"]
        WH["Transformers.js + ONNX Runtime Web<br/>WebGPU → WASM fallback<br/>word timestamps"]
    end

    subgraph W2["AI worker (ai/)"]
        AI["Opus-MT / NLLB translation<br/>small instruct LLM (hooks, titles)"]
    end

    subgraph W3["Export worker (export/)"]
        EX["render-plan → frame loop<br/>render/ on OffscreenCanvas<br/>WebCodecs + Mediabunny<br/>ffmpeg.wasm fallback · GIF"]
        AU["sfx/ mix → edited audio"]
    end

    V["🎥 Local video file"] --> UI
    UI -- "16 kHz mono PCM" --> W1
    W1 -- "words + timings" --> ST
    ST -- "transcript" --> W2
    W2 -- "translations · hooks · scores" --> ST
    ST -- "structured-clonable plan" --> W3
    W3 --> OUT["💾 MP4 · GIF · WebM overlay"]
    ST --> SUB["📄 SRT · VTT · ASS · JSON<br/>(engine/exporters.ts)"]

    HF[("Hugging Face hub<br/>public model weights")] -. "first use only, then cached" .-> W1
    HF -.-> W2
    SW["Service worker (vite-plugin-pwa)<br/>app shell + model cache"] -.-> Main
```

**One rule shapes everything:** user media never leaves the device. The only network requests are the app's own files and public model weights from the Hugging Face hub, both cached by the service worker so later sessions work offline.

## Data flow, step by step

1. **Import.** The user drops a file (`components/useMedia.ts`, `lib/media.ts`). It stays a local `File`/`Blob`; projects and thumbnails go to IndexedDB (`state/persist.ts`).
2. **Transcribe.** Audio is decoded to 16 kHz mono (`engine/audio.ts`) and posted to the Whisper worker (`engine/worker.ts`, `engine/whisper.ts`). It uses the `onnx-community/whisper-*_timestamped` checkpoints for word-level timing, on WebGPU when available, WASM otherwise. `engine/regroup.ts` turns words into caption pages.
3. **Detect cuts.** `engine/silence.ts` and `engine/fillers.ts` mark dead air and filler words; `engine/cutlist.ts` turns them into kept ranges.
4. **Edit.** Every edit, whether a click on the timeline, a deletion in Text edit (`textedit/model.ts`) or an AI action, is expressed in **one cut model** (`EditorWord.cut` + `Project.autoCuts`). Preview, timeline and every exporter read the same model, so nothing drifts out of sync.
5. **Style.** `captions/presets.ts` defines the 37 styles; `captions/` also holds overlays, emoji, keywords, custom fonts and brand kits. `render/captions.ts` and `render/overlays.ts` draw a frame onto a Canvas 2D context, **the same code in the preview and in the export worker**, which is why exports match the preview pixel for pixel.
6. **AI.** `ai/clips.ts`, `ai/energy.ts`, `ai/segments.ts` score moments; `ai/worker.ts` runs translation and the small LLM; `ai/fx.ts` plans auto-zoom and SFX. Face tracking lives in `reframe/` (MediaPipe BlazeFace, self-hosted WASM) and saves a smoothed crop path on the project.
7. **Export.** `export/render-plan.ts` builds a structured-clonable plan (sources, kept ranges, styles, overlays, crop path, audio). `export/export.worker.ts` renders each frame with `render/` on an `OffscreenCanvas`, encodes with WebCodecs and muxes with Mediabunny (`export/webcodecs.ts`), and falls back to `export/ffmpeg.ts` (ffmpeg.wasm, self-hosted) when WebCodecs can't. `export/gif.ts` writes GIFs. Subtitle files come from `engine/exporters.ts`.

## Folder map

| Folder | Responsibility | React? |
|---|---|:-:|
| `src/engine/` | Whisper worker, audio decode, word timing, silence/filler detection, subtitle exporters | No |
| `src/ai/` | Clip scoring, translation, LLM hooks/titles, emphasis, auto-zoom/SFX planning | No (except `ai/ui`) |
| `src/reframe/` | Face detection and crop-path smoothing | No |
| `src/captions/` | Style presets, overlays, emoji, keywords, fonts, brand kits, subtitle parsing | No |
| `src/render/` | Canvas drawing of captions, overlays and the reframed frame (shared by preview and export) | No |
| `src/export/` | Export worker, render plan, WebCodecs/Mediabunny, ffmpeg.wasm fallback, GIF, presets | No |
| `src/sfx/` | Sound-effect bank, event placement, audio mixing | No |
| `src/textedit/`, `src/timeline/` | Edit-by-text and timeline edits over the cut model | Partly |
| `src/state/` | Project model, tiny external store, IndexedDB persistence | No |
| `src/app/` | App shell, player, command palette, shortcuts, theme, toasts | Yes |
| `src/components/` | Editor, preview, timeline, panels, landing, dashboard, mobile layout | Yes |
| `src/i18n/` | English, Bengali and Hindi strings, typed against `en.ts` | No |

Keeping the non-React folders pure makes them unit-testable in Vitest and reusable from Node (the Whisper pipeline already runs headless in `engine/__tests__/whisper.e2e.test.ts`).

## Key design decisions

| Decision | Why |
|---|---|
| **No server, ever** | Privacy is the product. It also means hosting costs nothing, so the app can stay free. |
| **Workers for heavy work** | Whisper, the LLM and export each get their own worker so the UI never freezes and each can be freed independently. |
| **One cut model** | Text edits, auto-cuts and timeline edits all write the same structure, so preview and every export agree. |
| **Shared renderer** | `render/` runs on the main thread for preview and on `OffscreenCanvas` in the export worker: what you see is what you export. |
| **WebGPU first, WASM fallback** | Fast on modern Chrome/Edge/Safari, still works everywhere else. |
| **Self-hosted runtimes** | ONNX Runtime WASM, ffmpeg.wasm, MediaPipe and fonts are bundled instead of loaded from CDNs, so the app works offline and has fewer third parties. |
| **Lazy model downloads** | Nothing big is downloaded until a feature needs it, and the size is shown first. |

## Testing

- **Unit (Vitest):** colocated `*.test.ts` and `__tests__/` folders. Pure modules are tested directly.
- **End-to-end (Playwright):** `e2e/` drives the production build: smoke, export UI, export API, AI, QA and accessibility checks.
- **CI:** lint, typecheck, unit tests and build on every PR (`.github/workflows/ci.yml`), plus CodeQL.

## Hosting

`dist/` is plain static files. The official instance deploys to GitHub Pages under `/ChhobiCut/` (`BASE_PATH`), and `vercel.json` covers Vercel. See [SELF_HOSTING.md](SELF_HOSTING.md). Do not serve with `Cross-Origin-Embedder-Policy: require-corp`, because Hugging Face responses lack CORP headers; use `credentialless` if you need cross-origin isolation.
