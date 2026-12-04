# Motion graphics, style packs and colour

The **Motion** panel (desktop tab, phone bottom sheet, key `8`, or "Open Motion" in the command palette) holds four tools:

| Tab | What it does |
|---|---|
| **Packs** | 14 one-click style packs: caption style + motion graphics + cut transitions + colour grade + finishing look + music mood |
| **Graphics** | Motion-graphics templates you add at the playhead and edit (text, colours, font, position, size, timing, numbers, chart data) |
| **Colour** | Grade (log conversion, exposure, contrast, saturation, white balance, wheels, curves, `.cube` LUT), cut transitions, finishing look and live scopes |
| **Match** | "Edit mine like this": analyse a reference video and apply its pacing and look to your edit |

Everything runs on your device. Reference videos and LUT files are never uploaded.

| Style packs | Colour grade + scopes |
|---|---|
| ![Motion panel with the Kolkata Film Noir pack applied](assets/screenshots/editor-motion-packs.png) | ![Colour tab with the histogram scope and grade controls](assets/screenshots/editor-motion-color.png) |

## How a frame is drawn

The preview, the export worker and the CLI all call the same pure functions, so what you see is what you export.

```mermaid
flowchart LR
  V[Source frame<br/>reframe + auto-zoom] --> B[B-roll]
  B --> G[Grade<br/>baked 3D LUT · WebGL2]
  G --> T[Cut transition]
  T --> L[Look<br/>wash · scanlines · grain · vignette · bars]
  L --> C[Captions + subtitle line]
  C --> O[Overlays<br/>stickers · title · progress]
  O --> M[Motion graphics<br/>templates]
```

* The grade, transition and look sit **under** the captions; the motion graphics sit **on top** of everything.
* Templates are timed on the **edited** timeline (after cuts), so a lower third at 0:04 stays at 0:04 of the output whatever you cut before it.
* Every template is a pure function of `(item, local time, frame size)`: no clocks, no `Math.random`, all lengths relative to the frame. Grain and glitch use a seeded hash of the frame number. Tests render each template twice with `@napi-rs/canvas` and require byte-identical frames.
* The export worker loads the motion items' fonts with the caption font, so worker and main-thread exports match.

## Templates

| Template | Notes |
|---|---|
| Title card | Panel wipes in, lines rise in, accent bar grows; `*word*` is drawn in the accent colour |
| Lower third | Name strap + role strap with an accent bar |
| Callout | Pulsing target ring, a leader line that draws on, a label box that pops |
| Chapter bar | Segmented progress bar with step labels that light up as the video plays |
| Word pops | Kinetic type: words pop in one after another with overshoot |
| Typewriter | Types grapheme by grapheme (Bengali/Devanagari conjuncts stay whole), blinking caret |
| Highlighter | Marker strokes sweep behind the accent words |
| Counter | Big number counting up (ease-out), with prefix/suffix, decimals |
| Stat card | Card with label, counting value and a ▲/▼ change |
| Chart race | Up to 10 bars; values interpolate and ranks swap smoothly between keyframes |

A graphic you add lands at the playhead; if another one is already on screen there, it moves to the nearest free height so the two never sit on top of each other (the **Vertical position** slider puts it anywhere).

Numbers can use Latin (`123`), Bengali (`১২৩`) or Devanagari (`१२३`) digits, with international (`1,000,000`) or Indian (`10,00,000`) grouping. Fonts are the app's self-hosted fonts (works offline), including Noto Sans Bengali and Noto Sans Devanagari; other scripts fall back automatically.

## Style packs

Each pack is plain data validated by `PackSchema` (zod) in `src/motion/packs.ts`.

