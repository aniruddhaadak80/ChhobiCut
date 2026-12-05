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

## Hardening in place

- **Content-Security-Policy** in the built `index.html` (set by `vite.config.ts`): scripts only from the app's origin plus the hashed inline theme script, `'wasm-unsafe-eval'` for WebAssembly (never `'unsafe-eval'`), network access only to the app and the Hugging Face hub (`huggingface.co`, `*.hf.co`), media and fonts from the app or local `blob:` URLs, `object-src 'none'`. `e2e/csp.spec.ts` fails on any violation.
- Media elements only load object URLs minted from a `Blob`/`File` (`src/lib/object-url.ts`).
- Workers ignore messages from other origins and validate every request's shape (`src/lib/worker-message.ts`).
- Subtitle import strips markup and decodes entities in a single pass (`src/captions/parse.ts`).
- Every untrusted input is size-limited and schema-validated before it reaches app state: SRT/VTT, transcript JSON (zod), project files (zod, versioned), brand kits, `.cube` LUTs, settings read back from `localStorage`, and CLI/MCP tool arguments. Remote imports must be same-origin or an allowlisted HTTPS host, with no credentials, and downloads are capped. Limits and rules: [docs/INPUT_VALIDATION.md](docs/INPUT_VALIDATION.md).
- Every parser is fuzzed with [fast-check](https://fast-check.dev) property tests (`src/security/__tests__/fuzz.test.ts`): on each pull request and nightly with 20,000 runs per property (`.github/workflows/fuzz.yml`).
- CI: CodeQL (`security-and-quality`), OpenSSF Scorecard, `npm audit --audit-level=high`, Dependabot, and every workflow action pinned to a full commit SHA with least-privilege `permissions:`.

## Out of scope

- Vulnerabilities in third-party browsers or in the Hugging Face hub itself (please report those upstream).
- Denial of service from processing very large files on your own device.
- Missing security headers on forks or self-hosted copies you do not control.
