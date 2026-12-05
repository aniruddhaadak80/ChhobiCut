# Vision critic

ChhobiCut's edit agent can **watch your edit**. Ask it to *"review my edit"* (or press **Review my edit for problems** in the agent dock) and it samples frames from the cut, checks them on this device, and queues one-click fixes in the **Needs review** list. Nothing is uploaded: frames are read from the video already open in the tab, and the optional vision-language model runs in your browser or in Ollama on your own machine.

| Language | Ask |
| --- | --- |
| English | "Review my edit for problems", "describe the frame at 0:12", "what's on screen" |
| বাংলা | "আমার এডিটে কোনো সমস্যা আছে কি না দেখো", "এই ফ্রেমের বর্ণনা দাও" |
| हिन्दी | "मेरे एडिट में कमियाँ जाँचो", "इस फ़्रेम का वर्णन करो" |

## What it checks

| Issue | How it is measured | Suggested fix (edit tool) |
| --- | --- | --- |
| **Black frames** | mean luma < 0.06 and almost no variation; consecutive dark samples are merged | `cut_range` removes the stretch (source seconds) |
| **Jump cut** | frames either side of a cut are nearly the same shot (thumbnail difference 0.004–0.085) | `auto_zoom` punch-ins hide the jump |
| **Captions covering a face** | face boxes (browser `FaceDetector` where available) overlap the caption block by > 15 % | `caption_position` moves captions to the other half |
| **Low contrast / legibility** | WCAG contrast between the caption colour and the picture behind the caption block < 3 : 1 | `caption_colors` switches to white or near-black, whichever reads better |
| **Shaky shot** | global shift between a frame and one 0.2 s later ≥ 1.5 thumbnail px in ≥ 40 % of probes | `auto_zoom` with a gentle crop |
| **Off-brand colour** | caption colour is far (redmean distance > 120) from every colour in your brand kit | `caption_colors` with the nearest brand colour |
| **Model note** | optional: a local vision-language model names the most visible problem in a few frames | none (read it and decide) |

Every fix is an ordinary, validated registry call, so it shows a before/after card and can be kept, rejected or reverted like any other agent proposal. Each issue in the chat has a timestamp; click it to jump the preview there.

```mermaid
flowchart LR
  A[Edit: kept ranges] --> B[samplePlan<br/>even frames + both sides of every cut + shake probes]
  B --> C{VisionContext}
  C -->|app| D[detached video + canvas<br/>FaceDetector]
  C -->|CLI / MCP| E[ffmpeg raw RGBA]
  D --> F[frameStats<br/>luma, palette, thumbnail]
  E --> F
  F --> G[critique pure rules]
  H[VLM notes<br/>Ollama / Florence-2] -.optional.-> G
  G --> I[Issues with timestamps]
  I --> J[checkCall → proposals in Needs review]
```

## Models (all optional, all local)

| Where | Model | Licence | Used for |
| --- | --- | --- | --- |
| Browser (WebGPU, WASM fallback) | [Florence-2 base](https://huggingface.co/onnx-community/Florence-2-base-ft) via transformers.js, ~270 MB, downloaded once with consent and cached | MIT | `describe_frame` captions |
| Ollama on this machine / LAN | `moondream` (preferred, 1.7 GB), `llava`, `qwen2.5vl`, `gemma3`, `minicpm-v`, `granite3.2-vision`… auto-detected from `/api/tags` | each model's own | `describe_frame` and critic notes |
| Browser | Shape Detection `FaceDetector` (Chrome on Android/ChromeOS, flag on desktop) | platform | caption-over-face check |

The pixel checks need no model at all, so the critic works with zero downloads and zero keys. When no face detector is available the chat says the face check was skipped. Low-end devices sample 16 frames at 96 px wide, which takes a second or two.

## Agent tools

Two **inspection tools** sit next to the edit registry (`src/agent/inspect.ts`). They never change the project; they look and report.

| Tool | Arguments | Returns |
| --- | --- | --- |
| `critique` | `samples` 4–60 (default 16), `vlm` (default false) | issues (kind, severity, output time, source time, message, fix) + validated fix calls |
| `describe_frame` | `time_sec` (edited timeline), `detail` `short` \| `detailed` | text, time label, source second, model label |

One new edit tool supports the fixes: **`cut_range(start_sec, end_sec)`** removes one source stretch (and any words inside it).

## CLI

```bash
# Pixel checks on a raw video
chhobicut critique talk.mp4
# Review an edited project, add vision-model notes, save the suggested fixes
chhobicut critique talk.mp4 --project talk.chhobicut.json --vlm --apply
# Describe a frame with a local Ollama vision model (auto-detected)
chhobicut describe talk.mp4 --at 12.5 --detailed --vision-model moondream
```

`--ollama-url` must be localhost or a private-network address; frames never go to a remote host.

## MCP

`critique` and `describe_frame` are exposed by `chhobicut mcp` with the same arguments (`input`, `project`, `samples`, `vlm`, `apply`, `time_sec`, `detail`, `ollama_url`, `vision_model`). An MCP client can run `critique`, then call the `edit_*` tools it suggests.

## Streaming

While a model plans, its output now streams **token by token** into the agent dock (a small live panel under the status line): Ollama, LM Studio and BYOK clouds via server-sent events, the in-browser model via transformers.js `TextStreamer`. Tool calls that arrive in fragments are stitched before validation. The AI worker client (`src/ai/client.ts`) is also loaded lazily in its own chunk, so the editor's main bundle does not carry it.

## Privacy and security

- Frames are captured from the local object URL; only the Ollama URL you configured (localhost/LAN) ever receives a JPEG.
- Worker messages are validated (task allow-list, size limits, exact buffer length) and responses are type-checked before use.
- VLM text is rendered as text, never HTML, and trimmed to 240 characters per note.
