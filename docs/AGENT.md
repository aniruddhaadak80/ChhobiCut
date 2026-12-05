# Edit agent: chat to edit, on local models

ChhobiCut has a built-in AI agent you edit with by chatting: *"cut the silences, add lofi music
and make it a 30 second vertical short"*. It runs on **local models first** (in your browser,
Ollama or LM Studio), works with **zero API keys** and never uploads your video. Every edit it
makes is a **proposal** that waits in a *Needs review* queue until you keep it.

Open it with the **Agent** button in the editor's top bar.

```mermaid
flowchart LR
  U[You: chat request] --> D[Director]
  D -->|tasks| E[Editor]
  D -->|tasks| C[Captioner]
  D -->|tasks| S[Sound]
  D -->|tasks| K[Colorist]
  E & C & S & K -->|validated tool calls| Q[Needs review queue]
  Q -->|Keep: one undo step| P[(Project)]
  Q -->|Reject| X[nothing changes]
  P -->|Revert one edit| P
```

## Where the AI runs

| Provider | Where | Setup | Detected by |
|---|---|---|---|
| **In this browser** | WebGPU (WASM fallback) via transformers.js in a worker | Allow the one-time download in agent settings | WebGPU adapter + Cache Storage |
| **Ollama** | `http://localhost:11434` | `OLLAMA_ORIGINS=https://aniruddhaadak80.github.io ollama serve`, then `ollama pull qwen2.5:1.5b` | `GET /api/tags` |
| **LM Studio / OpenAI-compatible** | `http://localhost:1234/v1` (LM Studio, llama.cpp `llama-server`, Jan, vLLM…) | Start the local server with CORS enabled | `GET /models` |
| OpenRouter | cloud, **your key** | Settings → Cloud → allow + paste key | key present |
| OpenAI | cloud, **your key** | same | key present |
| Google Gemini | cloud, **your key** (OpenAI-compatible endpoint) | same | key present |
| **Rules** | no model at all | nothing | always on |

Auto mode picks, per role: a running local server first (the smallest model for specialists,
the biggest for the Director), then the in-browser model, then a BYOK cloud, else rules.

### In-browser models

All Apache-2.0, downloaded once from the Hugging Face hub on first use, then cached for offline use.

| Model | WebGPU (q4f16) | CPU / WASM (q8) | Notes |
|---|---|---|---|
| SmolLM2 360M Instruct | 273 MB | 365 MB | low-end friendly (4 GB phones) |
| Qwen2.5 0.5B Instruct (default) | 483 MB | 512 MB | low-end friendly, shared with the AI panel |
| Qwen3 0.6B | 570 MB | 618 MB | sent `/no_think`; reasoning blocks are stripped |
| Qwen2.5 1.5B Instruct | 1222 MB | – | WebGPU only |

