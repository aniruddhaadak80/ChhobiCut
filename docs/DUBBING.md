# Dubbing and voiceover

ChhobiCut can translate what is said in a video and speak it again in another language, on your
own device. Pick the same language as the video and you get an **AI voiceover** instead: the
script read by a synthetic narrator, timed to the original speech.

Nothing is uploaded. Translation runs on Opus-MT / NLLB-200 in the browser (or a local Ollama
server if you prefer), speech runs on MMS-TTS through transformers.js, and the mix is
done in JavaScript. Models download once, on first use, and are cached for offline use.

| | |
|---|---|
| **Where** | Editor → **AI** panel → **Dub & voiceover**, the `chhobicut dub` command, and the MCP `dub` tool |
| **Input** | A video (or audio file) with a transcript (run captions first) |
| **Output** | Web app: dubbed audio (WAV), voice-only track (WAV), dub subtitles (SRT). CLI / MCP: the dubbed MP4 (video stream copied, new AAC track tagged with the language) + SRT |
| **Languages** | English, বাংলা, हिन्दी, Español, Français, Deutsch, Português, Русский, العربية, Tiếng Việt, 한국어, Română |
| **API keys** | None. Optional: a local Ollama model for translation |
| **Consent** | Required every time (see below) |

## How it works

```mermaid
flowchart LR
  T[Transcript words] --> S[Sentences<br/>pause + punctuation]
  S -->|same language| V
  S --> X[Translate<br/>Opus-MT / NLLB-200<br/>or local Ollama]
  X --> V[TTS per sentence<br/>MMS-TTS<br/>WebGPU → WASM]
  V --> F[Fit to timing<br/>trim padding · speed up ≤1.35×<br/>pitch kept · fade if still long]
  A[Original audio] --> D[Duck under the dub]
  F --> M[Mix + peak guard]
  D --> M
  M --> O[WAV / MP4 + SRT]
```

1. **Sentences.** The transcript is split into sentence-sized lines (punctuation, pauses over
   0.6 s, at most 24 words), the same segmentation the caption translator uses.
2. **Translate.** Each line is translated on its own so the result can never drift out of
   sync. On-device models are chosen by language pair (a 113 MB Opus-MT pair when one exists,
   otherwise NLLB-200 600M). With **Translate with local Ollama** on, lines go to your own
   Ollama server instead; only `localhost` / `127.0.0.1` / `::1` URLs are accepted.
3. **Speak.** Each line is synthesised in a dedicated Web Worker. WebGPU is used when the browser
   has it, and any WebGPU failure falls back to WASM. The CLI uses the CPU.
4. **Fit.** Each dubbed line starts where its source sentence started and may run until the next
   sentence starts. Leading / trailing silence is trimmed. A line that is still too long is sped
   up with a pitch-preserving time stretch (WSOLA), at most 1.35× by default (`--max-rate`).
   Lines are never slowed down. If even the cap is not enough, the tail is trimmed with a 40 ms
   fade, and the report says how much.
5. **Duck and mix.** The original audio stays underneath (music, ambience, laughter) and dips to
   15 % (about −16 dB, adjustable) while the dub speaks, with a 120 ms look-ahead and a 350 ms
   release. Peaks are kept under −0.2 dBFS.

## Voices and licences

| Language | Default voice | Licence | Download |
|---|---|---|---|
| English | `Xenova/mms-tts-eng` | CC-BY-NC-4.0 | ~40 MB |
| हिन्दी | `Xenova/mms-tts-hin` | CC-BY-NC-4.0 | ~40 MB |
| বাংলা | `payam1394/traxlate-mms-tts-ben` (community ONNX export of `facebook/mms-tts-ben`) | CC-BY-NC-4.0 | ~40 MB |
| es, fr, de, pt, ru, ar, vi, ko, ro | `Xenova/mms-tts-<lang>` | CC-BY-NC-4.0 | ~40 MB each |

Sizes are approximate. Meta's MMS-TTS weights are **non-commercial**. ChhobiCut never bundles them;
they download from Hugging Face only after you accept that licence in the consent box (or pass
`--accept-license` / `accept_license: true`). **Today every voice is MMS-TTS, so dubs are for
non-commercial use** until a permissive voice lands. The voice catalogue lives in [`src/dub/voices.ts`](../src/dub/voices.ts); the worker only
loads ids from that list.

