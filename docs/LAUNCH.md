# ChhobiCut launch kit

Links used throughout:

- App: https://aniruddhaadak80.github.io/ChhobiCut/
- Repo: https://github.com/aniruddhaadak80/ChhobiCut
- Prices checked 2026-12-03 (US list): Submagic $19/mo ($12/mo yearly, 15 videos up to 2 min), OpusClip Starter $15/mo, Pro $29/mo, Descript $24/mo ($16/mo yearly).

Media to attach: `docs/assets/screenshots/demo.gif` (pending), `docs/assets/social-preview.png`, `docs/assets/comparison.svg` (export to PNG for X).

---

## X thread (5 posts)

Post as @asi369_. Each post is under 280 characters.

**1/5** (attach demo GIF)

> I got tired of paying $19/mo just to put bouncy captions on my Shorts.
>
> So I built ChhobiCut: word-by-word animated captions that run 100% in your browser.
>
> Free. Open source. No uploads. No sign-up. No watermark. 🧵

**2/5** (attach styles screenshot)

> What it does:
>
> 💬 12+ animated caption styles
> ✂️ Auto-cuts silences and "um/uh"
> 📐 Reframes to 9:16, 1:1 or 16:9
> ✏️ Click any word to fix it
> 📦 MP4 with burned captions + SRT/VTT/ASS
> 🌍 90+ languages

**3/5**

> How is it free? Your device does the work.
>
> Whisper runs locally on your GPU via WebGPU (WASM fallback), so your video never leaves your laptop or phone. No server, no bill to pass on.
>
> Install it as a PWA and it even works offline.

**4/5** (attach comparison image)

> The math for a year of captions:
>
> OpusClip Pro: $348
> Descript: $288
> Submagic: $228
> OpusClip Starter: $180
> ChhobiCut: $0, unlimited
>
> (US list prices, billed monthly)

**5/5**

> Try it, nothing to install:
> https://aniruddhaadak80.github.io/ChhobiCut/
>
> MIT licensed. Stars, issues and new caption styles very welcome:
> https://github.com/aniruddhaadak80/ChhobiCut
>
> RT if you know a creator paying for captions 🙏

---

## Product Hunt

**Name:** ChhobiCut

**Tagline** (≤ 60 chars):

> Free viral captions for Shorts, made in your browser

Alternates: "Submagic-style captions, free and fully private" · "Animated captions. No uploads, no watermark, $0"

**Description** (≤ 260 chars):

> Word-by-word animated captions for Shorts, Reels and TikTok, right in your browser. Auto-cut silences and filler words, reframe to 9:16, export MP4 or SRT/VTT/ASS. On-device Whisper, 90+ languages. Free, open source, no uploads, no sign-up, no watermark.

**Topics:** Video, Open Source, Artificial Intelligence, Content Creators, Productivity

**Gallery order:** demo GIF → editor → styles → silence cut → export → comparison chart → social preview

**First comment (maker):**

> Hey Product Hunt 👋 I'm Aniruddha.
>
> Every creator I know pays $15 to $30 a month for one thing: those punchy word-by-word captions on Shorts and Reels. Meanwhile the speech model behind most of them, Whisper, is open and now runs inside a browser tab on WebGPU.
>
> So I built **ChhobiCut**:
>
> • 12+ animated caption styles
> • Auto-cut silences and filler words
> • Reframe to 9:16, 1:1 or 16:9
> • Click any word to fix it
> • Export MP4 with burned captions, plus SRT, VTT and ASS
> • 90+ languages, auto-detected
>
> Your video never leaves your device. No account, no credits, no watermark, no limits. It installs as a PWA and works offline after the first run. MIT licensed, so you can self-host or fork it.
>
> What it is not (yet): it won't find viral moments inside a 2-hour podcast the way OpusClip does. It's for captioning and tightening clips you already have.
>
> I'd love to know which caption style you want next, and which browser/device you tried it on. I'll be here all day answering. 🙏

---

## Reddit

### r/NewTubers

Check the subreddit rules first; some days are restricted for self-promo. Lead with value, not the link.

**Title:** I built a free captions tool for Shorts because I was tired of paying $19/month (no watermark, no upload)

**Body:**

> Like a lot of you, I was paying for a captions app just to get those word-by-word animated subtitles on my Shorts. It adds up: most of these tools are $15 to $30 a month, and the cheap tiers cap you at a handful of videos.
>
> So I made one that's completely free: **ChhobiCut**. It runs entirely in your browser, which means:
>
> - Your video is never uploaded anywhere (the AI runs on your own computer/phone)
> - No account, no credits, no watermark
> - No limit on how many videos you make
>
> What it does:
>
> - 12+ animated caption styles (word-by-word highlight/pop)
> - Removes silences and "um/uh" automatically, you review each cut
> - Converts horizontal footage to 9:16 for Shorts/Reels/TikTok
> - Click any word to fix a mistake
> - Exports an MP4 with captions burned in, or SRT if you'd rather caption in YouTube Studio
> - Works in 90+ languages
>
> Tips: Chrome or Edge on a laptop is fastest. On a phone, pick the small "tiny" model and keep clips under a couple of minutes.
>
> It's here: https://aniruddhaadak80.github.io/ChhobiCut/
>
> I'm one dev, so honest feedback is gold. What caption style do you use most on your Shorts? I'll add the most-requested ones.

