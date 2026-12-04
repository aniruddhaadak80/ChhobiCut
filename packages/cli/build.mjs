// Bundle the CLI + MCP server (and the shared src/ modules they reuse) into dist/.
// Third-party packages stay external and are installed as dependencies.
import { build } from 'rolldown'
import { chmodSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
await build({
  input: { cli: resolve(here, 'src/bin.ts'), mcp: resolve(here, 'src/bin-mcp.ts'), index: resolve(here, 'src/index.ts') },
  platform: 'node',
  external: (id) => !id.startsWith('.') && !id.startsWith('/') && !id.startsWith('\0'),
  output: {
    dir: resolve(here, 'dist'),
    format: 'esm',
    entryFileNames: '[name].mjs',
    chunkFileNames: 'chunks/[name]-[hash].mjs',
    banner: (chunk) => (chunk.isEntry && chunk.name !== 'index' ? '#!/usr/bin/env node' : ''),
  },
})
for (const f of ['cli.mjs', 'mcp.mjs']) chmodSync(resolve(here, 'dist', f), 0o755)
console.log('built packages/cli/dist')
