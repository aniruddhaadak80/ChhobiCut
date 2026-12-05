# Security Policy

ChhobiCut runs entirely in the browser and never uploads user media. Security reports help keep that promise true.

## Supported versions

| Version | Supported |
|---|:-:|
| Latest release and `main` | ✅ |
| Older releases | ❌ (please update) |

The hosted instance at https://aniruddhaadak80.github.io/ChhobiCut/ always runs the latest `main`.

## Reporting a vulnerability

**Please do not open a public issue.** Report privately through GitHub:

1. Go to [Security → Report a vulnerability](https://github.com/aniruddhaadak80/ChhobiCut/security/advisories/new).
2. Describe the issue, steps to reproduce, affected browser(s), and impact.

You can expect an acknowledgement within **72 hours** and a status update within **7 days**. Once fixed, the advisory is published with credit to you unless you prefer to stay anonymous.

## What we especially want to hear about

- Any path where user media, transcripts, or derived data leave the device.
- Script injection through crafted media metadata, subtitle files (SRT/VTT/ASS), or caption text.
- Service worker or cache poisoning that could serve tampered app code or model weights.
- Supply-chain issues in dependencies that affect the shipped bundle.

## Threat model

ChhobiCut is a static web app (GitHub Pages / Vercel) plus a local CLI and MCP server. There is no ChhobiCut backend, account or database, so the assets worth protecting all live on the user's device.

```mermaid
flowchart LR
  subgraph Device["User's device (trusted)"]
    UI["App UI (React)"] --> W["Web Workers: decode, Whisper, export"]
    UI --> IDB[("IndexedDB / OPFS: projects, media")]
    SW["Service worker cache"] --> UI
  end
  Files["Untrusted input: video, audio, images, fonts, SRT / VTT / ASS / JSON / FCPXML / EDL"] -->|"parse + validate"| UI
  Host["Static host: GitHub Pages / Vercel"] -->|"same-origin app code + CSP"| SW
  HF["Hugging Face hub"] -->|"model weights as data, never script"| W
  Agent["AI agent over MCP (stdio)"] -->|"tool calls"| CLI["chhobicut CLI / MCP"]
  CLI --> FS[("Local files the user names")]
```

### Assets

| Asset | Where it lives | Promise |
|---|---|---|
| Source media, transcripts, projects | Browser memory, IndexedDB / OPFS | Never leaves the device |
| Exported files | Downloads folder | Only written when the user clicks Export |
| Optional BYOK cloud keys (where a feature offers one) | `localStorage` on this device | Sent only to the provider the user chose |
| App and model integrity | Static host, Hugging Face hub, service worker cache | No third-party script, no script from model hosts |

### Trust boundaries and threats

| # | Boundary | Threat (STRIDE) | Mitigation | Verified by |
|---|---|---|---|---|
| T1 | Imported text (captions, titles, subtitle and project files) → DOM | DOM XSS (Tampering, Elevation) | Rendered only as React text; **Trusted Types** default policy refuses every HTML string and script text; strict CSP without `'unsafe-inline'` scripts or `'unsafe-eval'` | `src/security/trusted-types.test.ts`, `e2e/csp.spec.ts` |
| T2 | Any URL that could become script (workers, loaders, service worker) | Script injection from another origin (Elevation) | Default policy allows script URLs only from the app's own origin or its own `blob:` URLs; CSP `script-src 'self'`, `worker-src 'self' blob:`, `object-src 'none'`, `frame-src 'none'`, `base-uri 'self'` | same |
| T3 | Network | Data exfiltration (Information disclosure) | CSP `connect-src` limited to the app origin, the Hugging Face hub, local LLM servers on `localhost` / `127.0.0.1`, and the three BYOK providers (OpenRouter, OpenAI, Gemini) that the edit agent calls only after the user adds a key, plus the live-collaboration signaling WebSocket (T10); no analytics or third-party scripts; media is read from local files, never uploaded | `e2e/csp.spec.ts` |
| T4 | Crafted media and subtitle files → decoders and parsers | Crashes, hangs, memory blow-up (DoS) | Decoding in workers; every imported file is size-limited and schema-validated (zod) and parsers strip markup in one pass; worker messages from other origins are ignored and every request's shape is validated | fast-check fuzz tests (`src/security/__tests__/fuzz.test.ts`), `src/lib/worker-message.ts` |
| T5 | Model weights from the hub | Malicious "model" executing code | Weights are fetched with `fetch` as bytes and run by ONNX Runtime / WebAssembly; the hub is not an allowed script source | CSP + Trusted Types |
| T6 | Service worker cache | Cache poisoning serving stale or tampered code | Same-origin precache with hashed file names, `sw.js` served `no-cache`, auto-update | `vite.config.ts` (PWA) |
| T7 | Framing by another site | Clickjacking (Tampering) | `X-Frame-Options: DENY` on Vercel; GitHub Pages cannot send it, the app has no one-click destructive actions | `vercel.json` |
| T8 | Dependencies and CI | Supply-chain compromise (Tampering) | `npm ci` from a lockfile, `npm audit` at **0** known vulnerabilities, Dependabot for npm and Actions, every action pinned to a full commit SHA, read-only top-level `GITHUB_TOKEN` with write scopes only on the job that needs them, `persist-credentials: false`, no `pull_request_target`, CodeQL and OpenSSF Scorecard | `src/security/workflows.test.ts`, CI |
| T9 | AI agent → CLI / MCP | Prompt-injected agent misusing the tools (Elevation) | MCP runs over stdio only (no network listener); each tool acts on the file paths it is given, under the user's own permissions | `packages/cli` tests |
| T10 | Live collaboration peers and the signaling server (`src/collab`) | A malicious collaborator sending huge, malformed or schema-breaking edits (DoS, Tampering); the signaling server reading or redirecting a session (Information disclosure, Spoofing); presence data turned into markup (XSS) | Room id and 256-bit key live only in the URL **fragment** (never sent to a server); the signaling server sees a SHA-256 topic and AES-256-GCM-encrypted offers (y-webrtc `password`, PBKDF2), so it cannot read edits or swap DTLS fingerprints; peer data uses DTLS data channels. Every raw peer message is capped (4 MB, 300/s) before parsing; every Yjs update is capped (4 MB, document 48 MB), staged on a throwaway copy, materialised and validated with the project zod schema before it touches the trusted document; one bad update closes the session. Presence names/colours are sanitised and rendered as React text. Joining a link asks first (it reveals your IP to peers). CSP `connect-src` gains exactly one origin, the signaling WebSocket (`wss://y-webrtc-eu.fly.dev`, or the self-hosted list from `VITE_COLLAB_SIGNALING`), no wildcards | `src/collab/__tests__/*.test.ts`, `e2e/csp.spec.ts` |

### Residual risks we accept

- Browsers without Trusted Types (older Firefox and Safari) fall back to the CSP alone; the app's own code never writes HTML strings, so behaviour is identical there.
- A `<meta>` CSP cannot set `frame-ancestors` or `report-to`; GitHub Pages cannot send headers. Self-hosters should send the policy as a header (see [docs/SELF_HOSTING.md](docs/SELF_HOSTING.md)).
- `style-src 'unsafe-inline'` stays because React sets inline `style` attributes for caption layout; styles cannot run script.
- Live collaboration: WebRTC data channels and STUN (the browser's default ICE servers via simple-peer: Google and Twilio STUN) are not governed by CSP `connect-src`; peers learn each other's IP addresses, which the join prompt states. Anyone holding the link (room + key) is a full editor of that session: share it like a password, and leave the session to stop syncing. The public signaling server can see that two IPs met on a hashed topic; self-host it to avoid that.
- Processing a huge or hostile file can still exhaust the tab's memory on your own device (see Out of scope).

## Hardening in place

- **Content-Security-Policy** in the built `index.html` (set by `vite.config.ts`): scripts only from the app's origin plus hashed inline scripts, `'wasm-unsafe-eval'` for WebAssembly (never `'unsafe-eval'`), network access only to the app, the Hugging Face hub (`huggingface.co`, `*.hf.co`), local LLM servers and the opt-in BYOK providers, media and fonts from the app or local `blob:` URLs, `object-src 'none'`, `frame-src 'none'`. `e2e/csp.spec.ts` fails on any violation.
- **Trusted Types** (`require-trusted-types-for 'script'`): the default policy in `src/security/trusted-types.ts` is installed before any other module runs. It refuses all HTML strings and script text and lets through only same-origin and same-origin `blob:` script URLs, so workers, WebGPU / WebAssembly runtimes and the service worker keep working while `innerHTML`-style injection is impossible. MediaPipe's own `goog#html` policy is the only other name allowed.
- No `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `dangerouslySetInnerHTML`, `document.write`, `eval` or `new Function` anywhere in `src/` or `packages/`.
- Media elements only load object URLs minted from a `Blob`/`File` (`src/lib/object-url.ts`).
- Workers ignore messages from other origins and validate every request's shape (`src/lib/worker-message.ts`).
- Subtitle import strips markup and decodes entities in a single pass (`src/captions/parse.ts`).
- Every untrusted input is size-limited and schema-validated before it reaches app state: SRT/VTT, transcript JSON (zod), project files (zod, versioned), brand kits, `.cube` LUTs, settings read back from `localStorage`, and CLI/MCP tool arguments. Remote imports must be same-origin or an allowlisted HTTPS host, with no credentials, and downloads are capped. Limits and rules: [docs/INPUT_VALIDATION.md](docs/INPUT_VALIDATION.md).
- Live collaboration never trusts the network: a two-document firewall (`src/collab/firewall.ts`) keeps peer updates out of the editor until they pass size caps and the project schema; see [docs/COLLAB.md](docs/COLLAB.md).
- Every parser is fuzzed with [fast-check](https://fast-check.dev) property tests (`src/security/__tests__/fuzz.test.ts`): on each pull request and nightly with 20,000 runs per property (`.github/workflows/fuzz.yml`).
- CI: CodeQL (`security-and-quality`), OpenSSF Scorecard, `npm audit --audit-level=low` (zero known vulnerabilities, including moderate and low), Dependabot, every workflow action pinned to a full commit SHA, read-only top-level token and least-privilege job `permissions:`, enforced by `src/security/workflows.test.ts`.

## Out of scope

- Vulnerabilities in third-party browsers or in the Hugging Face hub itself (please report those upstream).
- Denial of service from processing very large files on your own device.
- Missing security headers on forks or self-hosted copies you do not control.