### r/SideProject

**Title:** ChhobiCut: an open-source Submagic/OpusClip alternative that runs 100% in the browser (Whisper on WebGPU)

**Body:**

> **What:** Word-by-word animated captions for short-form video, silence/filler-word cutting, 9:16/1:1/16:9 reframing, MP4 export with burned captions plus SRT/VTT/ASS. 90+ languages.
>
> **Why:** Captioning tools charge $15 to $30/month (Submagic $19, OpusClip Pro $29, Descript $24), mostly to run Whisper on their servers. Browsers can now run Whisper locally on WebGPU, so the server (and the subscription) is optional.
>
> **How:**
>
> - React 19 + Vite 8 + TypeScript + Tailwind 4
> - Whisper (tiny/base/small, timestamped ONNX exports) via Transformers.js, WebGPU with WASM fallback, word-level timestamps
> - Silence/filler detection from word timings
> - Canvas rendering + WebCodecs/mp4-muxer and ffmpeg.wasm for export
> - PWA with the model cached by the service worker, so it works offline
>
> **Business model:** none. MIT licensed, $0, no uploads, no sign-up, no watermark. Hosted free on GitHub Pages because there's no backend.
>
> Live: https://aniruddhaadak80.github.io/ChhobiCut/
> Code: https://github.com/aniruddhaadak80/ChhobiCut
>
> Happy to go deep on any part of the stack. Feedback and PRs welcome, especially new caption styles.

---

## DEV Community article draft

**Title:** I built a free, open-source Submagic alternative that runs entirely in your browser

**Tags:** `#webdev` `#opensource` `#ai` `#javascript`

**Cover image:** `docs/assets/social-preview.png`

---

Short-form video has a captions tax. Open any Short or Reel with good retention and you'll see them: big, bold, word-by-word captions that pop as each word is spoken. The tools that make them are great, and they cost **$15 to $30 a month** (Submagic $19, OpusClip Pro $29, Descript $24, US list prices billed monthly, checked December 2026).

Most of that money pays for one thing: running a speech model on someone else's server. In 2026 you don't need the server. So I built **[ChhobiCut](https://aniruddhaadak80.github.io/ChhobiCut/)**, a free and open-source alternative that does the whole job inside a browser tab.

### What it does

- 💬 **12+ word-by-word caption styles** for Shorts, Reels and TikTok
- ✂️ **Auto-cuts silences and filler words**, with a timeline to review every cut
- 📐 **Reframes** to 9:16, 1:1 or 16:9
- ✏️ **Inline editing**: click a word, fix it, timing stays intact
- 📦 **Export** an MP4 with burned-in captions, plus SRT, VTT and ASS
- 🌍 **90+ languages** with auto-detect
- 📴 **PWA**, works offline after the first run

No uploads. No sign-up. No watermark. No limits.

### How it works

**1. Whisper in the browser.** Transformers.js runs Whisper through ONNX Runtime Web. On WebGPU (Chrome, Edge, newer Safari and Firefox on Windows) it uses your GPU; everywhere else it falls back to WASM. I use the `onnx-community/whisper-*_timestamped` exports because they include the cross-attention outputs needed for **word-level timestamps**, which is the whole point of word-by-word captions.

**2. Words are the data model.** Every word carries `text`, `start`, `end` and an `isFiller` flag. Caption "pages", silence detection and subtitle export are all derived from that one list, so an inline edit or a cut never knocks anything out of sync.

**3. Cutting silences.** Gaps between word timings above a threshold, plus words flagged as fillers, become removable ranges. You see them on the timeline and decide.

**4. Rendering and export.** Captions are drawn on a canvas per frame and encoded with WebCodecs and mp4-muxer, with ffmpeg.wasm handling the formats WebCodecs can't. SRT, VTT and ASS come straight from the word list.

**5. Offline.** vite-plugin-pwa caches the app, and a cache-first rule keeps the model weights, so the second run works on a plane.

### Why browser-only matters

- **Privacy:** unreleased videos, client footage, kids' videos: none of it leaves your device.
- **Cost:** no GPU servers means nothing to charge for. It's hosted free on GitHub Pages.
- **Ownership:** MIT licensed. Fork it, self-host it, put it inside your own product.

### What's next

Face-tracking auto-reframe, emoji and keyword highlights, a custom style builder, and caption translation. If you want to help, new caption styles are the best first PR.

👉 **Try it:** https://aniruddhaadak80.github.io/ChhobiCut/
⭐ **Star it:** https://github.com/aniruddhaadak80/ChhobiCut

If it saves you a subscription, a star helps other creators find it. Tell me in the comments which caption style you want next.
