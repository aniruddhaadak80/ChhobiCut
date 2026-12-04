# chhobicut (CLI + MCP server)

Local animated captions for video from the terminal and AI agents: Whisper transcription, styled
caption burn-in (the same renderer as the [ChhobiCut](https://github.com/aniruddhaadak80/ChhobiCut)
web app), silence / filler / bad-take cutting, SRT / VTT / ASS / JSON export, and an MCP server.
No upload, no account.

- CLI guide: [docs/CLI.md](../../docs/CLI.md)
- MCP guide (Claude Desktop, Cursor, Claude Code): [docs/MCP.md](../../docs/MCP.md)

```bash
npm run build:cli                         # from the repo root
node packages/cli/dist/cli.mjs --help
node packages/cli/dist/mcp.mjs            # MCP server on stdio
```

Source in `src/` imports the web app's modules from `../../src` (engine, captions, render, textedit);
`build.mjs` bundles them with rolldown so the browser bundle is untouched.
