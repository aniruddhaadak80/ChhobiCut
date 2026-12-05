// @vitest-environment node
/**
 * Supply-chain guard for .github/workflows: every third-party action is pinned to a full commit
 * SHA (with the human version in a trailing comment), every workflow declares a read-only
 * top-level token, and checkouts never leave the token in .git/config.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const dir = join(process.cwd(), '.github', 'workflows')
const files = readdirSync(dir).filter((f) => /\.ya?ml$/.test(f))

describe.each(files)('.github/workflows/%s', (file) => {
  const text = readFileSync(join(dir, file), 'utf8')
  const lines = text.split('\n')

  it('pins every action to a 40-character commit SHA with a version comment', () => {
    const uses = lines.filter((l) => /^\s*(-\s+)?uses:\s/.test(l))
    expect(uses.length).toBeGreaterThan(0)
    for (const line of uses) {
      const ref = line.replace(/^\s*(-\s+)?uses:\s*/, '')
      if (ref.startsWith('./')) continue // local composite action, versioned with the repo
      expect(ref, line).toMatch(/^[\w.-]+\/[\w./-]+@[0-9a-f]{40}\s+#\s*v?\d/)
    }
  })

  it('declares a read-only top-level token', () => {
    const top = text.match(/^permissions:(.*)\n((?:[ \t]+.*\n)*)/m)
    expect(top, 'top-level permissions block').not.toBeNull()
    const body = `${top![1]}\n${top![2]}`
    expect(body).not.toMatch(/write-all|:\s*write/)
  })

  it('gives write scopes only at job level', () => {
    const writes = lines.filter((l) => /^\s+[\w-]+:\s*write\s*$/.test(l))
    for (const w of writes) expect(w.match(/^\s*/)![0].length, w).toBeGreaterThanOrEqual(4)
  })

  it('never persists the checkout token', () => {
    const checkouts = lines.flatMap((l, i) => (/uses:\s*actions\/checkout@/.test(l) ? [i] : []))
    for (const i of checkouts) {
      expect(lines.slice(i + 1, i + 4).join('\n'), `${file}:${i + 1}`).toMatch(/persist-credentials:\s*false/)
    }
  })

  it('does not interpolate untrusted event fields into run scripts', () => {
    expect(text).not.toMatch(/run:.*\$\{\{\s*github\.event\.(issue|pull_request|comment|review|head_commit)\./)
    expect(text).not.toMatch(/pull_request_target/)
  })
})
