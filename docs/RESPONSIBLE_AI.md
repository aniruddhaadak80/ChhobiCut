# Responsible AI: Content Credentials and the consent gate

ChhobiCut uses AI on your device to caption, cut, translate, denoise and reframe video. This page
sets out what we disclose about that, what we refuse to do, and how the code enforces it.

## 1. Content Credentials on every export

Every MP4, GIF and overlay export (web app and CLI) carries a **provenance manifest**: which software
made it, what the source was, which AI tools and models touched the edit, and a SHA-256 hash of the
output. It is modelled on the [C2PA](https://c2pa.org) manifest definition (`claim_generator`,
`c2pa.actions.v2`, [IPTC digital source types](https://cv.iptc.org/newscodes/digitalsourcetype/)).

| Where | How |
|---|---|
| MP4 / MOV | Embedded as a top-level ISO-BMFF `uuid` box appended to the file (players ignore it) |
| Every format | Sidecar `video.mp4.c2pa.json` (web: **Credentials (.json)** button after export; CLI: always written next to the output) |
| OTIO timelines | `metadata.chhobicut.provenance` |
| Visible | Optional **“AI-edited”** badge burned into the frame corner (Export → *Visible “AI-edited” badge*, CLI `--ai-badge`) |

Schema: [`docs/schemas/provenance-v1.schema.json`](schemas/provenance-v1.schema.json)
(`schema: "chhobicut.provenance/1"`). Example (trimmed):

```json
{
  "schema": "chhobicut.provenance/1",
  "claim_generator": "ChhobiCut/0.1.0",
  "title": "talk.mp4",
  "format": "video/mp4",
  "ingredients": [{ "title": "raw.mov", "relationship": "parentOf" }],
  "digital_source_type": "http://cv.iptc.org/newscodes/digitalsourcetype/algorithmicallyEnhanced",
  "ai": {
    "used": true,
    "generative": false,
    "tools": [
      { "tool": "whisper", "task": "transcription", "model": "onnx-community/whisper-base_timestamped", "kind": "ai-model", "runtime": "local-webgpu" },
      { "tool": "silence-detector", "task": "silence & filler cutting", "kind": "algorithmic", "runtime": "local" }
    ]
  },
  "hash": { "alg": "sha256", "value": "…", "scope": "file-before-provenance-box" },
  "signature": { "status": "unsigned", "note": "…" }
}
```

**What goes in the tool list.** The app keeps a ledger (`project.aiLog`) written when a model runs:
Whisper (model id + WebGPU / WASM), translation (Opus-MT / NLLB id), MediaPipe face tracking. It also
adds what the project state proves: a bilingual line → translation, a face track → face detector,
noise removal → RNNoise, plus rule-based tools (silence / filler cutting, auto-zoom, auto SFX,
ducking, censor) marked `kind: "algorithmic"`. A trained model makes the source type
`algorithmicallyEnhanced`; any generative tool (synthetic voice, face, image) makes it
`compositeWithTrainedAlgorithmicMedia`.

**Honest limits.** The manifest is **not cryptographically signed**: a local-first app has no
certificate, and a self-signed claim would only look authoritative. The hash proves the file has not
changed since export; it does not prove who exported it. To publish a verifiable C2PA claim, sign
the sidecar with [`c2patool`](https://github.com/contentauth/c2patool) and your own certificate.

**Verify:** `chhobicut provenance video.mp4` (exit 0 = intact, 1 = missing / modified), or the MCP
tool `read_provenance`.

## 2. Consent gate for synthetic likeness

Voice cloning, face swap, avatars and lip-sync can put words in a real person's mouth. ChhobiCut
does not ship any of these today. **Any such feature added in future must go through the consent
gate**, and the gate refuses by default.

```mermaid
flowchart TD
  F[voice-clone / face-swap / avatar / lip-sync] --> G{guardSynthetic}
  G -->|fingerprint of the reference face/voice| R[(Consent registry<br/>on this device)]
  R -->|valid, covers this use| RUN[Run the feature]
  R -->|none / revoked / expired / other use| D[Consent dialog]
  D -->|declaration valid| REC[Record consent] --> RUN
  D -->|cancel| X[Refused: ConsentRequiredError]
  G -->|no dialog: CLI, MCP, tests| X
```

* **Bound to the exact media.** Consent is stored against the SHA-256 fingerprint of the reference
  file (photo, clip or voice sample), not a name, so it cannot be reused for someone else.
* **Declaration.** Who declares, whose likeness it is, whether it is their own or a third party's
  (third parties need a description of the written permission), which uses are allowed, and four
  attestations: rights, adult or guardian, no impersonation / deception / fraud / harassment /
  sexual content, and disclosure as synthetic. The signature must match the declarer's name.
  Consents can expire (30 days, 1 year) and can be revoked or deleted at any time
  (command palette → **Consent registry**).
* **Refusals.** No record, a revoked or expired record, or a record that does not cover the use →
  `ConsentRequiredError`. Headless surfaces (CLI, MCP, scripts) can never answer the dialog, so they
  are always refused for un-consented media.
* **Disclosure.** A feature that passes the gate must record itself with `generative: true`, which
  marks the export as synthetic in its Content Credentials.
* **Privacy.** The registry lives in `localStorage` on the device and is never uploaded.

For developers:

```ts
import { guardSynthetic } from './trust/consent'

await guardSynthetic('voice-clone', { blob: referenceAudio, name: file.name }, async (consent) => {
  recordAiUse({ tool: 'my-tts', task: 'voice clone', model: 'org/model', kind: 'ai-model', runtime: 'local', generative: true })
  return synthesise(/* … */)
})
```

## 3. What we will not build

* Tools whose main purpose is to impersonate a real person without consent, to make non-consensual
  intimate imagery, or to deceive viewers about who said what.
* Hidden watermark removal for other people's Content Credentials.
* Uploading your media for “AI” without asking: every model runs on your device unless you add your
  own cloud key, and then the manifest says `runtime: "cloud"`.

## 4. Reporting

Found a way around the gate, or a feature that should be behind it? Open a private security
advisory (see [SECURITY.md](../SECURITY.md)).