| Pack | Captions | Graphics | Cut | Grade | Music |
|---|---|---|---|---|---|
| Clean OS | Minimal | title card, callouts, stat cards | zoom punch | bright, clean | upbeat |
| Caption News | Headline | lower third, highlighter, counters, progress bar | whip | punchy | upbeat |
| Swiss Grid | Classic Box | title card, chapter bar, stat cards | dip | desaturated, contrasty | ambient |
| Tactile Paper | Marker | typewriter, highlighter | dip | warm paper, grain | lo-fi |
| Kinetic Doc | Stamp | word pops, title card, counters | flash | black & white, grain | ambient |
| Hologram HUD | Cyber | callouts, typewriter, stat cards | glitch | cool cyan, scanlines | ambient |
| Whiteboard | Handwritten | title card, chapter bar, highlighter | blur | bright | lo-fi |
| Data Story | Podcast | chart race, stat cards, lower third, progress bar | zoom punch | clean | upbeat |
| Bollywood Masala | Sunset | title card, word pops, counter | film burn | saturated, warm | upbeat |
| Kolkata Film Noir | Cinema | title card, lower third | dip | monochrome, crushed, cinema bars | ambient |
| Step Deck | Hormozi Box | chapter bar, counters, word pops | whip | punchy | upbeat |
| Lo-fi Diary | Typewriter | typewriter notes | blur | faded film | lo-fi |
| Neon Nights | Neon Tube | word pops, title card | glitch | magenta–teal split | upbeat |
| Podcast Pro | Podcast | lower third, highlighter, progress bar | none | natural | none |

Graphics are **placed from your transcript**: `intro` (the first sentence becomes the hook), `outro`, `speaker` (project name as a lower third), `keywords` (spread over the edit, works for Bengali and Hindi too), `numbers` (spoken numbers such as `250%`, `$1,200,000` or `১২০০` become counters and stat cards) and `chapters`. Placement is deterministic and never overlaps two graphics; when two numbers are spoken close together, the first card is shortened (to no less than 1.5 s) so the second gets its own. Applying a pack is one undo step; it keeps an imported LUT and never replaces your own music file.

## Edit mine like this

1. **Match → Choose a reference video.** ChhobiCut decodes it at 4 frames per second (first 90 s) at 96 px wide, on your device.
2. It measures **cuts per minute** (colour-histogram + luma jumps against the local motion level), **average shot length**, **text on screen** (dense high-contrast edges in a horizontal band, a proxy for burned-in captions), **brightness, contrast, saturation and warmth**. It also samples your own footage so the grade moves *your* colour towards the reference instead of stacking on top.
3. **Apply to my edit** picks the closest style pack, then sets the transition length, silence-cut tightness (re-runs the auto cut), auto-zoom punch-in intensity (adds pace to a single-shot talking head) and the grade.

## Colour

* **Log**: S-Log3, Canon Log 3, V-Log, LogC3 (EI 800), F-Log, D-Log and a generic flat log are converted to Rec.709 with the published transfer curves and a soft highlight shoulder (transfer only; gamut stays as recorded). **Auto-detect** samples frames and looks for lifted blacks, rolled-off whites, a ~40 % mid grey and low saturation; a camera tag in the file name (`SLOG3`, `VLOG`…) picks the exact curve.
* **LUTs**: `.cube` 1D and 3D (up to 65³, `DOMAIN_MIN/MAX` and `LUT_*_INPUT_RANGE` supported, max 16 MB). Stored in the project resampled to 33³ as 16-bit data, with a strength slider.
* **Controls**: exposure, contrast, saturation, temperature, tint, lift/gamma/gain wheels with level sliders (keyboard: arrows nudge, Shift for bigger steps, Home resets), and master/R/G/B monotone curves.
* **One LUT per frame**: all controls are baked into a single 33³ LUT (cached by value) and applied per pixel with a WebGL2 3D texture; without WebGL2 the same LUT is applied on the CPU.
* **Scopes**: waveform, vectorscope (75 % targets, skin-tone line) and RGB histogram of the graded preview before captions, drawn as additive WebGL2 point clouds (2D fallback), updated about 8 times a second only while visible.

## Low-end devices

Nothing loads until used: no models, the grade is skipped entirely when neutral, scopes only sample while open, and reference analysis works on 96-pixel frames. The CPU grade fallback costs about one pass over the frame's pixels.

## Files

| File | Role |
|---|---|
| `src/motion/types.ts` | Data model (`Project.motion`) |
| `src/motion/templates.ts` | Template renderers |
| `src/motion/render.ts` | `MotionPlan` and the two draw passes used by preview and export |
| `src/motion/lut.ts` · `grade.ts` · `apply-grade.ts` | `.cube` parser, grade bake, log curves and detection, WebGL/CPU apply |
| `src/motion/look.ts` | Cut transitions and finishing looks |
| `src/motion/packs.ts` | Style packs, schema and placement |
| `src/motion/reference.ts` | Reference analysis and matching |
| `src/motion/scopes.ts` | Scope maths and WebGL renderer |
| `src/motion/ui/*` | The Motion panel |
