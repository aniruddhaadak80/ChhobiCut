import { startStdioServer } from './mcp'

startStdioServer().catch((e: unknown) => {
  process.stderr.write(`chhobicut-mcp: ${e instanceof Error ? e.stack : String(e)}\n`)
  process.exit(1)
})
