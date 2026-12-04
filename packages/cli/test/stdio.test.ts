import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { describe, expect, it } from 'vitest'
import { FIXTURE_TRANSCRIPT } from './helpers'

// Smoke tests of the bundled binaries (run `npm run build:cli` first; skipped otherwise).
const cli = fileURLToPath(new URL('../dist/cli.mjs', import.meta.url))
const mcp = fileURLToPath(new URL('../dist/mcp.mjs', import.meta.url))
const built = existsSync(cli) && existsSync(mcp)

describe.skipIf(!built)('bundled binaries', () => {
  it('chhobicut styles --json', () => {
    const out = JSON.parse(execFileSync(process.execPath, [cli, 'styles', '--json']).toString())
    expect(out.count).toBeGreaterThan(10)
  })

  it('chhobicut-mcp speaks MCP over stdio', async () => {
    const client = new Client({ name: 'smoke', version: '1.0.0' })
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [mcp], stderr: 'ignore' }))
    try {
      const { tools } = await client.listTools()
      expect(tools.map((t) => t.name)).toContain('caption_video')
      const r = (await client.callTool({ name: 'export_subtitles', arguments: { transcript: FIXTURE_TRANSCRIPT, format: 'srt' } })) as { content: { text: string }[] }
      expect(JSON.parse(r.content[0].text).content).toContain('-->')
    } finally {
      await client.close()
    }
  })
})
