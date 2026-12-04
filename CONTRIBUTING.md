# Contributing to ChhobiCut

Thanks for helping build ChhobiCut, the local-first AI video editor. This guide gets you from clone to merged PR.

## Ground rules

- **Privacy first.** ChhobiCut never uploads user media. PRs that add a server round-trip, analytics, or third-party tracking will not be merged. Network requests are limited to the app itself and public model weights.
- **Keep it free.** No paywalls, sign-ins, or watermarks.
- **Local AI first.** Every AI feature must work with zero API keys (in-browser WebGPU / WASM, or a local Ollama / LM Studio). Cloud providers are optional, bring-your-own-key extras. Models load lazily with progress and are cached; low-end devices must degrade gracefully.
- **Permissive licences only.** No AGPL, GPL or non-commercial code bundled. Learn ideas from copyleft projects, never copy their code.
- Be kind. Everyone here follows the [Code of Conduct](CODE_OF_CONDUCT.md).

## Getting set up

Requirements: **Node.js 22+**, npm, and a Chromium browser for WebGPU testing.

```bash
git clone https://github.com/<you>/ChhobiCut.git
cd ChhobiCut
npm ci
npm run dev
```

Before you push:

```bash
npm run lint
npm run typecheck
npm test
npm run build
```

End-to-end tests (optional locally, they need browsers installed):

```bash
npx playwright install --with-deps chromium
npm run test:e2e
```

## Where things live

New here? [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) has a diagram and a 5-minute tour.

| Path | What |
|---|---|
| `src/engine/` | Whisper worker, audio decode, word timing, silence and filler detection, subtitle exporters. Pure TypeScript, no React. |
| `src/captions/` + `src/render/` | Caption style presets, overlays, fonts, brand kits, and the Canvas renderer shared by preview and export. |
| `src/ai/`, `src/reframe/`, `src/sfx/` | On-device AI (clips, translation, hook titles, auto-zoom), face tracking, sound effects. |
| `src/export/` | Export worker: WebCodecs + Mediabunny, ffmpeg.wasm fallback, GIF. |
| `src/textedit/`, `src/timeline/`, `src/state/` | Edit-by-text, timeline edits, the project model and IndexedDB persistence. |
| `src/components/`, `src/app/` | The React UI: editor, panels, landing, dashboard, command palette, mobile layout. |
| `src/i18n/` | English, Bengali and Hindi strings (typed against `en.ts`). |
| `e2e/` | Playwright end-to-end tests against the production build. |
| `scripts/` | Sample media, screenshot and demo GIF generators. |
| `public/` | Icons, PWA assets, `robots.txt`, `sitemap.xml`. |
| `docs/` | Architecture, roadmap, self-hosting, launch copy and README artwork. |
| `.github/` | CI, Pages deploy, CodeQL, release automation, issue and PR templates. |

## Good first contributions

- **A new caption style.** Styles are the most visible part of the app and a great first PR. Add a preset in `src/captions/presets.ts`, check it in the preview and an exported MP4, and include a short screen recording or GIF in the PR. Not sure what to build? Look at [`style`](https://github.com/aniruddhaadak80/ChhobiCut/labels/style) issues.
- **Translate the interface.** Add a language in `src/i18n/` ([#7](https://github.com/aniruddhaadak80/ChhobiCut/issues/7) explains how).
- **Filler words for your language.** Add the common fillers ("um", "eh", "matlab", "mane") for a language you speak in `src/engine/fillers.ts`, with tests.
- **Docs.** Fix anything unclear in the README or docs.
- Anything labelled [`good first issue`](https://github.com/aniruddhaadak80/ChhobiCut/labels/good%20first%20issue) or [`help wanted`](https://github.com/aniruddhaadak80/ChhobiCut/labels/help%20wanted). Bigger items are in the [roadmap](docs/ROADMAP.md).

Comment on an issue before you start so nobody duplicates work. If you go quiet for two weeks, someone else may pick it up.

### Labels

| Label | Meaning |
|---|---|
| `good first issue` | Small, well-scoped, a good way to learn the codebase |
| `help wanted` | We'd love outside help on this |
| `style` | Caption styles, templates, fonts, stickers |
| `ai` | On-device AI: Whisper, LLM, vision |
| `export` | MP4 / GIF / overlay / subtitle / project files |
| `i18n` | Interface translations and language support |
| `performance` | Speed, memory, long videos |
| `triage` | New, not yet reviewed by a maintainer |

## Regenerating screenshots and the demo GIF

```bash
npm run build
node scripts/screenshots.mjs   # docs/assets/screenshots/*.png and caption-demo.gif
node scripts/demo-gif.mjs      # docs/assets/demo.gif (kept under 5 MB)
```

Both need Playwright's Chromium (`npx playwright install chromium`, or set `CHROMIUM_PATH` for `demo-gif.mjs`) and `ffmpeg` on your PATH.

## Branches, commits and PRs

1. Fork and create a branch from `main`: `feat/neon-style`, `fix/srt-timestamps`.
2. Use [Conventional Commits](https://www.conventionalcommits.org/) so release notes write themselves:
   - `feat: add neon glow caption style`
   - `fix(engine): keep word timings after inline edit`
   - `docs: clarify self-hosting headers`
   - `chore(deps): bump vite`
3. Keep PRs focused. One feature or fix per PR.
4. Fill in the PR template, including screenshots for UI changes and the browsers you tested.
5. CI (lint, typecheck, tests, build) must pass.

## Testing caption timing

Timing bugs are the ones creators notice. When you touch the engine or export:

- Add a unit test next to the code (`*.test.ts`).
- Check an exported SRT in a real player (VLC or mpv) and confirm the burned-in MP4 stays in sync to the end of the clip.

## Reporting bugs and requesting features

Use the [issue templates](https://github.com/aniruddhaadak80/ChhobiCut/issues/new/choose). For bugs, include your browser and version, whether WebGPU was available, the model size, and the clip length. Never attach private footage; a short public sample is enough.

Security issues: please follow [SECURITY.md](SECURITY.md) instead of opening a public issue.

## License

By contributing, you agree that your contributions are licensed under the [MIT License](LICENSE).
