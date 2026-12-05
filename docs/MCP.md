# ChhobiCut MCP server

Give any [Model Context Protocol](https://modelcontextprotocol.io) client (Claude Desktop, Cursor,
Claude Code, Windsurf, Zed, …) the ability to transcribe, caption, cut and export your videos.
The server runs locally over stdio; your media never leaves your machine.

It is the same engine as the [CLI](./CLI.md): Whisper via transformers.js, ffmpeg, and the web app's
caption renderer on @napi-rs/canvas.

## Setup

Requirements: Node.js 20.18+, `ffmpeg`/`ffprobe` on `PATH`. Build it from a clone (not on npm yet):

```bash
git clone https://github.com/aniruddhaadak80/ChhobiCut && cd ChhobiCut
npm ci && npm run build:cli
# server entry: /absolute/path/to/ChhobiCut/packages/cli/dist/mcp.mjs
```

Use absolute paths below. Once the package is published you can replace
`"command": "node", "args": ["…/mcp.mjs"]` with `"command": "npx", "args": ["-y", "-p", "chhobicut", "chhobicut-mcp"]`.

### Claude Desktop

`~/Library/Application Support/Claude/claude_desktop_config.json` (macOS) or
`%APPDATA%\Claude\claude_desktop_config.json` (Windows):

```json
{
  "mcpServers": {
    "chhobicut": {
      "command": "node",
      "args": ["/absolute/path/to/ChhobiCut/packages/cli/dist/mcp.mjs"],
      "env": { "CHHOBICUT_CACHE": "/absolute/path/to/model-cache" }
    }
  }
}
```

`env` is optional. If ffmpeg is not on the PATH Claude Desktop sees, add
`"CHHOBICUT_FFMPEG": "/opt/homebrew/bin/ffmpeg"` and `"CHHOBICUT_FFPROBE": "/opt/homebrew/bin/ffprobe"`.

### Cursor

`~/.cursor/mcp.json` (global) or `.cursor/mcp.json` (per project):

```json
{
  "mcpServers": {
    "chhobicut": {
      "command": "node",
      "args": ["/absolute/path/to/ChhobiCut/packages/cli/dist/mcp.mjs"]
    }
  }
}
```

### Claude Code

```bash
claude mcp add chhobicut -- node /absolute/path/to/ChhobiCut/packages/cli/dist/mcp.mjs
```

### Any other client

Launch `node packages/cli/dist/mcp.mjs` (or `chhobicut mcp`) as a stdio server. Relative paths in
tool arguments resolve against the server's working directory, so absolute paths are safest.

## Tools

All tools return JSON text (and `structuredContent`). Failures come back as tool errors
(`isError: true`) with a readable message, e.g. an unknown style id.

| Tool | Arguments | Result |
| --- | --- | --- |
| `transcribe` | `input`, `model?` (tiny/base/small), `language?`, `output?` | Saves a ChhobiCut JSON transcript (default `<input>.transcript.json`); returns its path, language, duration, word and filler counts, and the text |
| `list_styles` | `query?`, `category?` | Style ids, names, taglines, fonts, animations, tags |
| `caption_video` | `input`, `output?`, `transcript?`, `style?`, `aspect?` (original/9:16/1:1/4:5/16:9), `fit?` (fill/blur), `resolution?`, `position_y?`, `cut_silences?`, `cut_fillers?`, `cut_bad_takes?`, `model?`, `language?` | Renders an MP4 with animated captions burned in (default `<input>.captioned.mp4`) |
| `beat_sync` | `music`, `project?`, `project_output?`, `grid?` (beats/downbeats), `offset_sec?`, `max_shift_sec?`, `markers?`, `snap_cuts?`, `transitions?` (retime/dissolve/dip/push/wipe/zoom), `transition_beats?`, `pulse?`, `montage_sources?`, `length_sec?`, `beats_per_shot?`, `order?`, `output?`, `width?`, `height?`, `dry_run?`, `full?` | Tempo, beats and bars of the music; the beat-synced project and/or a highlight montage plan and MP4 ([docs](BEAT_SYNC.md)) |
| `cut_silences` | `input`, `output?`, `transcript?`, `silences?`, `fillers?`, `bad_takes?` (all default true), `min_gap_sec?`, `pad_sec?`, `dry_run?` | The cut plan (stats, kept ranges, bad takes with text) and, unless `dry_run`, the trimmed media plus a re-timed transcript |
| `clean_media` | `input`, `transcript?`, `fillers?`, `pauses?`, `retakes?`, `repeats?`, `min_pause_sec?`, `pad_sec?`, `extra_fillers?`, `skip?` (cut ids), `dry_run?`, `output?` | Every cut with an id, stats and kept ranges; unless `dry_run`, the trimmed media and a re-timed transcript ([docs](CLEANUP.md)) |
| `chapters` | `transcript?` or `input?`, `min_chapter_sec?`, `max_chapters?`, `tags?`, `ollama_model?`, `ollama_url?` | Topic chapters, YouTube issues and a YouTube kit (titles, description with `0:00` timestamps, tags) |
| `export_subtitles` | `format` (srt/vtt/ass/json), `transcript?` or `input?`, `output?`, `style?`, `word_timestamps?`, `cut_*?` | The subtitle file content, also written to `output` when given |
| `find_clips` | `transcript?` or `input?`, `min_sec?`, `max_sec?`, `max_clips?` | Ranked clips with start/end, score, hook line and reason |
| `dub` | `input`, `target` (en/bn/hi/es/fr/de/pt/ru/ar/vi/ko/ro), `consent` (must be true), `accept_license?` (MMS voices), `output?`, `transcript?`, `voice?`, `duck?`, `max_rate?`, `ollama_model?`, `ollama_url?` | Dubbed MP4 (or WAV) + SRT and a per-line report (speed-up, trimming). Refuses without consent. See [DUBBING.md](DUBBING.md) |
| `export_timeline` | `format` (fcpxml/xmeml/edl/otio), `input?`, `transcript?`, `output?`, `fps?`, `aspect?`, `chapters?`, `cut_*?` | Timeline for Final Cut, Resolve, Premiere or any NLE, with the cuts as clip events and chapter markers |
| `export_chapters` | `format?` (youtube/vtt/ffmetadata/json), `transcript?` or `input?`, `output?`, `cut_*?` | Titled chapters and the file content |
| `import_timeline` | `file` (.otio/.edl/.fcpxml/.xml), `media?`, `fps?`, `output?` | Kept source ranges for `media`, warnings (re-ordered clips, other media); renders the cut when `output` is given |
| `read_provenance` | `file`, `sidecar?` | Content Credentials: AI tools and models used, intact (hash) check, problems |
| `index_footage` | `files` (≤ 2000), `output`, `interval_sec?`, `max_frames?` | A `.footage.json` semantic index of local clips (on-device CLIP). Use it as `footage_index` for `edit_find_footage` / `edit_auto_broll`. See [SEMANTIC_SEARCH.md](SEMANTIC_SEARCH.md) |

