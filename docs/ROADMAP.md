# 🗺️ ChhobiCut roadmap

ChhobiCut is built in the open. The goal: the local-first video editor that takes the best ideas from the open-source AI editors (see the [comparison in the README](../README.md#-how-it-compares)) and runs them on your own device, in English, বাংলা and हिन्दी.

Want to help? Pick an item, open or find its issue, say you're on it, and read [CONTRIBUTING.md](../CONTRIBUTING.md).

## 🚧 In progress (wave 1)

Each track is built on its own branch and lands as a pull request.

| Track | What it adds | Branch |
|---|---|---|
| 🎞️ **NLE core** | Multi-track timeline (video / audio tracks, layers, keyframes, transitions), 16:9 + 9:16 sequences from one project, a diffable JSON project format, lossless trim / merge / remux | `feat/nle-core` |
| 🧩 **Local brain** | In-app agent panel; providers: WebLLM / transformers.js (WebGPU), Ollama, LM Studio, optional OpenRouter key; per-task models; proposals and a needs-review queue; the same tools over MCP | `feat/local-brain` |
| 👁️ **Vision** | Semantic footage search (CLIP), scene / shot detection, highlights, a local critic that reviews renders, subject-aware reframe that avoids captions | `feat/vision` |
| 🎨 **Motion & style** | HTML / canvas motion-graphics templates, kinetic type, 10+ named style packs, "edit mine like this", LUT (.cube) grading and scopes | `feat/motion-style` |
| 🔁 **Interop & trust** | FCPXML / EDL / Premiere XML / OTIO export, content credentials manifest, AI disclosure and a consent gate for voice / likeness features, offline voice commands, CLI / MCP parity | `feat/interop-trust` |
| 🪪 **Brand** | ChhobiCut identity, landing page, README, social cards, screenshots | `feat/brand` |

## ⏭️ Later

- Live collaboration (Yjs / WebRTC, peer to peer) and Git-style branch / review of edits
- ✅ Local dubbing and voiceover with a consent gate (docs/DUBBING.md). Next: dub mixed into the in-browser export, IndicTrans2 for Indic pairs, Kokoro voices, lip-sync
- Multicam sync, beat-synced cuts, local music generation
- Object removal / inpainting, talking-photo avatars (opt-in, disclosed)
- Screen recorder, AI B-roll from free archives (Archive.org, NASA, Wikimedia)
- Energy-aware rendering, a Tauri desktop build, a plugin system
- A low-end Android profile (4 GB RAM) and more UI languages (ta, te, mr, gu, kn, ml, or, pa, as, ur)

## ✅ Shipped

From the OpenCaptions engine: word-by-word captions in 37 animated styles · silence, filler and bad-take cutting · edit by text · 9:16 / 1:1 / 4:5 / 16:9 reframe with face tracking · auto-zoom and auto SFX · AI clips with virality scores, hook titles and hashtags · on-device dual-line translation · overlays, custom fonts and brand kits · MP4, GIF, transparent overlay, SRT, VTT, ASS and JSON export · pro audio (noise removal, −14 LUFS loudness, ducked music bed) · B-roll lane with Suggest B-roll · auto profanity censor · `chhobicut` CLI and MCP server · English, Bengali and Hindi UI · offline PWA. See the [CHANGELOG](../CHANGELOG.md).

## Non-goals

These would break the promise that makes ChhobiCut different:

- Uploading user media to a server, accounts, analytics or tracking
- AI features that only work with a paid key or a cloud account
- Paywalls, credits or watermarks
- Bundling AGPL, GPL or non-commercial code

## How items are ranked

Each candidate gets a **value** score (how much creators want it, 1–5) and a **feasibility** score (how well it runs locally on a mid-range laptop or phone, 1–5). The roadmap is sorted by value × feasibility, then adjusted for dependencies. Suggest something with a [feature request](https://github.com/aniruddhaadak80/ChhobiCut/issues/new?template=feature_request.yml).
