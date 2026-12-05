<!-- ChhobiCut README: artwork lives in docs/assets/*.svg (regenerate PNGs with npm run icons / npm run og) -->
<p align="center">
  <a href="https://aniruddhaadak80.github.io/ChhobiCut/">
    <img src="docs/assets/hero.svg" width="100%" alt="ChhobiCut (ছবিকাট): the local-first AI video editor. An editor window where an on-device agent cuts silences on a multi-track timeline while captions light up word by word."/>
  </a>
</p>

<h3 align="center">ChhobiCut (ছবিকাট) · the local-first AI video editor</h3>

<p align="center">
  <i>“Chhobi” (ছবি) is Bengali for <b>picture</b>. ChhobiCut cuts pictures, and keeps them on your device.</i>
</p>

<p align="center">
  <a href="https://aniruddhaadak80.github.io/ChhobiCut/"><img src="https://img.shields.io/badge/▶_Open_the_app-aniruddhaadak80.github.io/ChhobiCut-FACC15?style=for-the-badge&logo=githubpages&logoColor=FACC15&labelColor=0B0B12" alt="Open the live app"/></a>
  <a href="https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Faniruddhaadak80%2FChhobiCut"><img src="https://img.shields.io/badge/Deploy_your_own-0B0B12?style=for-the-badge&logo=vercel&logoColor=F97316" alt="Deploy your own on Vercel"/></a>
</p>

<p align="center">
  <a href="https://github.com/aniruddhaadak80/ChhobiCut/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/aniruddhaadak80/ChhobiCut/ci.yml?branch=main&style=flat-square&label=CI&logo=githubactions&logoColor=FACC15&labelColor=0B0B12" alt="CI status"/></a>
  <a href="https://github.com/aniruddhaadak80/ChhobiCut/actions/workflows/deploy-pages.yml"><img src="https://img.shields.io/github/actions/workflow/status/aniruddhaadak80/ChhobiCut/deploy-pages.yml?branch=main&style=flat-square&label=pages&logo=github&logoColor=F97316&labelColor=0B0B12" alt="Pages deploy"/></a>
  <a href="https://github.com/aniruddhaadak80/ChhobiCut/actions/workflows/codeql.yml"><img src="https://img.shields.io/github/actions/workflow/status/aniruddhaadak80/ChhobiCut/codeql.yml?branch=main&style=flat-square&label=CodeQL&logo=github&logoColor=22D3EE&labelColor=0B0B12" alt="CodeQL"/></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-FACC15?style=flat-square&labelColor=0B0B12" alt="MIT license"/></a>
  <br/>
  <img src="https://img.shields.io/badge/AI-on_your_device-10B981?style=flat-square&labelColor=0B0B12" alt="AI on your device"/>
  <img src="https://img.shields.io/badge/uploads-0_bytes-10B981?style=flat-square&labelColor=0B0B12" alt="0 bytes uploaded"/>
  <img src="https://img.shields.io/badge/API_keys-none_needed-10B981?style=flat-square&labelColor=0B0B12" alt="No API keys needed"/>
  <img src="https://img.shields.io/badge/MCP-server_included-EC4899?style=flat-square&labelColor=0B0B12" alt="MCP server included"/>
  <img src="https://img.shields.io/badge/UI-English_·_বাংলা_·_हिन्दी-F97316?style=flat-square&labelColor=0B0B12" alt="English, Bengali and Hindi interface"/>
  <img src="https://img.shields.io/badge/Whisper-WebGPU_·_WASM-22D3EE?style=flat-square&logo=webgpu&logoColor=22D3EE&labelColor=0B0B12" alt="Whisper on WebGPU with WASM fallback"/>
  <img src="https://img.shields.io/badge/PWA-offline_ready-10B981?style=flat-square&logo=pwa&logoColor=10B981&labelColor=0B0B12" alt="PWA, works offline"/>
  <br/>
  <a href="https://github.com/aniruddhaadak80/ChhobiCut/stargazers"><img src="https://img.shields.io/github/stars/aniruddhaadak80/ChhobiCut?style=flat-square&logo=github&color=FACC15&labelColor=0B0B12" alt="GitHub stars"/></a>
  <a href="https://github.com/aniruddhaadak80/ChhobiCut/issues"><img src="https://img.shields.io/github/issues/aniruddhaadak80/ChhobiCut?style=flat-square&color=22D3EE&labelColor=0B0B12" alt="Open issues"/></a>
  <a href="https://github.com/aniruddhaadak80/ChhobiCut/commits/main"><img src="https://img.shields.io/github/last-commit/aniruddhaadak80/ChhobiCut?style=flat-square&color=10B981&labelColor=0B0B12" alt="Last commit"/></a>
  <a href="CONTRIBUTING.md"><img src="https://img.shields.io/badge/PRs-welcome-EC4899?style=flat-square&labelColor=0B0B12" alt="PRs welcome"/></a>
</p>

<p align="center">
  <b>A free, open-source video editor where the AI runs on your own GPU.</b><br/>
  Captions in 90+ languages, edit the video by editing its text, cut silences, fillers and bad takes, face-tracking reframe,<br/>
  AI clips, pro audio, B-roll and MP4 export, in a browser tab, plus a CLI and an MCP server so AI agents can edit too.<br/>
  <b>No uploads. No API keys. No sign-up. No watermark.</b>
</p>

<p align="center">
  <a href="#-why-chhobicut">Why</a> ·
  <a href="#-features">Features</a> ·
  <a href="#-how-it-compares">Comparison</a> ·
  <a href="#-architecture">Architecture</a> ·
  <a href="#-quick-start">Quick start</a> ·
  <a href="#-ai-agents-mcp-and-cli">MCP &amp; CLI</a> ·
  <a href="#-roadmap">Roadmap</a> ·
  <a href="#-contributing">Contributing</a>
</p>

<p align="center"><img src="docs/assets/divider.svg" width="100%" alt=""/></p>

## 🎬 Demo

<p align="center">
  <a href="https://aniruddhaadak80.github.io/ChhobiCut/">
    <img src="docs/assets/demo.gif" width="92%" alt="Animated walkthrough: opening a sample clip, switching caption styles, auto-cutting silences, reframing to 9:16 and opening the export dialog"/>
  </a>
  <br/><sub>Recorded from the real app with <code>node scripts/demo-gif.mjs</code>. Nothing in this clip touched a server.</sub>
</p>

<table>
<tr>
<td width="50%"><img src="docs/assets/screenshots/landing-dark.png" alt="ChhobiCut landing page in the dark theme: the AI video editor that never uploads"/></td>
<td width="50%"><img src="docs/assets/screenshots/landing-light.png" alt="ChhobiCut landing page in the light theme"/></td>
</tr>
<tr>
<td><img src="docs/assets/screenshots/editor-dark.png" alt="The editor: video preview with live captions, transcript on the side"/></td>
<td><img src="docs/assets/screenshots/editor-textedit.png" alt="Text edit view: edit the video by editing the transcript, with one-click cleanup and find and replace"/></td>
</tr>
<tr>
<td><img src="docs/assets/screenshots/editor-cuts.png" alt="Timeline with silences and filler words marked for removal"/></td>
<td><img src="docs/assets/screenshots/editor-ai.png" alt="On-device AI panel: clip finder, caption translation, smart emphasis and emoji"/></td>
</tr>
<tr>
<td><img src="docs/assets/screenshots/editor-reframe.png" alt="Reframing to 1:1 with the neon caption style"/></td>
<td><img src="docs/assets/screenshots/export-dialog.png" alt="Export panel: TikTok, Reels and Shorts presets, MP4, GIF or transparent overlay, plus SRT, VTT, ASS and JSON"/></td>
</tr>
<tr>
<td><img src="docs/assets/screenshots/editor-highlight-light.png" alt="The editor in the light theme"/></td>
<td><img src="docs/assets/screenshots/command-palette.png" alt="Ctrl+K command palette listing actions and panels"/></td>
</tr>
<tr>
<td><img src="docs/assets/screenshots/editor-tracks.png" alt="Multi-track timeline: a keyframed title on a text track over the main edit and its audio, a 9:16 sequence in the preview and the clip inspector"/></td>
<td><img src="docs/assets/screenshots/lossless-cut.png" alt="Lossless cut: a segment list with a keyframe warning, snap to keyframe, merge and chapter export"/></td>
</tr>
</table>

<p align="center">
  <img src="docs/assets/screenshots/mobile-landing.png" width="28%" alt="ChhobiCut landing page on a phone"/>
  &nbsp;&nbsp;
  <img src="docs/assets/screenshots/mobile-editor.png" width="28%" alt="ChhobiCut editor on a phone with the bottom tab bar"/>
</p>

<p align="center"><img src="docs/assets/divider.svg" width="100%" alt=""/></p>

## 💡 Why ChhobiCut

Most AI video editors are a thin client for somebody else's GPU: your footage goes up, credits come down. The open-source wave of 2026 fixed the licence but usually not the cloud: many need a paid coding agent, an API key or a desktop install before the first cut.

ChhobiCut makes five promises, and is honest about where each one stands today:

| Promise | What it means | Status |
|---|---|:-:|
| 🧠 **Local AI, zero API keys** | Whisper, translation, clip scoring and face tracking run in the browser on WebGPU or WebAssembly. Models download once, are cached by the service worker and then work offline. | ✅ Available |
| 🤖 **Agent-native** | A `chhobicut` CLI and a stdio **MCP server** give Claude, Cursor or any MCP client the same engine: transcribe, cut, caption, find clips, export. On your machine. | ✅ Available |
| 🇮🇳 **Indic-first** | The whole UI in English, বাংলা and हिन्दी, Noto fonts bundled for correct conjuncts, filler / censor / keyword rules for Bengali, Hindi, Hinglish and Banglish. | ✅ Available |
| ✨ **Motion graphics** | 37 kinetic caption styles, 10 motion-graphics templates that render the same in preview and export, 14 one-click style packs, colour grading with LUTs and scopes, auto-zoom punch-ins, Ken Burns. Keyframes are next. | ✅ Available |
| ⚡ **Lossless when it can be** | Trim, merge and remux without re-encoding, for instant rough cuts of long recordings at full quality. | ✅ Available |

ChhobiCut is **built on the [OpenCaptions](https://github.com/aniruddhaadak80/OpenCaptions) engine** (same author, MIT), which supplies the captioning, timing, rendering and export core. ChhobiCut grows it into a full editor.

<p align="center"><img src="docs/assets/divider.svg" width="100%" alt=""/></p>

## ✨ Features

| Area | What you get | Status |
|---|---|:-:|
| 💬 **Captions** | Word-by-word captions from on-device Whisper (90+ languages, auto-detect), **37 animated styles** in a searchable gallery, per-word colour and size, drag anywhere, custom fonts, shareable **brand kits** | ✅ |
| 📝 **Edit by text** | Select words and press Delete to cut them from the video; one-click **Clean up** of fillers, stutters, pauses and **bad takes**; find & replace; split / merge lines; speaker labels; J/K/L shuttle | ✅ |
| ✂️ **Smart cuts** | Silence and filler detection from word timings, reviewed on the timeline before export | ✅ |
| 📐 **Reframe** | 9:16, 1:1, 4:5, 16:9 or original; **face-tracking auto-reframe** (MediaPipe BlazeFace, on-device) with a smoothed crop path; **auto-zoom** punch-ins on key words | ✅ |
| 🎯 **AI clips** | Finds the strongest 15–60 s moments by hook, completeness, keywords, vocal energy and pace, with a virality breakdown, hook titles, hashtags and batch export | ✅ |
| 🌐 **Translation** | On-device caption translation (Opus-MT / NLLB) as a dual-line subtitle or a replacement | ✅ |
| 🗣️ **Dubbing & voiceover** | Translate and re-voice speech on-device (MMS-TTS for বাংলা, हिन्दी, English and 9 more; WebGPU with WASM fallback; or local Ollama for translation), every line fitted to the original timing with pitch-kept speed-up, original audio ducked underneath, consent gate and licence notice; CLI `dub` and MCP `dub` ([docs](docs/DUBBING.md)) | ✅ |
| 🎙️ **Pro audio** | RNNoise noise removal, loudness normalisation to −14 / −16 LUFS with a true-peak limiter, a music bed that ducks under speech, auto sound effects on cuts and zooms | ✅ |
| 🖼️ **B-roll** | Images, GIFs and clips as full screen, picture-in-picture or split screen, with transitions and Ken Burns; **Suggest B-roll** marks slots at key words | ✅ |
| 🔎 **Footage search + auto B-roll** | Search your own clips by what they show (on-device CLIP/SigLIP, nothing uploaded) and let B-roll follow your words: sentences matched to library shots on V2, reviewed in the agent queue. [Docs](docs/SEMANTIC_SEARCH.md) | ✅ |
| 🤬 **Auto censor** | Bleep, mute or star swear words in English, Hindi and Bengali (native script and romanised), in audio, captions and subtitle files | ✅ |
| 📦 **Export** | MP4 with burned-in captions, looping GIF, transparent captions-only WebM overlay, SRT / VTT / ASS / JSON; TikTok / Reels / Shorts presets; rendering in a Web Worker (WebCodecs + Mediabunny, ffmpeg.wasm fallback) | ✅ |
| 🤖 **Agents** | `chhobicut` CLI and stdio MCP server: `transcribe`, `list_styles`, `caption_video`, `cut_silences`, `export_subtitles`, `find_clips`, `dub`, `beat_sync`, `export_timeline`, `export_chapters`, `import_timeline`, `read_provenance` | ✅ |
| 🇮🇳 **Languages** | English, বাংলা and हिन्दी UI and landing pages, self-hosted Noto Sans Bengali / Devanagari | ✅ |
| 📴 **Offline & private** | Installable PWA; projects in IndexedDB; no accounts, analytics, cookies or third-party scripts | ✅ |
| 🛟 **Crash-safe** | Autosave to IndexedDB (flushed when the tab is hidden or closed), **crash restore** after a killed tab or out-of-memory, error boundaries that contain a broken panel (or the Agent) with a friendly retry instead of a blank screen, and a **storage-full warning** before work goes unsaved ([docs](docs/RESILIENCE.md)) | ✅ |
| 📱 **Phones** | Bottom tab bar and draggable bottom sheets for every panel; light, dark or system theme | ✅ |
| 🎞️ **Multi-track timeline** | Unlimited video / audio / text tracks as layers; move, trim, split, **ripple** and **snap**; track lock / mute / solo / hide; **keyframes** with easing; dissolve, dip, push, wipe and zoom **transitions**; 16:9 and 9:16 **sequences** in one project; undo / redo; one compositor for preview and export; versioned, diffable JSON project file ([docs](docs/NLE.md)) | ✅ |
| 🧩 **Edit agent (local brain)** | Chat to edit in English, বাংলা or हिन्दी. A Director + Editor / Captioner / Sound / Colorist swarm on an **in-browser LLM** (transformers.js, WebGPU → WASM), **Ollama**, **LM Studio** or optional BYOK cloud; **works with zero models** via a rule planner; every edit waits in a **Needs review** queue with before → after and per-edit revert; the same typed tools over MCP ([docs](docs/AGENT.md)) | ✅ |
| 👁️ **Vision critic** | Ask *"review my edit"*: frames are checked **on this device** for black frames, jump cuts, captions over faces, low contrast, shake and off-brand colours, with timestamps and one-click fixes in **Needs review**; `describe_frame` with a local VLM (Ollama or in-browser Florence-2); also `chhobicut critique` and MCP ([docs](docs/VISION.md)) | ✅ |
| 👁️ **Vision** | Semantic footage search, shot detection, highlights, a local critic that reviews renders | 🚧 |
| 🎨 **Motion & grade** | Canvas motion graphics identical in preview and export (title cards, lower thirds, callouts, chapter bars, kinetic type, counters, stat cards, bar-chart race, Bengali / Hindi safe); **14 style packs** (Bollywood Masala, Kolkata Film Noir…); **"Edit mine like this"** matches a reference reel's pacing and look; `.cube` LUTs, camera-log presets, wheels, curves and WebGL waveform / vectorscope / histogram ([docs](docs/MOTION.md)) | ✅ |
| 🥁 **Beat-synced auto-cut** | On-device beat / tempo / bar detection (no upload, no GPL code): snap cuts, transitions and title pops to the beat with beat markers, or cut an energy-based highlight montage to a song; also `chhobicut beat-sync` and the `beat_sync` MCP tool ([docs](docs/BEAT_SYNC.md)) | ✅ |
| 🧹 **Smart cleanup + chapters** | Fillers (en / বাংলা / हिन्दी / Hinglish), long pauses with threshold + padding, retakes (keeps the last) and stutters as a reviewable list with per-cut toggles and one-step undo; auto chapters on the edited timeline and a YouTube kit (titles, description with timestamps, tags); agent, MCP `clean_media` / `chapters`, CLI `clean` / `chapters` ([docs](docs/CLEANUP.md)) | ✅ |
| 🤝 **Live collaboration, no server** | Edit one project together in real time: Yjs CRDT synced peer-to-peer over WebRTC, end-to-end encrypted (key only in the link's `#fragment`), offline-first with IndexedDB, coloured collaborator playheads; media never leaves anyone's device; self-hostable signaling ([docs](docs/COLLAB.md)) | ✅ |
| 🌳 **Branching history** | Undo tree with a visual branch picker: undo, try something else, and jump back to any earlier version or abandoned branch ([docs](docs/COLLAB.md#history-tree-srccollabundo-treets-srccollabhistoryts)) | ✅ |
| ⚡ **Lossless mode** | LosslessCut-style trim, merge and remux without re-encoding (MP4 / MOV / MKV / WebM), keyframe warnings with snap-to-keyframe, chapter export (WebVTT, FFmetadata, YouTube) ([docs](docs/NLE.md#lossless-cut)) | ✅ |
| 🔁 **Interop & trust** | FCPXML 1.10 / Premiere XML / CMX3600 EDL / OTIO export and import (safe XML reader, zod-validated), chapters, Content Credentials manifest with optional “AI-edited” badge, consent gate for synthetic likeness ([docs/INTEROP.md](docs/INTEROP.md), [docs/RESPONSIBLE_AI.md](docs/RESPONSIBLE_AI.md)) | ✅ |
| 🗣️ **Voice commands** | Hold **V** or the mic and speak in English, বাংলা or हिन्दी: cut silence, remove fillers, reframe, add captions, undo, export; recognised offline ([docs/VOICE.md](docs/VOICE.md)) | ✅ |

✅ shipped on `main` · 🚧 being built now (see the [roadmap](#-roadmap)). The 🚧 rows are not available yet; this table is updated as each lands.

<p align="center"><img src="docs/assets/divider.svg" width="100%" alt=""/></p>

## 🆚 How it compares

### Against other open-source AI video editors

ChhobiCut studied 16 open-source video editing projects (README and licence read on 2026-12-04). Each one does something better than we do today; this table is about the things ChhobiCut cares most about. Ideas are learned, never code: ChhobiCut is MIT and copies nothing from AGPL / GPL projects.

| Project | Licence | Runs as | Use with no install | AI with no API key / paid agent | Agent interface | Indic UI | Lossless cuts |
|---|---|---|:-:|:-:|---|:-:|:-:|
| **ChhobiCut** | **MIT** | **Browser PWA + Node CLI** | **✅** | **✅ WebGPU / WASM** | **CLI + MCP (stdio)** | **✅ bn · hi** | ✅ |
| [HyperFrames](https://github.com/heygen-com/hyperframes) | Apache-2.0 | Node CLI, desktop app, hosted | – | 🟡 local render; generation via HeyGen | Agent skills + CLI | – | – |
| [OpenMontage](https://github.com/OpenMontageInc/OpenMontage) | AGPL-3.0 | Python, driven by a coding agent | – | 🟡 keys optional, more keys unlock more tools | Coding-agent pipelines | – | – |
| [video-use](https://github.com/browser-use/video-use) | MIT | Python skill for coding agents | – | – needs an ElevenLabs key | Claude Code / Codex skill | – | – |
| [Palmier Pro](https://github.com/palmier-io/palmier-pro) | GPL-3.0 (≤ v0.7.6), later proprietary | macOS app (Swift) | – | – cloud generation models | MCP (HTTP) + in-app agent | – | – |
| [OpenFilm](https://github.com/openfilm/openfilm) | MIT | Desktop app + agent skill | – | – uses a coding agent | Agent skill, live shared project | – | – |
| [OpenCut](https://github.com/OpenCut-app/OpenCut) | MIT | Web (classic); rewrite with Rust core in progress | ✅ classic web | n/a (no AI) | MCP planned in rewrite | – | – |
| [OpenChatCut](https://github.com/0xsline/OpenChatCut) | AGPL-3.0 | Local-first web app, desktop edition | – | 🟡 agents are Codex / Claude / built-in | MCP + built-in agent | – | – |
| [Pireel](https://github.com/pireel/pireel) | AGPL-3.0 | Embeddable React editor | ✅ example app | – host supplies AI services | Agent bridge port | – | – |
| [ChatCut agent-plugin](https://github.com/ChatCut-Inc/agent-plugin) | Apache-2.0 (plugin) | Plugin for ChatCut Desktop / Web | – | – ChatCut account | MCP for many agents | – | – |
| [Timeline Studio](https://github.com/MartinDelophy/ai-video-editor) | MIT | Browser, local-first | ✅ | ✅ WebGPU music, voice, repair | WebMCP + headless runner | – | – |
| [ghost-editor](https://github.com/kurbaitaev/ghost-editor) | MIT | Claude Code / Codex skill on a Mac | – | – uses a coding agent | Agent skill | – | – |
| [Scarlet](https://github.com/Forward-Future/scarlet) | MIT | Desktop (macOS, Windows, Linux) | – | 🟡 Ollama / LM Studio, or your Claude / Codex / Gemini plan | MCP + in-app agent | – | – |
| [CartCut](https://github.com/cartesiancs/cartcut) | MIT | Web demo + desktop | 🟡 limited demo | ? not stated | MCP + Claude Code plugin | – | – |
| [FableCut](https://github.com/ronak-create/FableCut) | MIT | Browser UI + `npx` Node server | – | n/a (agent brings its own model) | MCP + REST, JSON project | – | – |
| [Open Edit (VEED)](https://github.com/veedstudio/open-edit) | Apache-2.0 | CLI + agent skill | – | 🟡 local WhisperX, or VEED cloud | CLI + agent skill | – | – |
| [LosslessCut](https://github.com/mifi/lossless-cut) | GPL-2.0 | Desktop (Electron) | – | n/a (no AI) | CLI + HTTP API | – | ✅ its core feature |

<sub>✅ yes · 🟡 partly · – no or not documented in the project's README · ? not stated · n/a not applicable. "Indic UI" means a Bengali or Hindi app interface; several projects translate their README into বাংলা or हिन्दी, which is not counted. Corrections welcome in an issue.</sub>

**Where others are ahead today, honestly:** more mature multi-track editing (OpenCut, FableCut, Timeline Studio, CartCut, OpenChatCut, Palmier Pro) and a desktop-grade lossless cutter with every ffmpeg format (LosslessCut), generative video, voice and music (HyperFrames, OpenMontage, Palmier Pro, Timeline Studio), HTML motion graphics (HyperFrames, ghost-editor), native desktop apps and live human + agent co-editing (OpenFilm, Scarlet, FableCut). Several of these are exactly what ChhobiCut is building next.

**Where ChhobiCut leads:** it is the only one in this list that combines a no-install browser app, AI that needs no key, account or paid agent, an MCP server, and an interface in Bengali and Hindi, under MIT.

### Against paid caption tools

<p align="center"><img src="docs/assets/comparison.svg" width="100%" alt="Monthly price comparison: OpusClip Pro $29, Descript $24, Submagic $19, OpusClip Starter $15, ChhobiCut $0"/></p>

| | **ChhobiCut** | Submagic | OpusClip | Descript | Captions |
|---|:-:|:-:|:-:|:-:|:-:|
| **Cheapest plan, per year** | 🟢 **$0** | $144<br/><sub>Starter, billed yearly</sub> | $174<br/><sub>Pro, billed yearly</sub> | $192<br/><sub>Hobbyist, billed yearly</sub> | ~$360<br/><sub>Max, $29.99/mo</sub> |
| Watermark | 🟢 Never | – (free trial can't export video) | On the free tier | On the free tier | – |
| Account required | 🟢 Never | Yes | Yes | Yes | Yes |
| Where your video is processed | 🟢 **Your device** | Their cloud | Their cloud | Their cloud | Their cloud |
| Works offline | 🟢 Yes (PWA) | No | No | Partly | No |
| Pro NLE timeline export | 🟢 FCPXML · Premiere XML · EDL · OTIO | – | XML (Pro) | Timeline export (paid) | – |
| Content Credentials (AI disclosure) | 🟢 Manifest + optional badge | – | – | – | – |
| Open source, self-hostable | 🟢 MIT | No | No | No | No |

<sub>US list prices read on the vendors' own pricing pages on 2026-12-04: <a href="https://www.submagic.co/pricing">submagic.co/pricing</a>, <a href="https://www.opus.pro/pricing">opus.pro/pricing</a>, <a href="https://www.descript.com/pricing">descript.com/pricing</a>, <a href="https://www.captions.ai/pricing">captions.ai/pricing</a>. Prices change and differ by country. Paid tools also do things ChhobiCut doesn't yet (voice cloning and lip-sync, eye-contact fix, stock libraries, team workspaces).</sub>

<p align="center"><img src="docs/assets/divider.svg" width="100%" alt=""/></p>

## 🏗️ Architecture

```mermaid
%%{init: {'theme':'base','themeVariables':{'fontFamily':'system-ui, sans-serif','lineColor':'#FACC15','primaryTextColor':'#F5F5F4','clusterBkg':'#0B0B12','clusterBorder':'#F97316','titleColor':'#FACC15'}}}%%
flowchart LR
    U["🎥 Your footage<br/>MP4 · MOV · WebM"]:::user --> APP
    subgraph DEV["💻 Your device: nothing leaves it"]
        direction LR
        subgraph APP["🌐 Browser tab (PWA)"]
            direction TB
            UI["✏️ Editor UI<br/>transcript · timeline · panels<br/>en · bn · hi"]:::ui
            ENG["⚙️ OpenCaptions engine<br/>word timing · cuts · caption layout"]:::step
            AI["🧠 On-device AI workers<br/>Whisper · Opus-MT/NLLB · BlazeFace · RNNoise<br/>WebGPU → WASM"]:::ai
            REN["🎞️ Render worker<br/>Canvas · WebCodecs · Mediabunny<br/>ffmpeg.wasm fallback"]:::step
            DB[("🗂️ IndexedDB<br/>projects")]:::store
            UI <--> ENG
            ENG <--> AI
            ENG --> REN
            UI <--> DB
        end
        subgraph NODE["🖥️ Node: packages/cli"]
            direction TB
            CLI["chhobicut CLI"]:::step
            MCP["MCP server (stdio)"]:::step
            NENG["same engine + renderer<br/>Whisper · ffmpeg · @napi-rs/canvas"]:::ai
            CLI --> NENG
            MCP --> NENG
        end
        AG["🤖 Claude · Cursor · any MCP client"]:::user --> MCP
        OLL["🦙 Ollama / LM Studio<br/>(optional local brain)"]:::step -.-> APP
    end
    SW["🛰️ Service worker<br/>app + model cache"]:::store -.-> AI
    HF["📦 Public model weights<br/>Hugging Face hub, fetched once"]:::net -.-> SW
    REN --> OUT["💾 MP4 · GIF · WebM overlay<br/>SRT · VTT · ASS · JSON"]:::out
    NENG --> OUT
    classDef user fill:#0B0B12,stroke:#22D3EE,color:#F5F5F4,stroke-width:2px
    classDef step fill:#14101F,stroke:#FACC15,color:#F5F5F4,stroke-width:2px
    classDef ai fill:#14101F,stroke:#EC4899,color:#F5F5F4,stroke-width:2px
    classDef ui fill:#FACC15,stroke:#FDE68A,color:#0B0B12,stroke-width:2px
    classDef out fill:#10B981,stroke:#A7F3D0,color:#0B0B12,stroke-width:2px
    classDef store fill:#0B0B12,stroke:#A8A29E,color:#F5F5F4,stroke-dasharray:4 3
    classDef net fill:#0B0B12,stroke:#78716C,color:#D6D3D1,stroke-dasharray:4 3
    classDef planned fill:#0B0B12,stroke:#F97316,color:#D6D3D1,stroke-dasharray:6 4
```

The only network requests are the app's own files and, on first use, public model weights from the Hugging Face hub. Both are cached, so later runs work offline. A deeper tour is in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

<p align="center"><img src="docs/assets/divider.svg" width="100%" alt=""/></p>

## 🚀 Quick start

**Just use it:** open [aniruddhaadak80.github.io/ChhobiCut](https://aniruddhaadak80.github.io/ChhobiCut/), drop a video, press **Transcribe**. The first run downloads a Whisper model once (about 45 MB for *tiny*, 80–100 MB for *base*); after that it is cached. Install it from the browser menu to use it offline.

**Run it locally** (Node.js 22+):

```bash
git clone https://github.com/aniruddhaadak80/ChhobiCut.git
cd ChhobiCut
npm ci
npm run dev        # http://localhost:5173
```

| Script | What it does |
|---|---|
| `npm run dev` | Vite dev server with hot reload |
| `npm run build` | Type-check, build to `dist/` and prerender the public pages |
| `npm run build:pages` | Build with base path `/ChhobiCut/` for GitHub Pages |
| `npm run lint` · `npm run typecheck` · `npm test` | ESLint · TypeScript · Vitest |
| `npm run test:e2e` | Playwright end-to-end tests (all of `e2e/`; CI runs them on every PR in three Chromium shards and keeps traces) |
| `npm run build:cli` · `npm run test:cli` | Bundle and test the CLI / MCP server |
| `npm run icons` · `npm run og` · `npm run screenshots` | Regenerate app icons, Open Graph cards and README screenshots |

### Browser support

| Browser | AI backend | Notes |
|---|---|---|
| Chrome / Edge 113+ (desktop) | ⚡ WebGPU | Fastest |
| Chrome on Android | ⚡ WebGPU on supported GPUs, else WASM | Use `tiny` or `base` on phones |
| Firefox | ⚡ WebGPU on Windows (141+), else 🐢 WASM | Works everywhere, slower on WASM |
| Safari (macOS / iOS) | ⚡ WebGPU on Safari 26+, else 🐢 WASM | Keep clips short on iPhone |

## 🤖 AI agents: in-app agent, MCP and CLI

**In the editor:** press **Agent** and type *"cut the silences, add lofi music, make it a 30 second vertical short"*. The agent picks the best brain it can find on your machine and never uploads your video:

| Brain | Needs | Default |
|---|---|---|
| 📏 Rule planner | nothing | ✅ always available, English / বাংলা / हिन्दी / Hinglish |
| 🌐 In-browser LLM | one cached download (SmolLM2 360M, Qwen2.5 0.5B / 1.5B, Qwen3 0.6B) | opt-in |
| 🦙 Ollama | `ollama serve` on `localhost:11434` | auto-detected |
| 🧪 LM Studio / OpenAI-compatible | local server on `localhost:1234` | auto-detected |
| 🔑 BYOK cloud | your OpenRouter / OpenAI / Gemini key (kept in this browser only) | off |

```mermaid
flowchart LR
    P["💬 Prompt"] --> D["🎬 Director"]
    D --> E["✂️ Editor"] & C["💬 Captioner"] & S["🎵 Sound"] & K["🎨 Colorist"]
    E & C & S & K --> T["🧰 Typed tool registry<br/>(shared with MCP)"]
    T --> Q["📝 Needs review<br/>before → after"]
    Q -->|keep| U["↩️ one undo step"]
```


The browser app and the terminal share one engine, so an agent gets the same captions, cuts and styles you do, locally, with no API key.

**MCP** (Claude Desktop, Claude Code, Cursor, Windsurf, Zed, …):

```bash
npm ci && npm run build:cli
claude mcp add chhobicut -- node /absolute/path/to/ChhobiCut/packages/cli/dist/mcp.mjs
```

```json
{
  "mcpServers": {
    "chhobicut": { "command": "node", "args": ["/absolute/path/to/ChhobiCut/packages/cli/dist/mcp.mjs"] }
  }
}
```

Tools: `transcribe`, `list_styles`, `caption_video`, `cut_silences`, `export_subtitles`, `find_clips`, `dub`, `beat_sync`, `export_timeline`, `export_chapters`, `import_timeline`, `read_provenance`, plus the in-app edit agent's typed tool registry: `edit_tools`, `edit_<tool>` (17 editor actions), `plan_edit` and `render_project` on `<video>.chhobicut.json` project files ([docs/AGENT.md](docs/AGENT.md)). Try: *"Transcribe ~/Videos/talk.mp4, cut the bad takes and fillers, and make a 9:16 version with the Beast style."*

**CLI** (needs `ffmpeg` on `PATH`):

```bash
node packages/cli/dist/cli.mjs transcribe talk.mp4 -m small -l bn
node packages/cli/dist/cli.mjs caption talk.mp4 -t talk.transcript.json -s beast --aspect 9:16 --cut-all -o short.mp4
node packages/cli/dist/cli.mjs clips talk.mp4 -t talk.transcript.json --min 20 --max 45 --count 3 --json
node packages/cli/dist/cli.mjs dub talk.mp4 -t talk.transcript.json --to bn --consent --accept-license
node packages/cli/dist/cli.mjs export talk.mp4 -t talk.transcript.json -f fcpxml   # also xmeml, edl, otio, chapters
node packages/cli/dist/cli.mjs provenance short.mp4   # read its Content Credentials
```

Full guides: [docs/MCP.md](docs/MCP.md) and [docs/CLI.md](docs/CLI.md). The package is not on npm yet.

<p align="center"><img src="docs/assets/divider.svg" width="100%" alt=""/></p>

## 🔐 Privacy and security

ChhobiCut is private by architecture: there is no server that could receive your video.

| | |
|---|---|
| 🎥 **Your media** | Read from disk into memory, processed in Web Workers, saved only in your browser's IndexedDB. Never uploaded. |
| 🧠 **AI models** | Run on your CPU/GPU. Weights are public files, downloaded once and cached. |
| 🌐 **Network** | The app's static files and public model weights. Nothing else. Check DevTools → Network. |
| 📊 **Tracking** | None: no analytics, cookies, fingerprinting or third-party scripts. A strict Content-Security-Policy with **Trusted Types** makes DOM script injection impossible. |
| 🧪 **Untrusted files** | Every imported file (captions, transcripts, projects, brand kits, LUTs) is size-limited and schema-validated, and every parser is fuzzed nightly. See [input validation](docs/INPUT_VALIDATION.md). |
| 🛡️ **Supply chain** | ONNX Runtime, ffmpeg.wasm, MediaPipe and fonts are self-hosted. Zero known npm vulnerabilities, every CI action pinned to a commit SHA with read-only tokens; CodeQL, Scorecard and Dependabot run on every change. See the [threat model](SECURITY.md#threat-model). |

Found a vulnerability? Report it privately through [GitHub's private vulnerability reporting](https://github.com/aniruddhaadak80/ChhobiCut/security/advisories/new). See [SECURITY.md](SECURITY.md).

## ☁️ Self-hosting

ChhobiCut is a static site. GitHub Pages (Settings → Pages → Source: **GitHub Actions**, then push to `main`), Vercel ([one click](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Faniruddhaadak80%2FChhobiCut)) or any static host works. Full guide: [docs/SELF_HOSTING.md](docs/SELF_HOSTING.md).

## 🗺️ Roadmap

Being built now (wave 1, each in its own pull request):

- [x] 🎞️ **NLE core:** multi-track timeline (video / audio tracks, layers, keyframes, transitions), 16:9 + 9:16 sequences, diffable JSON project format, lossless trim / merge / remux
- [x] 🧩 **Local brain:** in-app agent panel on WebLLM / transformers.js (WebGPU), Ollama, LM Studio, optional OpenRouter key; reviewable proposals; the same tools over MCP
- [ ] 👁️ **Vision:** semantic footage search (CLIP), shot detection, highlights, local critic of renders, subject-aware reframe that avoids captions
- [x] 🎨 **Motion & style:** HTML / canvas motion templates, kinetic type, named style packs, "edit mine like this", LUT grading and scopes
- [x] 🔁 **Interop & trust:** FCPXML / EDL / Premiere XML / OTIO export, content credentials, AI disclosure and consent gates, offline voice commands, CLI / MCP parity

Later: live collaboration (Yjs / WebRTC), lip-sync for dubs, multicam sync, beat-synced cuts, object removal, a Tauri desktop build, a plugin system and a low-end Android profile. Details in [docs/ROADMAP.md](docs/ROADMAP.md).

## 🤝 Contributing

Contributions of every size are welcome: a caption style, a bug fix, a translation (we especially want more Indian languages), a better sentence in this README.

1. Read [CONTRIBUTING.md](CONTRIBUTING.md), the [Code of Conduct](CODE_OF_CONDUCT.md) and [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).
2. Pick an [open issue](https://github.com/aniruddhaadak80/ChhobiCut/issues) or a roadmap item and say you're on it.
3. Fork, branch, run `npm run lint && npm run typecheck && npm test`, open a pull request.

Ground rules: every AI feature must work with zero API keys, nothing may upload user media, and dependencies must be permissively licensed (no AGPL / GPL / non-commercial code bundled).

<a href="https://github.com/aniruddhaadak80/ChhobiCut/graphs/contributors"><img src="https://contrib.rocks/image?repo=aniruddhaadak80/ChhobiCut" alt="Contributors"/></a>

## ❓ FAQ

<details>
<summary><b>Is it really free? What's the catch?</b></summary>
<br/>
No catch. The app runs on your hardware, so there is no server bill to pass on. It is MIT licensed.
</details>

<details>
<summary><b>Does my video get uploaded anywhere?</b></summary>
<br/>
No. Open your browser's network tab while you work: the only downloads are the app and, the first time, the model weights.
</details>

<details>
<summary><b>How is ChhobiCut related to OpenCaptions?</b></summary>
<br/>
ChhobiCut is built on the <a href="https://github.com/aniruddhaadak80/OpenCaptions">OpenCaptions</a> engine by the same author. OpenCaptions stays focused on captions; ChhobiCut grows the same engine into a full local-first video editor.
</details>

<details>
<summary><b>How do I say it?</b></summary>
<br/>
<i>CHOH-bee-cut</i>. ছবি (chhobi) means picture or photo in Bengali; ছবিকাট is "picture cut".
</details>

<details>
<summary><b>Can I use the exported videos commercially?</b></summary>
<br/>
Yes. Your videos are yours. No watermark, no attribution required.
</details>

## 👤 Built by

<p align="center">
  <a href="https://github.com/aniruddhaadak80"><img src="https://img.shields.io/badge/GitHub-aniruddhaadak80-FACC15?style=for-the-badge&logo=github&logoColor=FACC15&labelColor=0B0B12" alt="GitHub"/></a>
  <a href="https://dev.to/aniruddhaadak"><img src="https://img.shields.io/badge/DEV-aniruddhaadak-F5F5F4?style=for-the-badge&logo=devdotto&logoColor=F5F5F4&labelColor=0B0B12" alt="DEV"/></a>
</p>

**Aniruddha Adak** is an open-source developer and AI agent engineer from West Bengal, India.

## 🙏 Credits

Built on the [OpenCaptions](https://github.com/aniruddhaadak80/OpenCaptions) engine. Thanks to [OpenAI Whisper](https://github.com/openai/whisper) · [Transformers.js](https://huggingface.co/docs/transformers.js) · [ONNX Runtime Web](https://onnxruntime.ai) · [ffmpeg.wasm](https://ffmpegwasm.netlify.app) · [Mediabunny](https://mediabunny.dev) · [MediaPipe](https://ai.google.dev/edge/mediapipe) · [RNNoise](https://jmvalin.ca/demo/rnnoise/) · [Noto fonts](https://fonts.google.com/noto) · [Vite](https://vite.dev) · [React](https://react.dev) · [Tailwind CSS](https://tailwindcss.com). The logo is the Bengali letter ছ from Noto Sans Bengali (SIL Open Font License).

## 📚 Citing

GitHub's **Cite this repository** button uses [CITATION.cff](CITATION.cff).

## 📄 License

[MIT](LICENSE) © 2026 [Aniruddha Adak](https://github.com/aniruddhaadak80)

<p align="center">
  <b>If ChhobiCut keeps your footage yours, please <a href="https://github.com/aniruddhaadak80/ChhobiCut">⭐ star the repo</a>.</b><br/>
  <sub><a href="https://aniruddhaadak80.github.io/ChhobiCut/">aniruddhaadak80.github.io/ChhobiCut</a></sub>
</p>
