# Smart cleanup, chapters and the YouTube kit

> **বাংলা:** স্মার্ট ক্লিনআপ ফিলার শব্দ (um, uh, মানে, আসলে, matlab…), লম্বা বিরতি, রিটেক আর তোতলামি খুঁজে দেয়। প্রতিটি কাট আলাদা করে চালু/বন্ধ করে দেখে নিন, তারপর এক ধাপে প্রয়োগ করুন (Ctrl+Z দিলেই সব ফেরত)। চ্যাপ্টার ও YouTube কিট এডিট করা ভিডিওর বিষয় ভাগ করে টাইমস্ট্যাম্পসহ বিবরণ, শিরোনাম আর ট্যাগ বানায়। সবকিছু এই ডিভাইসেই চলে।
>
> **हिन्दी:** स्मार्ट क्लीनअप फ़िलर शब्द (um, uh, मतलब, matlab, actually…), लंबे ठहराव, रीटेक और हकलाहट ढूँढता है। हर कट को अलग से चालू/बंद करके देखें, फिर एक ही स्टेप में लागू करें (Ctrl+Z से सब वापस)। चैप्टर और YouTube किट एडिट किए वीडियो को विषयों में बाँटकर टाइमस्टैम्प वाला विवरण, शीर्षक और टैग बनाता है। सब कुछ इसी डिवाइस पर चलता है।

Where: **Cuts panel → Smart cleanup** and **Cuts panel → Chapters & YouTube**. Also available to the
in-app agent (`smart_cleanup`, `auto_chapters`), over MCP (`clean_media`, `chapters`, plus
`edit_smart_cleanup` / `edit_auto_chapters` on project files) and on the command line
(`chhobicut clean`, `chhobicut chapters`).

Everything here is rule-based and offline by default: no model download, no upload, no API key.
Chapter and title naming can optionally use the agent's model (local Ollama / LM Studio first,
then the in-browser model, then a BYOK cloud only if you added a key). Model replies are
validated and ignored when they do not fit.

## How it works

```mermaid
flowchart LR
  T[Transcript words] --> R[Retakes<br/>findBadTakes]
  T --> F[Fillers<br/>markFillers en/bn/hi]
  T --> S[Stutters / repeats<br/>findRepeats]
  T --> P[Pauses<br/>threshold + padding]
  R & F & S & P --> PLAN[Cleanup plan<br/>one row per cut]
  PLAN -->|toggle rows, preview| UI[Cuts panel]
  UI -->|Apply = 1 undo step| PRJ[Project words.cut + autoCuts]
  PRJ --> CH[Chapters on the edited timeline]
  CH --> YT[YouTube kit<br/>titles · description · tags]
```

## Smart cleanup

| Kind | What is cut | Notes |
| --- | --- | --- |
| Fillers | Hesitations (um, uh, hmm, er, উম, अं…) always; discourse markers (like, actually, basically, you know, matlab, matlab ki, मतलब, yaani, mane, মানে, ashole, আসলে, kya bolte hain, কী বলে…) only when set off by punctuation, opening a sentence, or next to another filler | English fillers are always checked (code-mixing). Add your own words; "aggressive" (CLI `--aggressive`) marks every soft filler |
| Pauses | Gaps between the words still in the edit longer than the threshold (default 0.6 s, 0.15–5 s) | Padding (default 120 ms, 0–1 s) is kept on each side so speech never sounds clipped |
| Retakes | Abandoned attempts followed by a retake that repeats most of them ("So today I want to… So today I want to show you") | The **last** take is kept; chains collapse onto it |
| Repeats | Stutter fragments ("w- want"), doubled words ("the the") and repeated 2–3 word phrases | Grammatical doubles ("very very", "না না", "हाँ हाँ") are kept |

Every proposed cut is a row with its time, its text and a ▶ button that plays from 1.2 s before
it. Toggle single rows or a whole kind, then **Apply**. Apply is a single `updateProject` call, so
**one Ctrl+Z / ⌘Z undoes the whole cleanup**. A word is never in two cuts, and scanning again
after applying finds nothing new.

## Chapters

1. The live (not cut) words are split into sentences.
2. A TextTiling-style score compares the content words of the 3 sentences before and after each
   sentence boundary (English, Bengali and Hindi stop-words removed, Indic vowel signs kept).
3. Long pauses and spoken topic cues ("next", "now let's", "finally", "এবার", "अब", "chaliye") make
   a boundary stronger.
4. The strongest boundaries are chosen so that every chapter is at least the minimum length
   (default 30 s), about one chapter per 2 minutes, at most 12.