Nothing is downloaded until you tick *Allow model download* in agent settings. Without it (or
on a device that can't run it) the agent still works with rules or a local server.

### Privacy

- Your video and audio never leave the device. Models only see the request text and a short
  project summary (length, style, aspect, music on/off and the first ~500 characters of the
  transcript).
- Cloud providers are **off by default**. Keys live in this browser's `localStorage`, are sent
  only to the provider they belong to, and are never included in projects or exports.
- The page's Content-Security-Policy allows `http://localhost:*`, `http://127.0.0.1:*` and the
  three cloud APIs, nothing else. A model server on another machine needs a reverse proxy on
  localhost.

## The team (agent swarm)

| Role | Owns | Tools |
|---|---|---|
| **Director** | plans: splits the request into tasks for the specialists | – |
| **Editor** | what stays in the cut | `cut_silences`, `remove_fillers`, `remove_bad_takes`, `trim_to_length`, `restore_all_cuts` |
| **Captioner** | words on screen | `set_caption_style`, `emphasize_keywords`, `add_emoji`, `caption_position`, `censor_profanity` |
| **Sound** | audio | `add_music`, `remove_music`, `clean_audio`, `sound_effects` |
| **Colorist** | the picture | `reframe`, `auto_zoom`, `caption_colors` |

Each role can run on its **own model** (Settings → *Your editing team*): `Auto`, `Rules (no
model)` or any detected model, e.g. the Director on `ollama:qwen2.5:7b` and the specialists on
`ollama:qwen2.5:0.5b`. By default the Director and Editor use Auto and the cheap specialists use
rules. Specialists run one after another so only one local model is busy at a time.

Every step degrades gracefully: a model that is offline, errors, or answers without a usable
tool call is replaced by the rule planner **for that role only**, and the chat says so.

## Tools

The tools are a typed registry (`src/agent/tools.ts`): each has a JSON-Schema-style parameter
list (types, ranges, enums, defaults, hex-colour patterns), the project fields it touches and a
pure `Project → Project` transform built on the same engine functions as the panels (silence
detection, filler marking, bad-take detection, clip scoring, smart emphasis, emoji picking,
reframe, music bed, censor). Whatever a model produces is validated against that schema before it
becomes a proposal; unknown tools and out-of-range arguments are dropped.

| Tool | Arguments |
|---|---|
| `cut_silences` | `min_gap_sec` 0.15–5 (0.5), `pad_sec` 0–1 (0.1) |
| `remove_fillers` | – |
| `remove_bad_takes` | – |
| `trim_to_length` | `seconds` 5–600: keeps the best-scoring continuous moment |
| `restore_all_cuts` | – |
| `set_caption_style` | `style`: id or words ("neon", "karaoke") |
| `emphasize_keywords` | `density` 0.04–0.3 (0.12) |
| `add_emoji` | – |
| `caption_position` | `position` top / middle / bottom |
| `censor_profanity` | `mode` bleep / mute / asterisk / both |
| `add_music` | `bed` lofi / upbeat / ambient, `volume_db` −40–0 (−18), `duck` |
| `remove_music` | – |
| `clean_audio` | `denoise`, `loudness` off / −14 / −16 |
| `sound_effects` | `enabled`, `volume` 0–1 |
| `reframe` | `aspect` 9:16 / 1:1 / 4:5 / 16:9 / original, `fit` fill / blur, `face_track` |
| `auto_zoom` | `enabled`, `intensity` 0–1 |
| `caption_colors` | `text_color`, `active_color`, `emphasis_color` (`#rrggbb`) |

Local servers get the tools as native OpenAI `tools`; if a model rejects them (many small models
do) the request is retried as plain chat and the agent reads JSON from the answer. The in-browser
model always uses the JSON prompt.

## Eyes: critique and describe_frame

Two inspection tools look at the picture instead of changing it. *"Review my edit"* runs `critique` (black frames, jump cuts, captions over faces, low contrast, shake, off-brand colours) and queues its fixes here as normal proposals; *"describe the frame at 0:12"* runs `describe_frame` with a local vision model. While a model plans, its output streams token by token into the dock. Details in [VISION.md](VISION.md).

## Needs review

- Each proposal shows its role, the model (or rules) that made it, the reason, and a
  **before → after** list: length, cuts, style, frame, music, zoom, highlights… For cuts, two
  mini timelines show what is kept before and after.
- **Keep** re-runs the tool on the project *as it is now*, so keeps stack in order. Each keep is
  one undo step (Ctrl/⌘+Z).
- **Reject** changes nothing. **Keep all / Reject all** act on every pending proposal.
- **Revert** undoes one kept proposal on its own by restoring the fields it changed, as a new
  undoable step, without rewinding later work on other fields.

## Rule planner (zero models)

The fallback understands English, Bengali, Hindi and Hinglish keywords, numbers in Bengali and
Devanagari digits, durations ("30 sec", "১ মিনিট", "0:45"), negation ("no zoom", "remove the
music"), moods for music (upbeat / calm / ambient), colours by name and a "make it viral"
bundle (cut silences, remove fillers, highlight key words, punch-in zooms).

## Same tools for external agents (MCP)

The MCP server in `packages/cli` exposes the **same registry**, so Claude Code, Codex, Gemini CLI,
Cursor or Claude Desktop edit with exactly the tools the in-app agent uses:

| MCP tool | What it does |
|---|---|
| `edit_tools` | list the tools with roles and parameter schemas |
| `edit_<tool>` (17) | apply one tool to a project file, e.g. `edit_cut_silences`, `edit_reframe`; `dry_run` returns only the before/after |
| `plan_edit` | plain-language request → planned calls + before/after (rule planner); `apply: true` saves them |
| `render_project` | render the edited project (cuts, style, emphasis, framing) to MP4 with burned-in captions |

A project file is `<video>.chhobicut.json` next to the video, created from a Whisper transcript
the first time you pass `input`. The source video is never modified.

```text
> plan_edit { "input": "talk.mp4", "request": "cut the ums and make it a 30 second vertical short", "apply": true }
> edit_set_caption_style { "project": "talk.chhobicut.json", "style": "neon" }
> render_project { "project": "talk.chhobicut.json", "input": "talk.mp4" }
```

See [MCP.md](./MCP.md) for client setup.

## Code map

| Path | What |
|---|---|
| `src/agent/schema.ts` | parameter schema + validator + prompt signatures |
| `src/agent/tools.ts` | the tool registry (pure, Node-safe) |
| `src/agent/diff.ts` | before/after stats for proposals |
| `src/agent/providers/` | provider adapters, auto-detection, OpenAI-compatible client |
| `src/agent/planner/rules.ts` | zero-model rule planner |
| `src/agent/planner/llm.ts` | prompts, JSON extraction, plan validation |
| `src/agent/planner/swarm.ts` | Director → specialists with per-role models and fallbacks |
| `src/agent/store.ts` | chat, Needs-review queue, keep / reject / revert |
| `src/agent/ui/` | Agent button, dock, proposal cards, settings |
| `packages/cli/src/agent.ts` | project files, MCP schema bridge, rendering an edit |
