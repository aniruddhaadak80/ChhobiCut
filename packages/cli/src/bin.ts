import { runCli } from './cli'

runCli(process.argv.slice(2)).then(
  (code) => {
    if (code >= 0) process.exitCode = code
  },
  (e: unknown) => {
    process.stderr.write(`chhobicut: ${e instanceof Error ? e.stack : String(e)}\n`)
    process.exitCode = 1
  },
)
