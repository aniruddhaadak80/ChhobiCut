# ChhobiCut CLI

Caption, cut and export videos from the terminal, with the same caption styles and renderer as the
web app. Everything runs on your machine: Whisper via transformers.js (onnxruntime-node), ffmpeg for
decoding and encoding, and [@napi-rs/canvas](https://github.com/Brooooooklyn/canvas) to draw the
captions. No upload, no account, no watermark.

The same package ships an [MCP server](./MCP.md) for AI agents.

## Requirements

- Node.js 20.18 or newer
- `ffmpeg` and `ffprobe` on your `PATH` (or set `CHHOBICUT_FFMPEG` / `CHHOBICUT_FFPROBE`)
- The first transcription downloads the Whisper weights once (tiny ≈ 41 MB, base ≈ 77 MB, small ≈ 249 MB)
  to `~/.cache/chhobicut/models` (override with `CHHOBICUT_CACHE`). After that it works offline.

## Install

The CLI lives in [`packages/cli`](../packages/cli) and is not on npm yet. From a clone of this repo:

```bash
npm ci
npm run build:cli               # bundles packages/cli/dist/{cli,mcp}.mjs
node packages/cli/dist/cli.mjs --help
# or put it on your PATH:
npm link ./packages/cli         # → `chhobicut` and `chhobicut-mcp`
```

Once it is published, `npx chhobicut <command>` will work with no clone.

## Commands

| Command | What it does |
| --- | --- |
| `transcribe <media>` | Whisper transcription with word timestamps and filler marking → ChhobiCut JSON (or `--format srt\|vtt\|ass\|txt`) |
| `caption <video>` | Burn animated captions into an MP4. Can reframe (`--aspect 9:16`) and cut silences, fillers and bad takes in the same pass |
| `cut <media>` | Remove pauses, filler words and **bad takes** (abandoned sentence attempts; the last take is kept). Writes the trimmed media and a transcript re-timed to it |
| `clean <media>` | Smart cleanup: fillers (en/bn/hi/Hinglish), pauses over `--min-pause` with `--pad`, retakes and stutters. `--dry-run` lists every cut with an id; `--skip id,id` keeps those. See [CLEANUP.md](CLEANUP.md) |
| `chapters <transcript\|media>` | Topic chapters and a YouTube kit (titles, description with timestamps, tags); `-o` writes the description; optional `--ollama-model`. See [CLEANUP.md](CLEANUP.md) |
| `export <transcript\|media>` | Subtitles: `srt`, `vtt` (optional per-word timestamps), `ass` (karaoke, coloured like the style), `json`. NLE timelines: `fcpxml` (Final Cut / Resolve), `xmeml` (Premiere XML), `edl` (CMX3600), `otio` (OpenTimelineIO), with `--fps`, `--aspect` and chapter markers. `chapters` with `--chapter-format youtube\|vtt\|ffmetadata\|json` ([INTEROP.md](INTEROP.md)) |
| `import <file.otio\|file.edl>` | Read a cut made in another editor; `--media <video>` matches clips by file name, `-o plan.json` saves the kept ranges, `-o video.mp4` renders the cut |
| `provenance <file>` | Show and verify Content Credentials (embedded MP4 manifest or `<file>.c2pa.json`). Exit 1 when missing or the file changed since export ([RESPONSIBLE_AI.md](RESPONSIBLE_AI.md)) |
| `styles [query]` | List the caption styles (`--category bold\|boxed\|karaoke\|neon\|fun\|clean`) |
| `clips <transcript\|media>` | Find the best short-form moments (hook, completeness, keywords, pace, energy) |
| `dub <video>` | Translate and re-voice the speech on-device (MMS-TTS), each line fitted to the original timing, original audio ducked. Needs `--to <lang>` and `--consent` (plus `--accept-license` for MMS voices). See [DUBBING.md](DUBBING.md) |
| `mcp` | Start the MCP server on stdio (same as `chhobicut-mcp`) |

### Common options

| Option | |
| --- | --- |
| `-o, --output <path>` | Output file. Defaults sit next to the input: `talk.transcript.json`, `talk.captioned.mp4`, `talk.cut.mp4` |
| `-t, --transcript <path>` | Reuse a transcript (`.json` from `transcribe`, or `.srt`/`.vtt`) instead of running Whisper again |
| `-m, --model tiny\|base\|small` | Whisper size (default `base`) |
| `-l, --language <code>` | Spoken language (`en`, `hi`, `bn`, …). Auto-detected by default |
| `-s, --style <id>` | Caption style (default `hormozi`) |
| `--json` | Print one JSON object on stdout (progress stays on stderr). Errors print `{"error": "..."}` |
| `-q, --quiet` | No progress on stderr |

`caption`: `--aspect original|9:16|1:1|4:5|16:9`, `--fit fill|blur`, `--resolution <short side px>`,
`--position-y <0..1>`, `--cut-silences`, `--cut-fillers`, `--cut-bad-takes`, `--cut-all`.

`cut`: `--no-silences`, `--no-fillers`, `--no-bad-takes`, `--min-gap <sec>` (default 0.5),
`--pad <sec>` (default 0.1), `--dry-run` (print the plan only).

`export`: `-f srt|vtt|ass|json` (or inferred from `-o`), `--word-timestamps`, and the `--cut-*` flags to
export the edited timeline.

`clips`: `--min <sec>` (15), `--max <sec>` (60), `--count <n>` (5).

Exit codes: `0` success, `1` failure (bad media, ffmpeg error, unknown style…), `2` usage error.

### critique / describe

```bash
chhobicut critique talk.mp4 [--project talk.chhobicut.json] [--samples 16] [--vlm] [--apply] [--json]
chhobicut describe talk.mp4 --at 12.5 [--detailed] [--vision-model moondream] [--ollama-url http://localhost:11434]
```

The vision critic reads frames with ffmpeg on this machine; `--vlm` and `describe` use a local Ollama vision model (localhost / LAN only). See [VISION.md](VISION.md).

## Examples

```bash
# Transcribe once, then reuse the JSON for everything else
chhobicut transcribe talk.mp4 -m small -l en

# A vertical short with Beast captions, silences/fillers/bad takes removed
chhobicut caption talk.mp4 -t talk.transcript.json -s beast --aspect 9:16 --cut-all -o short.mp4

# Just tighten the edit, see what would go first
chhobicut cut talk.mp4 -t talk.transcript.json --dry-run
#   4 pauses, 3 fillers, 1 bad takes → 62.4s to 51.9s
#     bad take 12.30–14.10s: "So the thing about agents is"

# Subtitles for YouTube, laid out like the "clean" style
chhobicut export talk.transcript.json -f vtt -s clean -o talk.vtt

# Machine-readable style list for scripts
chhobicut styles --json | jq -r '.styles[].id'

# Best 3 clips between 20 and 45 seconds
chhobicut clips talk.mp4 -t talk.transcript.json --min 20 --max 45 --count 3 --json
```

## Content Credentials

`caption`, `cut` and `import -o video.mp4` attach a C2PA-style provenance manifest to what they render:
embedded in the MP4 and written next to it as `<output>.c2pa.json`, listing the AI tools used (Whisper
when this run transcribed, silence / filler cutting). `--ai-badge` (with optional `--badge-text`)
also burns a visible “AI-edited” badge into `caption` output. `--no-provenance` turns it off.

```bash
chhobicut caption talk.mp4 -s beast --aspect 9:16 --ai-badge
chhobicut provenance talk.captioned.mp4
#   Content Credentials (embedded, unsigned): ChhobiCut/0.1.0
#     intact (hash matches)
#     AI used: yes
#     - onnx-community/whisper-base_timestamped (transcription, local)
```

## Notes

- **Same look as the app.** `caption` uses `src/render/captions.ts` and `src/export/render-plan.ts`, the
  code the browser export runs, with the same `@fontsource` fonts. Emoji above keywords are drawn only
  when a colour emoji font is installed (otherwise they would render as boxes).
- **Bad takes.** A bad take is a run of words the speaker abandoned and said again: it ends at a pause,
  dash or sentence end, and the next attempt starts with the same two words and repeats most of it
  (`So today I want to… So today I want to show you this.`). Chains collapse onto the last attempt.
  Exact short doubles (`the the`, `I think I think`) are handled by the app's *Repeats* cleanup instead.
- **Cuts are frame-accurate**, so `cut` and `caption --cut-*` re-encode (H.264 + AAC).
- **Programmatic use:** `packages/cli/dist/index.mjs` exports `transcribeFile`, `captionVideo`,
  `planCuts`, `cutMedia`, `exportSubtitles`, `listStyles`, `findClips` and `createServer`.

## beat-sync

Detect the beat of a song on-device, snap a `.chhobicut.json` project to it (`--project`), or cut an energy-based highlight montage (`--montage a.mp4,b.mp4 --length 20`). See [BEAT_SYNC.md](BEAT_SYNC.md) for every option.

```bash
chhobicut beat-sync song.mp3 --project edit.chhobicut.json --pulse --transitions dissolve
chhobicut beat-sync song.mp3 --montage a.mp4,b.mp4 --length 20 --beats-per-shot 2 -o reel.mp4
```
