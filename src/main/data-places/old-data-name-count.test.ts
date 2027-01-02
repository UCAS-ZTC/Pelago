// How often the product still spells the old folder name `.orca` outside the central places.
// The number may only fall. Ask `pelagoHomeFolder()` or the names in `pelago-data-places.ts` instead.
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { expect, it } from 'vitest'

/** Lower it when the test says so; never raise it. */
const LINES_LEFT = 166

const SOURCE = join(process.cwd(), 'src')
const ALLOWED = [
  'shared/app-lifecycle/pelago-data-places.ts',
  'main/data-places/',
  'main/data-move/'
]
const TEST_FILE_RE =
  /\.(?:test|spec|e2e)\.|(?:^|[/.-])(?:test-)?fixtures?(?:[/.-]|$)|test-(?:harness|support|helpers)|\/testing\//
const SOURCE_FILE_RE = /\.(?:ts|tsx|mts|mjs|cjs|js|json)$/
// The folder, also as `\.orca` in a regex; not `com.stablyai.orca`, `window.orca` or `.orca-remote`.
const OLD_NAME_RE = /(?<![A-Za-z0-9_)\]?!.])\.orca(?![A-Za-z0-9_-]|\.localhost)/

function linesWithOldName(): Map<string, number> {
  const found = new Map<string, number>()
  const entries = readdirSync(SOURCE, { recursive: true, withFileTypes: true })
  for (const entry of entries) {
    const path = join(entry.parentPath, entry.name)
    const name = relative(SOURCE, path).replaceAll('\\', '/')
    if (
      !entry.isFile() ||
      !SOURCE_FILE_RE.test(name) ||
      TEST_FILE_RE.test(name) ||
      ALLOWED.some((allowed) => name.startsWith(allowed))
    ) {
      continue
    }
    const lines = readFileSync(path, 'utf8')
      .split('\n')
      .filter((line) => OLD_NAME_RE.test(line)).length
    if (lines > 0) {
      found.set(name, lines)
    }
  }
  return found
}

it('the old folder name disappears from the product', () => {
  const found = linesWithOldName()
  const total = [...found.values()].reduce((sum, lines) => sum + lines, 0)
  const where = [...found].map(([name, lines]) => `${lines} ${name}`).join('\n')
  expect(total, `Lower LINES_LEFT to ${total} if it fell. Still named in:\n${where}`).toBe(
    LINES_LEFT
  )
})
