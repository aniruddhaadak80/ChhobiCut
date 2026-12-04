# Multi-track timeline (NLE)

ChhobiCut's editor has two timeline views under the preview:

| View | What it edits |
| --- | --- |
| **Captions** | The classic transcript timeline: waveform, caption pages, silence / filler / word cuts, B-roll lane. |
| **Tracks** | The multi-track NLE: sequences, video / audio / text tracks, clips, keyframes and transitions. |

Both edit the same project and share one undo history. A new project's timeline is just the
**main edit**: one clip on `V1` (the transcript edit of your video) and its linked audio on `A1`,
whose length follows your cuts. As long as nothing else is added, the classic renderer runs
unchanged; the moment you add a clip, a track, a keyframe or a transition, the preview and the
export switch to the multi-track compositor.

```mermaid
flowchart LR
  P[Project] --> W[words, cuts, captions, look]
  P --> T[timeline]
  T --> M[media bin]
  T --> S1[Sequence: Main 16:9]
  T --> S2[Sequence: Short 9:16]
  S1 --> V2[V2 overlay track] & V1[V1: main edit clip] & A1[A1: main audio] & A2[A2: music]
  W -.edited time.-> V1
  S1 & S2 --> E[evaluate.ts] --> C[compose.ts] --> PV[Preview canvas] & EX[MP4 / GIF / WebM export]
```

<p align="center"><img src="assets/screenshots/editor-tracks.png" width="90%" alt="Multi-track timeline with a keyframed title, the main edit and its audio, and the clip inspector"/></p>

## Concepts

| Term | Meaning |
| --- | --- |
| **Sequence** (mix) | One timeline with its own frame shape (`aspect`, or `null` = follow the Format panel) and optional fps. A project holds any number; they share the media bin and the captions. |
| **Track** | `video`, `text` (both visual) or `audio`. Visual tracks are layers: the first in the array is the bottom (V1). Unlimited. Flags: `locked`, `muted` (audio), `hidden` (visual), `solo`. |
| **Clip** | `start` / `duration` on the timeline, `in` point in the source, optional `speed`, `fit`, `transform`, `volume`, `keyframes`, `transitionIn`, `link`. |
| **Source** | `main` (the transcript edit, in *edited* seconds), `media` (a file in the bin), `text`, or `color`. |
| **Link** | Clips sharing a `link` id (a video and its sound) move, trim, split and delete together. |
| **`follow`** | A `main` clip whose length tracks the transcript edit. It freezes to a fixed length the first time you trim, move or split it. |

## Editing

| Action | Mouse / touch | Keyboard |
| --- | --- | --- |
| Select | click a clip (Shift adds) | Tab to a clip |
| Move (also to another track of the same kind) | drag the clip | ← / → nudge 1 frame, Shift = 1 s |
| Trim | drag a clip edge | |
| Ripple trim | turn on **RPL** in the toolbar, then trim | |
| Split at playhead | ✂ button | `S` |
| Delete / ripple delete | 🗑 / ripple button | `Delete` / `Shift+Delete` |
| Snap | 🧲 toggle (edges, markers, playhead) | |
| Seek | click / drag the ruler or an empty lane | ruler: ← / → |

Clips placed over other clips **overwrite** them (the clip underneath is trimmed or split), like
an overwrite edit in other NLEs. The inspector (right of the tracks, or below on phones) edits
the selected clip: position, scale, rotation, opacity (visual) or volume (audio), each with a ◇
keyframe button at the playhead and an easing (linear, ease in / out / in-out, hold), plus fit,
speed, text and colours, and the **transition in** (dissolve, dip to black, push, wipe, zoom;
audio tracks crossfade).

### Transitions

A transition on clip B blends from the clip that ends exactly where B starts, centred on the cut
(half before, half after; source handles are used when available, otherwise the edge frame is
held). With no clip before B, B transitions in from whatever is underneath.

### Sequences: one project, many shapes

