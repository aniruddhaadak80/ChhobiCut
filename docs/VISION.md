# Vision: on-device visual intelligence

The **Vision** panel (desktop tab, phone bottom sheet, key <kbd>8</kbd>, or "Vision" in the command palette) understands what is *in* your footage, not only what is said. Everything runs in your browser. Frames never leave the device, no API key is needed, and the models download once and are then cached.

| Feature | What it does | Model | One-time download |
|---|---|---|---|
| 🔎 Footage search | Type "drone shot at sunset" or "where I laugh" and get timestamped thumbnails from the main video and every B-roll clip | [CLIP ViT-B/32](https://huggingface.co/Xenova/clip-vit-base-patch32) (MIT) | ~125 MB (WebGPU) / ~150 MB (WASM) / ~128 MB (low-end) |
| 🎞️ Shots & black frames | Splits footage into shots (hard cuts and fades), finds black frames, shows markers on the timeline | none (signal processing) | 0 |
| ✨ Highlights | Ranks 15–90 s clips by loudness, key words, motion, visual novelty and cutting rhythm | none (CLIP novelty when the index exists) | 0 |
| 🧐 Render critic | Checks the frames around every cut and lists problems as review items with one-click fixes | MediaPipe BlazeFace (self-hosted), optional [SmolVLM-256M-Instruct](https://huggingface.co/HuggingFaceTB/SmolVLM-256M-Instruct) (Apache-2.0) | 0 / ~180–210 MB opt-in |
| 🎯 Subject-aware reframe | Follows faces, and the salient subject when there is no face (products, pets, sport); keeps captions off the subject | MediaPipe BlazeFace (self-hosted) | ~0.2 MB + runtime |

## How it works

```mermaid
flowchart LR
  M[Main video + B-roll assets] --> S[Frame sampler<br/>hidden video + canvas]
  S --> G[Frame signatures<br/>32x18 luma + HSV histogram]
  G --> SH[Shots / fades / black frames]
  G --> MO[Motion series]
  S -- every 1 s (3 s low-end) --> W[Vision worker<br/>CLIP image tower<br/>WebGPU or WASM]
  W --> IDX[(IndexedDB<br/>embeddings per media item)]
  Q[Search box] --> T[CLIP text tower<br/>prompt ensemble] --> C{cosine top-k<br/>+ transcript boost}
  IDX --> C --> R[Timestamped thumbnails<br/>drag onto timeline]
  SH & MO & IDX & A[Audio energy] & TR[Transcript] --> H[Highlights ranker]
  E[Edit: kept ranges, reframe, zoom, captions] --> CR[Critic: composed frames around cuts]
  CR --> RV[Review items + fixes]
```

1. **Analyze footage** samples every media item (4 frames/s standard, 2 frames/s low-end, capped at ~2,400 frames for very long media). Each frame becomes a tiny signature (a 32×18 luma grid and a coarse hue/saturation/value histogram).
2. **Shots**: a hard cut is a spike in frame-to-frame change that stands well above the local median (adaptive, so a shaky handheld shot does not split into dozens of pieces). A fade is a run into black followed by different content. Black frames are frames with very low mean luma and almost no detail.
3. **Search index**: with "Build a footage search index" on, one frame per second (one every 3 s on low-end, at most 900 / 200 per item) is embedded by the CLIP image tower in a dedicated worker. Embeddings are unit-length and stored in IndexedDB (`chhobicut-vision` database) per media item, so a reload or a second search is instant.
4. **Search** embeds the query with three prompt variants ("…", "a photo of …", "a video frame of …"), averages them, scores every indexed frame by cosine similarity, adds a small boost where the transcript says the query words (with expansions: *laugh* also matches *haha*, *lol*, *laughter*), and keeps the best hits at least 2 s apart.
5. **Drop on the timeline**: drag a result onto the timeline (or press **+** to add it at the playhead). It becomes a B-roll clip that starts playing at the found moment (`srcIn`), so a moment from a B-roll clip is a cutaway and a moment from the main video is a reaction cutaway. It renders in the preview and the export like any B-roll.

## Highlights

Candidate clips start at shot changes or sentence starts and end at shot changes or sentence ends, 15–90 s long. Each one gets five component scores (missing ones redistribute their weight, so a silent drone reel ranks by motion and novelty and a podcast by words and audio):

| Signal | Weight | Source |
|---|---|---|
| Audio energy | 25 % | Loudness vs. the speaker's average (same envelope as AI Clips) |
| Words | 30 % | Keyword density + hook strength of the opening line |
| Motion | 15 % | Mean luma change between frames, normalised to the 95th percentile |
| Visual novelty | 20 % | CLIP embedding drift vs. the previous ~8 s (histogram change without an index) |
| Cutting rhythm | 10 % | One shot change every 3–8 s is ideal |

Clips overlapping a better one by more than 25 % are dropped. Removed ranges and black frames are avoided. Each highlight can be previewed, trimmed to, or opened as a new project.

## Render critic

The critic builds the same render plan as the exporter (kept ranges, reframe, AI zoom, captions), seeks the source to the last frame before and the first frames after every cut (plus a frame every 4 s for caption checks), composes the frames at 360p and measures them:

| Item | Rule | Fix |
|---|---|---|
| Black frame | A black range inside the edit, or a probed frame with mean luma ≤ 0.08 and almost no detail | Cut the black range |
| Cut slices a word | A kept word that starts before and ends after a join (more than 60 ms either side) | Keep the whole word (shrinks the automatic cut) |
| Captions cover a face | The caption block (from the caption renderer itself) covers more than 20 % of a detected face | Use *Keep captions off the subject* |
| Jump cut | Same colours on both sides of a join but the picture jumps (subject moved) | Review: add a zoom, B-roll or remove |
| Flash frame | A kept sliver shorter than 0.3 s between two cuts | Remove the sliver |
| Vision model note | Opt-in SmolVLM answers "yes" to *is this frame black, blurry, badly framed, or does text cover a face?* | Review |

## Subject-aware reframe and caption avoidance

*Follow the subject* samples the main video at up to 3 frames/s. When MediaPipe finds a face, the face wins. Otherwise a saliency map (motion against the previous frame, local contrast and a soft centre prior) gives the subject's centre and size. The samples are smoothed with the same zero-lag, dead-zone, speed-limited path as face tracking and stored as the project's crop path, so the preview and the export follow it unchanged.

*Keep captions off the subject* maps the subject boxes into the output frame (taking the crop path and zoom into account) and moves the captions to the height that covers the subject the least, preferring the familiar lower third when it is clear.

## Low-end mode

The profile switches to **Low-end** automatically on devices reporting ≤ 4 GB of RAM or Save-Data (and can be chosen by hand):

| | Standard | Low-end |
|---|---|---|
| Analysis frames | 4 per second | 2 per second |
| Search embeddings | 1 per second, ≤ 900 per item | 1 per 3 s, ≤ 200 per item |
| CLIP weights | q4f16 (WebGPU) / q8 (WASM) | q4 image tower, int8 text tower |
| Subject tracking frame | 288 px | 192 px |

## Privacy and licences

- Frames are read from your local file by a hidden `<video>` element and sent as small RGBA buffers to a dedicated worker. Worker messages are shape-checked and size-bounded.
- Embeddings and analysis are stored only in this browser's IndexedDB.
- CLIP ViT-B/32 is MIT; SmolVLM-256M-Instruct is Apache-2.0; MediaPipe is Apache-2.0. No non-commercial weights are used.

## Code map

| File | Purpose |
|---|---|
| `src/vision/shots.ts` | Frame signatures, shot / fade / black detection, motion (pure) |
| `src/vision/vector.ts` | Normalisation, cosine top-k search, visual novelty (pure) |
| `src/vision/search.ts` | Prompt ensemble, transcript boost (pure) |
| `src/vision/highlights.ts` | Highlights ranking (pure) |
| `src/vision/critic.ts` | Review rules (pure) |
| `src/vision/subjects.ts` | Saliency subject, source→output mapping, caption placement (pure) |
| `src/vision/worker.ts`, `client.ts`, `protocol.ts` | CLIP + SmolVLM worker and its typed, validated protocol |
| `src/vision/analyze.ts`, `db.ts`, `frames.ts` | Sampling pass and IndexedDB cache |
| `src/vision/critic-run.ts`, `reframe-run.ts`, `actions.ts` | DOM-side orchestration |
| `src/vision/ui/` | Vision panel and timeline markers / drop target |
