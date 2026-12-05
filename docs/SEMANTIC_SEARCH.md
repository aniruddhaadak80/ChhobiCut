# Semantic footage search & auto B-roll

Search **your own clips by what they show** ("sunset over the city", "hands typing on a laptop")
and let **B-roll follow what you say**: every transcript sentence is matched to the best shot in
your local library and laid on a **V2** track above the speaker, as a proposal you keep or reject.

Everything runs on your device. Frames are decoded from your files locally, embedded by an
on-device CLIP/SigLIP model, and stored only in this browser's IndexedDB (or in a
`.footage.json` file you choose, for the CLI/MCP). **Nothing is uploaded and no API key is needed.**

| | Web app | CLI / MCP |
|---|---|---|
| Library | Videos + images in the project's media bin | Any files you list |
| Model | CLIP ViT-B/32 (MIT, ~150 MB) or SigLIP B/16 (Apache-2.0, ~210 MB), opt-in download, cached | Same models via transformers.js on CPU |
| Runtime | Web Worker, WebGPU with WASM fallback, lazy | Node + ffmpeg for frames |
| Index store | IndexedDB (`chhobicut-footage`), keyed by model + file fingerprint, reused across projects | `*.footage.json` (base64 float32 vectors) |
| Text search | Footage search box in the AI panel | `edit_find_footage` (MCP) |
| Auto B-roll | “Auto B-roll for the transcript” → agent **Needs review** queue | `edit_auto_broll` (MCP, `dry_run` supported) |

```mermaid
flowchart LR
  A[Media bin clips] -->|frames every 2 s<br/>4 s on low-end| B[Embedding worker<br/>CLIP / SigLIP]
  B --> C[(IndexedDB<br/>frame vectors)]
  T[Transcript sentences] --> E[Text tower]
  Q[Search query] --> E
  E --> R{Cosine ranking}
  C --> R
  R --> S[Search results]
  R --> P[Auto B-roll plan]
  P --> N[Needs-review queue]
  N -->|Keep| V2[V2 track on the timeline]
```

## Using it

1. Add clips to the media bin (Tracks view → import).
2. AI panel → **Footage search & auto B-roll** → turn on footage search (the model downloads once).
3. **Index library**. Progress shows per clip; you can cancel. Already-indexed clips are skipped.
4. Type what you need and press search: each hit shows the clip, the matching second and a score.
   **Add to V2 at playhead** queues it as a proposal.
5. **Auto B-roll for the transcript** proposes up to 6 spaced shots. Review it in the agent dock:
   Keep applies it as one undo step; Revert removes it again later.

You can also ask the chat agent: *"add b-roll from my clips"*, *"find a shot of a city at night"*
(English, Bengali, Hindi).

## How auto B-roll decides

- Sentences are split at punctuation, pauses over 0.9 s, or every 18 words (auto captions often lack punctuation).
- Each sentence is embedded with the model's text tower and compared with every indexed frame; the
  shot is centred on the best-matching second of the best clip.
- Weak matches are dropped (`min_score`, CLIP cosine, default 0.22). The opening `skip_intro_sec`
  (default 2 s) stays on the speaker as the hook.
- Shots are 1.5–4 s, at least 2 s apart, never overlap existing V2 clips, and use each library clip
  once unless `reuse` is on. B-roll video is muted so it never fights your voice.
- Shot positions follow the transcript edit: cut silences and fillers are accounted for.
- Without a text embedding (e.g. model not downloaded), search falls back to file-name keywords.

## Tools (shared registry: in-app agent, MCP, tests)

| Tool | Arguments (all validated, size-capped) | Changes |
|---|---|---|
| `find_footage` | `query` (≤ 300 chars), `top_k` 1–50, `place`, `at_sec`, `length_sec` 0.5–30, `media_id` | nothing, or one shot on V2 when `place` |
| `auto_broll` | `max_shots` 1–50, `min_score` 0–1, `shot_sec` 1–15, `skip_intro_sec` 0–60, `reuse` | `timeline` (V2 track, bin entries, clips) |

MCP adds `index_footage { files[≤2000], output, interval_sec, max_frames }` and a `footage_index`
path argument to `edit_find_footage` / `edit_auto_broll`:

```jsonc
// 1. build the library index once
{ "tool": "index_footage", "arguments": { "files": ["clips/a.mp4", "clips/b.mp4"], "output": "lib.footage.json" } }
// 2. preview auto B-roll on a project
{ "tool": "edit_auto_broll", "arguments": { "project": "talk.chhobicut.json", "footage_index": "lib.footage.json", "dry_run": true } }
```

## Limits and safety

- Worker messages are validated (`isEmbedRequest`): known model ids only, ≤ 16 frames of ≤ 512 px per
  batch, ≤ 64 texts of ≤ 300 chars, same-origin senders only.
- Index files are validated with zod before decoding: ≤ 2,000 clips, ≤ 600 frames per clip,
  ≤ 60,000 frames, 16–1536 dimensions, finite values only, no duplicate ids, ≤ 80 MB.
- Low-end devices (≤ 4 GB RAM or ≤ 4 cores) sample every 4 s, at most 20 frames per clip, and only
  offer the smaller CLIP model.
- Clear the index any time with the trash button; turning the feature off unloads the model.
