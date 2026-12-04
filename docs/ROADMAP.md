# 🗺️ ChhobiCut roadmap

ChhobiCut is built in the open. This page lists what is being built now and what comes next, in priority order. Priorities come from a [competitor audit](#how-items-are-ranked) of Submagic, OpusClip, Captions, CapCut, Descript, VEED, Vizard and Klap, scored by **creator value × how feasible it is in a browser**.

Want to help? Pick an issue below, comment that you're on it, and read [CONTRIBUTING.md](../CONTRIBUTING.md). Issues marked 🟢 are good first issues.

## 🚧 In progress

Nothing claimed right now: pick anything from **Next up**.

## ⏭️ Next up

| # | Item | Issue | Labels |
|---|---|---|---|
| 5 | On-device **speaker diarization** with a caption colour per speaker | [#3](https://github.com/aniruddhaadak80/ChhobiCut/issues/3) | `ai` |
| 6 | Better on-device **LLM (~1.5B, WebGPU)** for clip scoring and hook titles, with fallback | [#4](https://github.com/aniruddhaadak80/ChhobiCut/issues/4) | `ai` |
| 7 | **Templates gallery:** one-click looks (style + overlays + zoom + SFX) per niche | [#5](https://github.com/aniruddhaadak80/ChhobiCut/issues/5) | `style` |
| 8 | **Long-video performance:** chunked Whisper worker pool, face analysis in a worker, OOM-safe 60 fps export | [#6](https://github.com/aniruddhaadak80/ChhobiCut/issues/6) | `performance` `export` |
| 9 | 🟢 **More UI languages** (es, pt, id, ar RTL, ta, te, mr) + Bengali Whisper accuracy benchmark | [#7](https://github.com/aniruddhaadak80/ChhobiCut/issues/7) | `i18n` |
| 10 | **Auto chapters**, YouTube description and best-frame **thumbnail generator** | [#8](https://github.com/aniruddhaadak80/ChhobiCut/issues/8) | `ai` |
| 11 | 🟢 **Animated stickers** library expansion + Lottie support | [#9](https://github.com/aniruddhaadak80/ChhobiCut/issues/9) | `style` |
| 12 | 🟢 Shareable **`.ocproj` project files** + import SRT/ASS from Submagic / CapCut | [#10](https://github.com/aniruddhaadak80/ChhobiCut/issues/10) | `export` |

## 💭 Later / under discussion

- Custom style builder (design a caption style visually and share it as a file)
- Batch mode for a folder of clips
- Text behind the person (MediaPipe segmentation)
- Eye-contact correction and voice dubbing: too heavy for on-device today, watching model sizes

## ✅ Shipped

Word-by-word captions in 37 animated styles · silence and filler cutting · edit by text · 9:16 / 1:1 / 16:9 reframe with face tracking · auto-zoom and auto SFX · AI Clips with virality scores, hook titles and hashtags · on-device dual-line translation · overlays, custom fonts and brand kits · MP4, GIF, transparent overlay, SRT, VTT, ASS and JSON export · pro audio (noise removal, −14 LUFS loudness, ducked music bed) · B-roll lane with Suggest B-roll · auto profanity censor · bad-take removal · `chhobicut` CLI and MCP server for AI agents · English, Bengali and Hindi UI · offline PWA. See the [CHANGELOG](../CHANGELOG.md).

## Non-goals

These would break the promise that makes ChhobiCut different, so they are out of scope:

- Uploading user media to a server, accounts, analytics or tracking
- Paywalls, credits or watermarks
- Social scheduling that needs OAuth and a backend

## How items are ranked

Each candidate gets a **value** score (how much creators want it, 1–5) and a **feasibility** score (how well it works in a browser on a mid-range laptop, 1–5). The roadmap is sorted by value × feasibility, then adjusted for dependencies. Suggest something new with a [feature request](https://github.com/aniruddhaadak80/ChhobiCut/issues/new?template=feature_request.yml).
