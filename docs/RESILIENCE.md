# Resilience: autosave, crash restore and error boundaries

ChhobiCut runs heavy work (video decode, Whisper, WebGL, encoders) in a browser tab, often on
budget phones. Tabs get killed. This page explains how your work survives that.

| Layer | What it does | Where |
|---|---|---|
| Autosave | Every change to the open project is written to IndexedDB after 0.7 s of quiet, and **immediately** when the tab is hidden, closed or frozen (`pagehide` / `visibilitychange`). | `src/state/persist.ts` |
| Crash restore | While a project is open a tiny, validated session marker sits in `localStorage`. A clean exit (closing the project, leaving the page) removes it. If it is still there at the next start, the tab crashed or was killed, and the home page offers **Restore**. | `src/resilience/session.ts`, `src/components/RestoreBanner.tsx` |
| Error boundaries | The side panels, preview, timeline, transcript, transcribe and export dialogs each sit in their own boundary. A bug in one shows a translated card (*Try again* / *Reload and restore*); the rest of the editor keeps working. The Agent dock and its button have their own boundary too. A last boundary wraps the whole app. | `src/components/ErrorBoundary.tsx` |
| Storage-full warning | A quota error from IndexedDB (project, video, music or B-roll) flips the top bar to **Not saved: storage full** and shows a toast with what to do; above 90 % of the quota it shows **Storage almost full**. The next successful save clears it. | `src/state/storage-health.ts`, `src/components/StorageWarning.tsx` |

```mermaid
flowchart LR
  E[Edit] --> D{0.7 s quiet<br/>or tab hidden?}
  D -- yes --> I[(IndexedDB)]
  O[Open project] --> M[session marker]
  C[Close project / leave page] --> X[clear marker]
  K[Crash / OOM kill] --> N[Next start]
  M --> N
  N -- marker + project in IndexedDB --> R[Restore banner]
  R --> I
```

## Notes

- Nothing leaves the device. The marker holds only the project id, name and a timestamp, and
  is schema-checked before use (a malformed value is ignored).
- Very large videos may not fit in browser storage; the project still saves and the restore
  card says when the video must be dropped in again.
- Developers can test the boundaries on the dev server:
  `window.dispatchEvent(new CustomEvent('chhobicut:crash-test', { detail: 'timeline' }))`
  (`panel`, `preview`, `timeline`, `agent`). This hook is compiled out of production builds.

## Tests

- `src/resilience/session.test.ts`, `src/components/ErrorBoundary.test.tsx` (Vitest)
- `e2e/journey.spec.ts`: full journey on desktop + phone, dark + light, every export format, and
  crash restore after `Page.crash`
- `e2e/resilience.export-api.spec.ts`: error boundaries (timeline, panels, preview, Agent dock) via fault injection on the dev server
- `e2e/storage.spec.ts`: a simulated `QuotaExceededError` shows the storage-full badge and toast, and the badge clears once saving works again
- `src/state/__tests__/storage-health.test.ts` (Vitest): quota-error detection across engines, the 90 % threshold, warn-once

All of `e2e/` runs in CI on every pull request (job **E2E**, three Chromium shards); failed runs keep the Playwright report and traces as artifacts.
