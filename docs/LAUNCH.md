# ChhobiCut launch kit

Drafts for announcing ChhobiCut. Review and edit before posting anything; nothing here is posted automatically.

Links used throughout:

- App: https://aniruddhaadak80.github.io/ChhobiCut/
- Repo: https://github.com/aniruddhaadak80/ChhobiCut
- Engine: https://github.com/aniruddhaadak80/OpenCaptions

Media to attach: `docs/assets/social-preview.png` (1280×640), `docs/assets/demo.gif`, `docs/assets/screenshots/landing-dark.png`, `docs/assets/screenshots/editor-textedit.png`, `docs/assets/screenshots/mobile-editor.png`.

Only claim what is on `main` when you post. The README feature table marks what is shipped (✅) and what is still being built (🚧).

---

## One-liners

- **Tagline (≤ 60 chars):** The local-first AI video editor. Nothing uploads.
- **Short:** ChhobiCut (ছবিকাট) is a free, open-source video editor where the AI runs on your own GPU: captions in 90+ languages, edit by text, smart cuts, reframing, and an MCP server for AI agents.
- **Name story:** ছবি (chhobi) is Bengali for picture. ChhobiCut cuts pictures, and keeps them on your device.

## X thread (4 posts, each under 280 characters)

**1/4** (attach social preview)

> Meet ChhobiCut (ছবিকাট): an open-source AI video editor where the AI runs on YOUR GPU.
>
> Captions in 90+ languages, edit video by editing text, cut silences and bad takes, face-tracking 9:16.
>
> No uploads. No API keys. No watermark. 🧵

**2/4** (attach editor screenshot)

> Everything runs in a browser tab: Whisper on WebGPU (WASM fallback), on-device translation, clip finding, noise removal and MP4 export in a Web Worker.
>
> Install it as an app and it works offline.

**3/4**

> It's agent-native too: a CLI and an MCP server let Claude, Cursor or any MCP client transcribe, cut, caption and export your files, locally.
>
> And the whole UI speaks English, বাংলা and हिन्दी.

**4/4**

> MIT, built on my OpenCaptions engine. Multi-track timeline, local agent panel and lossless cuts are in progress.
>
> Try it: aniruddhaadak80.github.io/ChhobiCut
> Code: github.com/aniruddhaadak80/ChhobiCut

## Product Hunt

- **Name:** ChhobiCut
- **Tagline:** The local-first AI video editor. Nothing uploads.
- **Description (≤ 260 chars):** Free, open-source video editor where the AI runs on your device: captions in 90+ languages, edit by text, smart cuts, face-tracking reframe, pro audio, B-roll and MP4 export, plus an MCP server for AI agents. No uploads, no keys, no watermark.
- **Topics:** Video, Open Source, Artificial Intelligence, Developer Tools, Content Creators
- **Gallery order:** social preview → demo GIF → landing (dark) → edit by text → AI panel → mobile editor

**First comment (maker):**

> Hi Product Hunt! I'm Aniruddha, from West Bengal. Every AI video tool I tried wanted my footage on their servers and a monthly card payment. ChhobiCut does the work on your own machine: Whisper, translation, face tracking and encoding all run in the browser, and models are cached so it works offline. AI agents can drive it through an MCP server, and the interface is in English, Bengali and Hindi. It's MIT and built on my earlier OpenCaptions engine. I'd love to hear what you'd cut first.

## Reddit (r/SideProject, r/opensource, r/IndianDevelopers)

**Title:** ChhobiCut: an open-source, local-first AI video editor (Whisper on WebGPU, MCP server, Bengali/Hindi UI)

**Body:**

> I built ChhobiCut, a video editor where all the AI runs in your browser: word-by-word captions in 90+ languages, edit the video by editing the transcript, silence / filler / bad-take cutting, face-tracking reframe, noise removal and loudness, B-roll, MP4/GIF/SRT export. Nothing is uploaded and there are no API keys.
>
> For agents, a CLI and a stdio MCP server expose the same engine (transcribe, cut_silences, caption_video, find_clips, export_subtitles).
>
> What's not there yet: a full multi-track timeline, a local agent panel and lossless cutting are being built now. Feedback and PRs welcome, especially translations into more Indian languages.
>
> App: https://aniruddhaadak80.github.io/ChhobiCut/ · Code (MIT): https://github.com/aniruddhaadak80/ChhobiCut

## DEV Community article outline

**Title:** Building a local-first AI video editor in the browser (and giving it an MCP server)

**Tags:** `#webdev` `#opensource` `#ai` `#webgpu`

**Cover image:** `docs/assets/social-preview.png`

1. Why local-first: privacy, cost, offline, and the open-source editors that still need a cloud key.
2. Whisper on WebGPU with transformers.js, and the WASM fallback for everyone else.
3. Words as the data model: captions, cuts and edit-by-text all derive from timed words.
4. Rendering in a Web Worker with WebCodecs + Mediabunny, and the ffmpeg.wasm fallback.
5. One engine, two front ends: the browser app and the Node CLI / MCP server.
6. Indic-first: Noto fonts, Bengali and Hindi UI, Hinglish / Banglish fillers and censor lists.
7. What's next: multi-track NLE, local agent panel (WebLLM / Ollama), lossless mode.
