# Pro editor hand-off: FCPXML, Premiere XML, EDL, OpenTimelineIO

ChhobiCut does the fast part (captions, silence and filler cuts, bad takes, reframing) and hands the
**edit decision list** to a full NLE for the finishing pass. The timeline references your original
media, so nothing is re-encoded and the other editor gets frame-accurate cuts.

```mermaid
flowchart LR
  A[Video in ChhobiCut] -->|cuts, chapters| T[Neutral timeline<br/>whole frames]
  T --> F[FCPXML 1.10<br/>Final Cut · Resolve]
  T --> X[xmeml v4<br/>Premiere · Resolve · Avid · Kdenlive]
  T --> E[CMX3600 EDL<br/>any NLE]
  T --> O[OpenTimelineIO .otio<br/>Resolve · Premiere · Nuke · Hiero]
  O -->|re-cut there| I[Import OTIO / EDL / FCPXML / xmeml]
  E --> I
  F --> I
  X --> I
  I -->|kept ranges| A
```

## Export (web app)

**Export → Pro editors** (right column):

| Button | File | Opens in | Notes |
|---|---|---|---|
| FCPXML | `.fcpxml` | Final Cut Pro 10.6+, DaVinci Resolve 17+ | One `asset-clip` per kept range on the primary storyline; chapters as `chapter-marker` |
| Premiere XML | `.xml` | Premiere Pro, Resolve, Avid, Kdenlive, Shotcut | xmeml v4, linked V1 + stereo A1/A2 clip items, sequence markers |
| EDL | `.edl` | Every NLE | CMX3600, non-drop-frame, `* FROM CLIP NAME` for relinking, `* LOC` markers |
| OpenTimelineIO | `.otio` | Resolve 18+, Premiere (OTIO plug-in), Nuke Studio, Hiero, `otioconvert` | Timeline.1 / Track.1 / Clip.2 / Marker.2; captions and Content Credentials in `metadata.chhobicut` |

* **Timeline frame rate**: pick the rate of your footage (23.976, 24, 25, 29.97, 30, 50, 59.94, 60).
  Cuts are quantised to whole frames once, so all four formats agree frame for frame.
* **Sequence size** follows the project's reframe (9:16 → 1080×1920). Only the cut list travels;
  reframe, captions and effects are rendered by ChhobiCut. For burned captions use the MP4, for
  editable captions also download the **SRT** or the transparent **Overlay** WebM.
* **Relinking**: browsers only know the file name, so the timeline points at `talk.mp4`. In the
  NLE choose *Relink / Reconnect media* and pick the folder. The CLI writes absolute `file://` paths.

## Chapters

**Export → Chapters** builds sentence-aligned chapters from the edited transcript (roughly one every
duration ÷ 6, at least 45 s, never shorter than 10 s) titled by their opening line:

| Button | Format | Use |
|---|---|---|
| YouTube | `0:00 Title` lines | Paste into the video description |
| VTT | WebVTT chapters | `<track kind="chapters">`, Vimeo, video.js |
| FFmeta | `;FFMETADATA1` | `ffmpeg -i video.mp4 -i chapters.ffmetadata.txt -map_metadata 1 -codec copy out.mp4` |

The same chapters are added as markers to every timeline export.

## Import a cut (OTIO, EDL, FCPXML, Premiere XML)

**Export → Import cut** reads a cut list made elsewhere and applies it to the open video:

* the first video track (OTIO, Premiere XML), the primary storyline (FCPXML: `asset-clip` and
  `clip`, gaps advance time, connected clips on lanes are skipped with a note) or all video
  events (EDL) are read; audio-only twins and black
  (`BL`) events are ignored; sequences starting at `01:00:00:00` are rebased;
* clips that reference another file are skipped (matched by file name); when nothing matches
  by name (EDL reels often have none) every clip is used;
* ChhobiCut keeps one source in source order, so re-ordered or repeated clips are reported in a
  toast and merged; transitions become cuts;
* the import replaces the current cuts (one undo step).

EDLs store no frame rate: set **Timeline frame rate** first.

### Safety

Every import is size-limited (8 MB) and its result is validated with zod before it touches the
project (`src/interop/schema.ts`). FCPXML and Premiere XML are read by a small XML reader
(`src/interop/xml.ts`) that refuses any DTD internal subset, external id or `<!ENTITY>`, so
XXE and entity-expansion ("billion laughs") attacks cannot work; it decodes only the five XML
built-in entities and numeric references, caps elements, depth, attributes and text, and walks
without recursion. fast-check fuzz properties cover all four importers
([INPUT_VALIDATION.md](INPUT_VALIDATION.md)).

## CLI and MCP

```bash
# Timelines (the format comes from -f or the extension; .xml = Premiere XML)
chhobicut export talk.mp4 -t talk.transcript.json -f fcpxml --cut-all -o talk.fcpxml
chhobicut export talk.mp4 -f edl --fps 25 -o talk.edl                # whole clip, no Whisper
chhobicut export talk.mp4 -t talk.transcript.json -o talk.otio --aspect 9:16

# Chapters
chhobicut export talk.transcript.json -f chapters --chapter-format youtube

# Import a cut from Resolve / Premiere and render it
chhobicut import resolve.otio --media talk.mp4 --json                # kept ranges
chhobicut import premiere.edl --media talk.mp4 --fps 29.97 -o talk.recut.mp4
chhobicut import final-cut.fcpxml --media talk.mp4 -o talk.recut.mp4
chhobicut import premiere.xml --media talk.mp4 --json
```

MCP tools: `export_timeline`, `export_chapters`, `import_timeline` (see [MCP.md](MCP.md)).

## Tested

Golden files for every writer live in `src/interop/__tests__/golden/`; the tests also parse each XML
with a DOM parser, round-trip EDL and OTIO through the readers, and check 29.97 rational times and
SMPTE drop-frame maths.
