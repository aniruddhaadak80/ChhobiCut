# Input validation and fuzzing

ChhobiCut opens files from anywhere: subtitles from the web, projects shared by a collaborator, brand kits from a template site, LUTs from a forum. Every one of them is treated as hostile until it has passed a size limit and a schema.

```mermaid
flowchart LR
  F[File / URL / localStorage / MCP argument] --> S{Size limit}
  S -- too large --> R[Friendly error]
  S --> P[Parser]
  P --> Z{zod schema}
  Z -- invalid --> R
  Z --> A[App state]
  U[Remote URL] --> L{Allowlist: same-origin or HTTPS host, no credentials}
  L -- refused --> R
  L --> C[Capped download] --> S
```

## Limits

All limits live in [`src/security/limits.ts`](../src/security/limits.ts).

| Input | Where | Limit |
|---|---|---|
| `.srt` / `.vtt` captions | `src/captions/parse.ts` | 8 MB, 50,000 cues, 2,000 characters per cue, timestamps up to one week |
| Transcript JSON (`toJSON` export, CLI `--transcript`) | `src/engine/exporters.ts` + `src/security/schemas.ts` | 32 MB, 500,000 words, 1,000 characters per word, finite non-negative times with `end >= start`, unknown keys dropped |
| Project file (`*.chhobicut.json`) | `src/nle/serialize.ts` + `src/nle/schema.ts` | 64 MB, 500,000 words and auto-cuts, strict timeline schema, version never coerced |
| Brand kit (`*.ockit.json`) | `src/captions/brand-kits.ts` | 24 MB, 50 kits, every field sanitised |
| `.cube` LUT | `src/motion/lut.ts` | existing limits (`MAX_LUT_BYTES`, `MAX_LUT_SIZE`) |
| Saved brand kit (`localStorage`) | `src/state/brand.ts` | 1 MB, sanitised like an imported kit |
| MCP tool arguments | `packages/cli/src/mcp.ts` | paths and strings capped at 4,096 characters, language codes at 16 |
| NLE timelines (`.otio`, `.edl`, `.fcpxml`, Premiere `.xml`) | `src/interop/index.ts` + `src/interop/schema.ts` | 8 MB, 20,000 clips, 10,000 markers, names 1,024 / paths 4,096 characters, finite times up to one week, clips with positive length |
| FCPXML / Premiere XML | `src/interop/xml.ts` | no DTD subset, external ids or entities (XXE / billion laughs refused), 400,000 elements, depth 64, 64 attributes per element, 64 KB per text node |
| Content Credentials manifest | `src/trust/provenance.ts` | 1 MB of JSON, oversized MP4 boxes never decoded |
| Remote downloads | `src/security/url.ts` | 64 MB, streamed and cut off at the cap |

Files picked in the browser are checked by `File.size` **before** they are read, so a 2 GB "subtitle" never reaches memory.

## Remote imports

`checkImportUrl()` / `fetchImport()` in [`src/security/url.ts`](../src/security/url.ts) accept a URL only when it is:

- same-origin with the app (the bundled sample), or
- `https:` on an allowlisted host (`huggingface.co` and its LFS CDN, matching the Content-Security-Policy), with no custom port,
- free of credentials (`user:pass@`), control characters and backslashes.

Redirects are re-checked against the same rules and downloads stop at the size cap.

## Fuzzing

[`src/security/__tests__/fuzz.test.ts`](../src/security/__tests__/fuzz.test.ts) uses [fast-check](https://fast-check.dev) (MIT) to throw random and structured garbage at every parser; [`interop-fuzz.test.ts`](../src/security/__tests__/interop-fuzz.test.ts) does the same for the OTIO, EDL, FCPXML and Premiere XML importers, the XML reader (entity bombs, deep nesting) and the Content Credentials reader, and checks that every export format round-trips through its importer. Each one must either return well-formed data (finite, bounded times; capped text) or throw its own error type: never a `TypeError`, `RangeError`, hang or stack overflow. Round-trip properties check that valid SRT, transcript JSON and project files survive a save and load unchanged, and a mutation fuzzer corrupts one random field of a valid project at a time.

| Run | Runs per property |
|---|---|
| `npm test` (every unit test run) | 150 |
| Pull requests (`.github/workflows/fuzz.yml`) | 2,000 |
| Nightly schedule | 20,000 |

Reproduce a failure with the seed fast-check prints:

```bash
FC_SEED=66515920 FC_NUM_RUNS=5000 npm run test:fuzz
```
