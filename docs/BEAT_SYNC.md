# Beat sync and highlight montage

ChhobiCut finds the beat of a music track **on your device** and lines your edit up with it:
cuts, transitions, title pops and timeline markers land on the beat, or a whole highlight reel is
cut from your clips to the music. No upload, no account, no API key, and no GPL code: the detector
is ChhobiCut's own MIT TypeScript (`src/beat/`), the same in the browser, the CLI and the MCP server.

| What | Where | How |
| --- | --- | --- |
| Tempo, beats, bars, onsets, energy | `src/beat/detect.ts` | Spectral-flux onset envelope → autocorrelation tempo → dynamic-programming beat tracker |
| Snap cuts / transitions / pops / markers | `src/beat/sync.ts` | Pure NLE ops (one undo step in the app, replayable by agents) |
| Energy-based highlight montage | `src/beat/montage.ts` | Loudest non-overlapping moments, one shot per N beats, music on A1 |
| Browser decode | Web Audio (`decodeAudioData` + `OfflineAudioContext`) | Mono 22.05 kHz, analysed off the main thread |
| CLI | `chhobicut beat-sync` | ffmpeg decode, project in → project out, montage → MP4 |
| MCP | `beat_sync` tool | Same options as the CLI |

## How the detector works

```mermaid
flowchart LR
  A[Music file] -->|Web Audio / ffmpeg| B[Mono PCM 22.05 kHz]
  B --> C[Hann-windowed FFT<br/>log spectral flux]
  C --> D[Onset envelope<br/>detrend + normalise]
  D --> E[Autocorrelation<br/>+ 120 BPM log-normal prior]
  E --> F[DP beat tracker<br/>Ellis 2007]
  F --> G[Beats + bar phase<br/>= downbeats]
  D --> H[Peak picking = onsets]
  B --> I[RMS = energy curve]
```

1. **Onset strength.** Frames of ~46 ms every ~10 ms, Hann window, radix-2 FFT, then the sum of
   positive log-magnitude changes per bin (spectral flux) up to 11 kHz.
2. **Tempo.** The autocorrelation of the onset envelope, weighted by a log-normal prior centred on
   120 BPM (one octave wide) and rewarded for metrical harmonics, gives the beat period with
   sub-frame precision. `confidence` (0–1) is how periodic the envelope is at that period.
3. **Beats.** Dynamic programming picks the beat times that maximise onset strength while keeping
   the spacing close to the period (`tightness`). The grid is extended back through quiet intros.
4. **Bars.** For 4/4 (configurable), the phase whose beats carry the most onset energy is bar 1.
5. **Energy.** RMS loudness, smoothed and normalised to 0–1 at 10 values per second. The montage
   uses it to rank moments in your clips.

On a 2-CPU laptop a 3-minute song analyses in well under a second; the analysis is capped at 15
minutes by default (`maxSeconds`) so budget phones stay responsive.

## In the editor

Open the **Tracks** view and press the **Beat sync** button (music note) in the toolbar.

1. **Pick the music**: any audio clip in the sequence (its position on the timeline is used, so the
   grid follows where you dropped the song), or a file from your device.
2. **Analyse**: shows BPM, confidence and bar count.
3. Choose what to sync:

| Option | Effect |
| --- | --- |
| Beat markers | A marker on every beat (`♪ bar.beat`, bar starts in red). Markers are snap targets, so dragging and trimming by hand also snaps to the beat. Re-running replaces them. |
| Snap cuts | Each butt cut moves to the nearest beat (both neighbours trimmed so they stay butted); loose clips move onto the beat. Locked tracks and clips without enough handle are left alone. |
| Bars only | Snap to bar starts instead of every beat. |
| Transitions | Existing transitions are retimed to one beat; optionally a dissolve is added on every cut. |
| Title pops | Text clips scale up on each beat they cover (a little more on bar starts) and settle back. |

Everything is one undo step.

**Highlight montage** builds a new sequence from the video clips in your media bin: their audio
energy ranks every moment, the best non-overlapping ones are laid out one per bar (or 2 / 1 beats)
in source order, and the music goes on A1 starting on its first bar.

## CLI

```bash
# Analyse only
chhobicut beat-sync song.mp3 --json

# Snap a saved project to the beat, with pops and a dissolve on every cut
chhobicut beat-sync song.mp3 --project edit.chhobicut.json --pulse --transitions dissolve
#   -> edit.beat.chhobicut.json (or -o)

# 20-second highlight reel from two clips, 2 beats per shot, vertical
chhobicut beat-sync song.mp3 --montage a.mp4,b.mp4 --length 20 --beats-per-shot 2 \
  --width 1080 --height 1920 -o reel.mp4

# Plan only
chhobicut beat-sync song.mp3 --montage a.mp4,b.mp4 --dry-run --json
```

| Option | Default | Meaning |
| --- | --- | --- |
| `--project <file>` | | Project to sync (active sequence) |
| `--grid beats\|downbeats` | beats | Snap targets |
| `--max-shift <sec>` | ½ beat | Farthest a cut may move |
| `--offset <sec>` | 0 | Where music time 0 sits on the sequence |
| `--no-markers`, `--no-snap` | | Skip markers / cut snapping |
| `--transitions retime\|dissolve\|dip\|push\|wipe\|zoom` | off | Retime or add transitions |
| `--transition-beats <n>` | 1 | Transition length in beats |
| `--pulse` | off | Title pops on beats |
| `--montage a,b,…` | | Clips for a highlight montage |
| `--length <sec>` | 30 | Montage length |
| `--beats-per-shot <n>` | 4 | Shot length in beats |
| `--order chronological\|energy` | chronological | Shot order |
| `--width`, `--height` | 1280×720 | Montage frame size |
| `--sensitivity <0..1>`, `--prefer-bpm <n>` | 0.5, 120 | Detector tuning |

## MCP tool `beat_sync`

| Argument | Meaning |
| --- | --- |
| `music` | Music (or any media) file |
| `project`, `project_output?` | Project to sync and where to write it |
| `grid?`, `offset_sec?`, `max_shift_sec?`, `markers?`, `snap_cuts?`, `transitions?`, `transition_beats?`, `pulse?` | Sync options as above |
| `montage_sources?`, `length_sec?`, `beats_per_shot?`, `order?`, `output?`, `width?`, `height?`, `dry_run?` | Montage options |
| `full?` | Return every beat (default: first 64) |

Returns `bpm`, `confidence`, `beats`, `downbeats`, the sync report and/or the montage plan
(`shots[]` with `source`, `in`, `start`, `duration`, `energy`) and the output paths.

Example prompt: *"Cut a 15-second reel from clip1.mp4 and clip2.mp4 to track.mp3, two beats per
shot, then snap my edit.chhobicut.json to the same song with title pops."*

## Library

```ts
import { detectBeats, beatSync, planMontage, buildMontage } from './src/beat'

const analysis = detectBeats(pcm, 22050)               // mono Float32Array
const { timeline, ops, report } = beatSync(tl, analysis, { pulse: true, transitions: 'retime' }, env)
const plan = planMontage(analysis, [{ id: 'med_a', duration: 30, energy }], { targetDuration: 20 })
```

`beatSync` returns the NLE ops it applied, so an agent can replay them with `applyOps`.

## Limits

- Assumes a steady tempo per track (tempo changes within a song follow the beat tracker but the
  reported BPM is the median). Very rubato or beatless music gives a low `confidence`.
- Downbeats assume a fixed metre (4 by default, `beatsPerBar` 2–8).
- Montage energy is audio loudness; motion-based scoring is a future improvement.