**New 9:16 short** copies the active sequence (new ids, same media and captions) with a 9:16
frame. Main-edit clips are reframed with the project's reframe settings and face tracking; media
clips use their own fit and transform. The sequence picker switches between them; export renders
the active one.

## Project file (`*.chhobicut.json`)

**Tracks → Save project file** downloads the project as JSON (media stays on your device).
The file is made for git:

- `format: "chhobicut.project"`, `version: 2`, validated with zod (`src/nle/schema.ts`),
- stable, never-reused ids (`seq_…`, `trk_…`, `clp_…`), sorted keys, numbers rounded to 6 decimals,
- small objects on one line (one word, one keyframe, one transform per line), so a change is a one-line diff,
- older files are migrated step by step (`MIGRATIONS` in `src/nle/serialize.ts`); the inherited
  single-video project is version 1 and opens as version 2 with its main edit on V1/A1.
  Files from a newer version are refused with a clear message.

```json
{
  "format": "chhobicut.project",
  "version": 2,
  "project": {
    "id": "…",
    "name": "Launch video",
    "timeline": {
      "activeSequenceId": "seq_main",
      "media": [{"duration": 12.5, "height": 1080, "id": "med_x1", "kind": "video", "mime": "video/mp4", "name": "broll.mp4", "width": 1920}],
      "sequences": [ … ]
    },
    "words": [
      {"end": 0.42, "id": "w1", "start": 0.1, "text": "Hello"}
    ]
  }
}
```

## Lossless cut

<p align="center"><img src="assets/screenshots/lossless-cut.png" width="80%" alt="Lossless cut dialog: segment list, keyframe warning with snap, merge and chapter export"/></p>

**Tracks → Lossless cut** (the yellow scissors) opens a LosslessCut-style segment list for the
project's video or any other file:

- segments with start / end / chapter name, set from the playhead or typed,
- **keyframe awareness**: packets are copied, so a video segment can only start on a keyframe.
  When it does not, the row warns where the copy will really start and offers **Snap to keyframe**,
- **Merge into one file** or **one file per segment**, in MP4, MOV, MKV or WebM (only containers
  that can hold the source codecs are offered: that is a remux),
- **chapters** as WebVTT, FFmpeg metadata (`;FFMETADATA1`) or YouTube description timestamps;
  after a merge they use the real (keyframe-aligned) positions in the output.

Implementation: `src/nle/lossless.ts` reads packets with Mediabunny's `EncodedPacketSink` and
writes them with `EncodedVideoPacketSource` / `EncodedAudioPacketSource`, shifting timestamps;
nothing is decoded or encoded and nothing leaves the browser.

## API for agents and MCP

Everything in `src/nle` except `ui/`, `state.ts`, `actions.ts` and the preview/export glue is pure
TypeScript with no React or DOM. Import it from `src/nle/index.ts`.

```ts
import { applyOps, createHistory, defaultTimeline, evaluateVisual, serializeProject, type NleOp } from './src/nle'

const env = { mainDuration: 42.5 } // length of the transcript edit (edited seconds)
const ops: NleOp[] = [
  { op: 'addTrack', kind: 'text', id: 'trk_titles' },
  { op: 'addClip', track: 'trk_titles', clip: { id: 'clp_title', source: { type: 'text', text: 'Day 1' }, start: 0, duration: 3 } },
  { op: 'setKeyframe', clip: 'clp_title', prop: 'scale', t: 0, value: 0.6, ease: 'ease-out' },
  { op: 'setKeyframe', clip: 'clp_title', prop: 'scale', t: 0.6, value: 1 },
  { op: 'splitClip', time: 10 },
  { op: 'setTransition', clip: 'clp_main_v', transition: { type: 'dissolve', duration: 0.5 } },
  { op: 'addSequence', name: 'Short', aspect: '9:16', from: 'seq_main' },
]
const timeline = applyOps(defaultTimeline(), ops, env)
```