Planned permissive voices: Kokoro-82M (Apache-2.0) for English and Hindi, once its phonemiser can
ship without GPL dependencies. SpeechT5 (MIT) was tried and left out: its ONNX export fails to run
in the transformers.js version ChhobiCut ships (`Missing the following inputs: speaker_embeddings…`).

## Consent and disclosure

A dub puts words in someone's mouth, so ChhobiCut asks every time:

- **Rights:** you own the video or have permission to dub its voice.
- **Disclosure:** you will label the result as AI-dubbed.
- **Licence:** for MMS voices, you accept the non-commercial licence.

The same check (`src/dub/consent.ts`) guards the app, the CLI (`--consent`, `--accept-license`) and
the MCP tool (`consent`, `accept_license`), so an agent cannot dub without the user saying yes.
CLI / MCP output also carries an `AI-dubbed with ChhobiCut (synthetic voice)` comment in the file
metadata.

ChhobiCut uses generic synthetic voices. It does not clone the speaker's voice.

## In the editor

1. Transcribe the video (captions).
2. Open **AI → Dub & voiceover**, pick the language and voice.
3. Set **Original audio under the dub** (0 % replaces it, 100 % keeps it at full level).
4. Optionally switch on **Translate with local Ollama** and give the URL and model.
5. Tick the consent boxes and press **Dub video**. Progress shows the stage (downloading voice,
   translating, speaking, mixing); the ✕ cancels and frees the models.
6. Preview the result and download the dubbed audio, the voice-only track or the SRT. To get a
   finished MP4 with the dub muxed in, use `chhobicut dub` (below); mixing the dub straight into
   the in-browser export is the next step on the roadmap.

Low-end devices: the voice models are small (~40 MB; a Hindi or Bengali line synthesises in about 4 s on a 2-core CPU, model load included) and run on WASM, one line at a time, so a
4 GB phone can dub short videos. Cancel frees the worker immediately.

## CLI

```bash
# Bengali dub of an English talk (MMS voice, so --accept-license)
chhobicut dub talk.mp4 -t talk.transcript.json --to bn --consent --accept-license

# English voiceover of an English video, original at 25 %
chhobicut dub talk.mp4 -t talk.transcript.json --to en --duck 0.25 --consent --accept-license -o talk.voiceover.mp4

# Hindi via a local Ollama model, audio only
chhobicut dub talk.mp4 --to hi --ollama-model qwen2.5:7b --consent --accept-license -o talk.hi.wav
```

| Option | Default | |
|---|---|---|
| `--to <lang>` | (required) | Dub language; same as the source = voiceover |
| `--voice <id>` | first voice for the language | Any id from the table above |
| `--duck <0..1>` | `0.15` | Original level under the dub |
| `--max-rate <1..2>` | `1.35` | Fastest speed-up used to fit a line |
| `--ollama-model`, `--ollama-url` | off, `http://localhost:11434` | Translate with a local Ollama model |
| `--consent` | (required) | Rights + disclosure |
| `--accept-license` | off | Needed for MMS-TTS voices |
| `--no-srt` | writes SRT | Skip the `.srt` of dubbed lines |
| `-o, --output` | `<input>.<lang>.dub.mp4` | `.wav` writes audio only |

`--json` prints the result, including a per-line report (`start`, `end`, `source`, `text`, `rate`,
`trimmedSec`).

## MCP

Tool `dub`: `input`, `target`, and `consent: true` are required; `accept_license: true` for MMS
voices; optional `output`, `transcript`, `voice`, `duck`, `max_rate`, `ollama_model`, `ollama_url`,
`model`, `language`. Without consent the tool returns an error that tells the agent to ask the
user first.

## Code map

| File | What it does |
|---|---|
| `src/dub/pipeline.ts` | `runDub()`: sentences → translate → speak → fit → mix, with injectable models (tests use fakes) |
| `src/dub/fit.ts` | WSOLA time stretch, slot fitting, track render, ducked mix, WAV encoder (pure) |
| `src/dub/voices.ts` | Voice catalogue with licences and sizes |
| `src/dub/consent.ts` | Consent gate shared by app, CLI and MCP |
| `src/dub/ollama.ts` | Loopback-only Ollama translation |
| `src/dub/tts.ts`, `tts.worker.ts`, `client.ts`, `protocol.ts` | transformers.js TTS loader, worker with validated messages, lazy client |
| `src/dub/DubSection.tsx`, `actions.ts`, `i18n.ts` | Editor UI and strings (en / bn / hi) |
| `packages/cli/src/dub.ts` | Node pipeline, ffmpeg decode and mux |