5. Titles are the chapter's top content words (or its first sentence). With **Name chapters with
   AI** on, the agent's model proposes titles as a JSON array; the reply must have exactly one
   non-empty string per chapter or it is ignored.
6. Times are mapped to the **edited** timeline, so the timestamps match the exported video.
   Run cleanup first, then chapters.

YouTube only shows chapters when there are at least 3, the first starts at `0:00` and each is at
least 10 s. The panel warns when a list breaks one of these rules.

## YouTube kit

| Field | Limit | Built from |
| --- | --- | --- |
| Title ideas | 100 chars | AI title (optional), strongest hook sentence, a question, a number sentence, chapter titles |
| Description | 5 000 chars | 3 hashtags, a summary from the first sentences, then `Chapters` with `0:00 Title` lines |
| Tags | 500 chars total (commas and quotes counted) | Your tags first, then top terms and two-word chapter keyword pairs |
| Hashtags | 3 (YouTube shows 3 above the title) | Topical terms |

Renaming a chapter in the panel updates the copied description.

## Command line

```bash
# Review the plan (ids per cut), then render while keeping two of them
chhobicut clean talk.mp4 -t talk.transcript.json --dry-run
chhobicut clean talk.mp4 -t talk.transcript.json --min-pause 0.8 --pad 0.15 \
  --extra-fillers yaar,basically --skip pause:12.48,filler:3.2
# Chapters + YouTube description of the cleaned edit
chhobicut chapters talk.clean.transcript.json -o description.txt
chhobicut chapters talk.clean.transcript.json --ollama-model qwen2.5:3b --json
```

| `clean` option | Default |
| --- | --- |
| `--no-fillers` `--no-pauses` `--no-retakes` `--no-repeats` | all on |
| `--min-pause <sec>` | 0.6 (0.15–5) |
| `--pad <sec>` | 0.12 (0–1) |
| `--extra-fillers a,b` · `--aggressive` | none · off |
| `--skip id,id` | none (ids from `--dry-run`) |

| `chapters` option | Default |
| --- | --- |
| `--min-chapter <sec>` | 30 (10–600) |
| `--max-chapters <n>` | 12 (1–50) |
| `--target-chapter <sec>` | 120 |
| `--tags a,b` | none |
| `--ollama-model <name>` · `--ollama-url <url>` | off · `http://localhost:11434` (loopback only) |

## MCP

| Tool | Arguments | Result |
| --- | --- | --- |
| `clean_media` | `input`, `transcript?`, `fillers?`, `pauses?`, `retakes?`, `repeats?`, `min_pause_sec?`, `pad_sec?`, `extra_fillers?`, `skip?`, `dry_run?`, `output?` | Stats, every cut (`id`, `kind`, `start`, `end`, `text`, `enabled`), kept ranges; unless `dry_run`, the trimmed media and a re-timed transcript |
| `chapters` | `transcript?` or `input?`, `min_chapter_sec?`, `max_chapters?`, `tags?`, `ollama_model?`, `ollama_url?` | Chapters, YouTube issues, the YouTube kit, and whether titles came from rules or Ollama |
| `edit_smart_cleanup` / `edit_auto_chapters` | as the agent tools below, on a project file | Before/after of the project |

## Agent tools

| Tool | Arguments |
| --- | --- |
| `smart_cleanup` | `fillers`, `pauses`, `retakes`, `repeats` (booleans, default true), `min_pause_sec` (0.15–5, 0.6), `pad_sec` (0–1, 0.12) |
| `auto_chapters` | `min_chapter_sec` (10–600, 30), `max_chapters` (1–50, 12) |

Like every agent tool, the result lands in the Needs-review queue first.

## Code map

| File | What |
| --- | --- |
| `src/cleanup/plan.ts` | `planCleanup`, `applyCleanup`, `summarizeCleanup`, toggles |
| `src/cleanup/chapters.ts` | `detectChapters`, `boundaryScores`, `toEditedChapters`, LLM prompt + validator |
| `src/cleanup/youtube.ts` | `youtubeKit`, `formatTimestamp`, `chaptersToText`, `fitTags` |
| `src/cleanup/llm.ts` | Picks the agent's model (local first) for optional titles |
| `src/cleanup/CleanupSection.tsx` | Cuts panel UI |
| `src/engine/fillers.ts` | Filler lists (en / hi / bn, romanised Hinglish and Banglish) |
| `packages/cli/src/publish.ts` | CLI / MCP glue (`planClean`, `chaptersFor`, loopback-only Ollama) |