### Edit tools (shared with the in-app agent)

The same typed tool registry the web app's chat agent uses is exposed for project files
(`<input>.chhobicut.json`, created from the transcript on first use; the video is never changed).
Details and the full argument list: [AGENT.md](./AGENT.md).

| Tool | Arguments | Result |
| --- | --- | --- |
| `edit_tools` | – | Every edit tool with its role (editor / captioner / sound / colorist) and parameter schema |
| `edit_<tool>` | `project?` or `input?`, `transcript?`, the tool's own arguments, `dry_run?` | Applies one tool (e.g. `edit_cut_silences`, `edit_trim_to_length`, `edit_reframe`, `edit_add_music`) and returns a note plus the before → after changes |
| `plan_edit` | `request`, `project?` or `input?`, `transcript?`, `apply?` | Plain-language request (English, Bengali, Hindi) → planned calls with before/after; `apply` saves them |
| `render_project` | `project`, `input`, `output?`, `resolution?` | Renders the edited project (cuts, style, emphasis, framing) to MP4 (default `<input>.edited.mp4`) |

`caption_video`, `cut_silences` and rendering `import_timeline` attach Content Credentials (embedded
manifest + `.c2pa.json`; `caption_video` takes `provenance: false` to skip and `ai_badge: true` for a
visible badge). Synthetic-likeness features (voice clone, face swap, avatar, lip-sync) are never
exposed over MCP: they need the in-app consent dialog ([RESPONSIBLE_AI.md](RESPONSIBLE_AI.md)).

Whisper is loaded once per model and kept for the life of the server, so repeated calls are fast.
Pass `transcript` (the path `transcribe` returned) to skip transcription entirely.

### Vision

| Tool | Arguments | What it does |
| --- | --- | --- |
| `critique` | `input`, `project?`, `samples?` (4–60), `vlm?`, `apply?`, `ollama_url?`, `vision_model?` | Samples frames locally (ffmpeg) and flags black frames, jump cuts, low caption contrast, shake and off-brand colours with timestamps and suggested `edit_*` fixes; `apply` saves them to `project` |
| `describe_frame` | `input`, `time_sec`, `project?`, `detail?`, `ollama_url?`, `vision_model?` | Describes one frame with a local Ollama vision model (moondream, llava, qwen2.5vl…) |

See [VISION.md](VISION.md).

## Example prompts

- "Transcribe `~/Videos/talk.mp4`, cut the bad takes and fillers, and make a 9:16 version with the Beast style."
- "List the neon caption styles, then burn the one you like best into `demo.mov`."
- "Find the three best 30–45 second clips in `podcast.mp4` and tell me why each one works."
- "I own `talk.mp4` and will label it AI-dubbed: make a Bengali dub (I accept the MMS licence)."

- "Plan an edit of `talk.mp4`: remove the ums, make it a 30 second vertical short with neon captions. Show me the before/after, then render it."

A project-based flow: `plan_edit` (or individual `edit_*` tools with `dry_run` first) →
`render_project`. A file-based flow: `transcribe` → `cut_silences` (`dry_run` first to show the plan) →
`caption_video` with the returned `transcript` → `export_subtitles`.
