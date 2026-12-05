# Voice control (offline, English · বাংলা · हिन्दी)

Hold **V** anywhere in the editor (or press and hold the **mic** button in the top bar), say a
command, let go. A quick tap on the mic starts listening until you tap again; keyboard and screen
reader users press it once to start and once to stop.

Speech is recognised **on your device** by the same Whisper engine that makes captions. If no model
is loaded yet, the small `tiny` model (~41 MB, cached) is downloaded the first time. The recording is
discarded right after recognition and never leaves the browser. Whisper is told to expect the
interface language, so switch the UI to বাংলা or हिन्दी to speak in those languages.

| Say (English) | বাংলা | हिन्दी | Does |
|---|---|---|---|
| “cut the silence” | “নীরবতা কেটে দাও”, “সাইলেন্স কাটো” | “खामोशी हटाओ”, “साइलेंस काट दो” | Turns on silence cutting and re-cuts |
| “remove the ums” | “ফিলার বাদ দাও” | “फिलर हटाओ” | Turns on filler-word cutting |
| “make it vertical” / “landscape” / “square” | “ভার্টিকাল করো”, “ল্যান্ডস্কেপ করো” | “वर्टिकल बनाओ”, “स्क्वायर कर दो” | Reframes to 9:16 / 16:9 / 1:1 |
| “add captions in Bengali” | “বাংলায় ক্যাপশন যোগ করো” | “बंगाली में कैप्शन जोड़ो” | No captions yet: opens Transcribe with that language. Captions in another language: opens AI → Translate |
| “remove background noise” | “নয়েজ কমাও” | “शोर कम करो” | One-click voice enhance (denoise + −14 LUFS) |
| “undo” / “redo” | “আনডু”, “আগের মতো করো” / “রিডু” | “अनडू”, “वापस करो” / “रीडू” | Undo / redo |
| “undo all the cuts” | “সব কাট মুছে দাও” | “सारे कट हटाओ” | Clears every cut |
| “play” / “pause” | “চালাও” / “থামাও” | “चलाओ” / “रोको” | Playback |
| “export” | “এক্সপোর্ট করো” | “एक्सपोर्ट करो” | Opens Export |

Whisper often writes English words in the spoken script (“আনডু”, “साइलेंस”), so both are understood.
Nukta spellings (ड़ / ड़, য় / য়) are normalised. Politeness (“please”, “প্লিজ”, “कृपया”) is ignored.

```mermaid
sequenceDiagram
  participant U as You (hold V)
  participant M as Mic (MediaRecorder)
  participant W as Whisper (on-device worker)
  participant P as Command parser
  participant E as Editor
  U->>M: speak (≤ 8 s)
  M->>W: 16 kHz mono samples
  W->>P: "make it vertical"
  P->>E: { type: 'aspect', aspect: '9:16' }
  E-->>U: toast “Reframed to 9:16” (undo with “undo”)
```

The grammar is a pure function (`src/voice/commands.ts`, `parseVoiceCommand`) with tests for all three
languages in `src/voice/__tests__/commands.test.ts`. Add a phrase there and a test next to it.

**Low-end devices:** only the `tiny` model is loaded for commands, recording stops after 8 seconds,
and the feature turns itself off (mic button disabled) where `MediaRecorder` or the microphone is
unavailable. Microphone access is allowed only for this origin (`Permissions-Policy: microphone=(self)`).