| Op | Arguments (all take optional `seq`, default = active sequence) |
| --- | --- |
| `addSequence` | `name`, `aspect` (`'9:16'`, `'16:9'`, `'1:1'`, `'4:5'`, `'original'` or `null`), `fps?`, `from?` (copy), `withMain?`, `id?` |
| `removeSequence`, `setActiveSequence` | `seq` |
| `updateSequence` | `name?`, `aspect?`, `fps?`, `background?` |
| `addTrack` | `kind` (`video` / `audio` / `text`), `id?`, `name?`, `index?` |
| `removeTrack`, `moveTrack` | `track`, (`index`) |
| `setTrack` | `track`, `name?`, `locked?`, `muted?`, `solo?`, `hidden?` |
| `addMedia` / `removeMedia` | `media` (a `MediaRef`) / `media` (id; removes its clips) |
| `addClip` | `track`, `clip: { source, start, duration?, in?, … }`, `mode?: 'overwrite' \| 'insert'` |
| `moveClip` | `clip`, `start`, `track?`, `unlinked?`, `snap?: { threshold, playhead? }` |
| `trimClip` | `clip`, `edge: 'start' \| 'end'`, `time`, `ripple?`, `unlinked?`, `snap?` |
| `splitClip` | `time`, `clip?` (omit = every clip under `time` on unlocked tracks) |
| `deleteClips` | `clips`, `ripple?` |
| `rippleDeleteRange` | `start`, `end` (all unlocked tracks) |
| `setClip` | `clip`, `name?`, `speed?`, `fit?`, `volume?`, `transform?`, `text?`, `color?` |
| `setKeyframe` / `removeKeyframe` / `clearKeyframes` | `clip`, `prop` (`x y scale rotation opacity volume`), `t` (clip-local s), `value`, `ease?` |
| `setTransition` | `clip`, `transition: { type, duration, direction?, color?, ease? } \| null` |
| `linkClips` / `unlinkClips` | `clips` |
| `addMarker` / `removeMarker` | `t`, `label` / `marker` |

Rules every op follows:

- **Pure**: returns a new timeline, never mutates its input; throws `NleError` (`locked`,
  `not_found`, `invalid`, `kind`) instead of half-applying.
- **Locked tracks** refuse edits; linked clips on locked tracks block the whole group.
- **Clamping**: trims stay inside the source media; clips never start before 0.
- `createHistory(timeline)` gives a standalone undo/redo stack (`apply`, `commit`, `undo`, `redo`)
  for callers outside the editor. In the editor, `editTimeline(ops)` (`src/nle/state.ts`) applies
  ops to the open project as one undo step.
- `evaluateVisual(seq, t, media, env)` / `evaluateAudio(...)` say exactly what is on screen and
  audible at `t`; `serializeProject` / `parseProjectFile` read and write the project file.

## Files

| File | Role |
| --- | --- |
| `src/nle/schema.ts` | zod schema of the timeline and the project file, types |
| `src/nle/model.ts` | defaults, lookups, durations, `isSimpleSequence` |
| `src/nle/ops.ts` | public ops + serialisable `NleOp` / `applyOp` |
| `src/nle/keyframes.ts` | easing (incl. cubic-bezier) and interpolation |
| `src/nle/snap.ts` | snap points and snapping |
| `src/nle/evaluate.ts` | visual layers, transitions and audio gains at a time |
| `src/nle/compose.ts` | canvas compositor (preview and export) |
| `src/nle/audio-mix.ts` | offline sequence mix for export |
| `src/nle/export.ts` | sequence export (MP4, GIF, transparent WebM) |
| `src/nle/serialize.ts` | stable JSON, migrations, validation |
| `src/nle/lossless.ts` | lossless cut / merge / remux and chapters |
| `src/nle/ui/*` | Tracks view, inspector, multi-track preview, lossless dialog |

## Known limits

- The multi-track preview plays the main edit's own audio track; the noise removal, music bed,
  SFX and loudness pass are applied in the export (and in the Captions view's preview).
- Sequence exports render on the main thread (the classic single-track export still uses the worker).
- Lossless merge needs every piece to share codecs and settings; segments of one file always do.
