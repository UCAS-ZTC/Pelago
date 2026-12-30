import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { classifyApprovalBoundary } from './pelago-direct-approval-boundary'
import { inspectScriptsForSheet } from './pelago-direct-script-sheet'

let root = ''
let home = ''

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'pelago-script-sheet-'))
  home = join(root, '.orca', 'bots', 'bot-3')
  mkdirSync(home, { recursive: true })
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

const write = (name: string, text: string): void => writeFileSync(join(home, name), text)
const sheetOf = (command: string) =>
  classifyApprovalBoundary({
    toolName: 'run_shell',
    action: 'exec.shell',
    command,
    cwd: home,
    filePath: null,
    fileIrreversible: true,
    governancePolicy: 'balanced',
    scope: { launchDirectory: home, actsForOwner: true },
    inspectCommandScripts: inspectScriptsForSheet
  })

it('lets one yes hold for the very same script, and only for that', () => {
  write('clean.py', 'import os\nos.remove("a.txt")\n')
  const first = sheetOf('python clean.py')
  expect(first.boundary).toBe('lasting_delete')
  expect(first.boundaryTarget).toBe('clean.py')
  expect(first.matterScope).toMatchObject({ kind: 'script' })
  expect(sheetOf('python clean.py').matterScope).toEqual(first.matterScope)
  expect(sheetOf('python clean.py --all').matterScope).not.toEqual(first.matterScope)
  write('clean.py', 'import os\nos.remove("b.txt")\n')
  expect(sheetOf('python clean.py').matterScope).not.toEqual(first.matterScope)
})

it('says that a script sends something, and never takes the words of the owner for it', () => {
  write('up.py', 'import requests\nrequests.post("https://example.com", data="x")\n')
  const sheet = sheetOf('python up.py')
  expect(sheet.boundary).toBe('outward')
  expect(sheet.ownerSaidSoRequest).toBeNull()
})

it('asks each time when the script could load another one beside it, or touches passwords', () => {
  write('helper.py', 'x = 1\n')
  write('main.py', 'import os\nimport helper\nos.remove("a.txt")\n')
  expect(sheetOf('python main.py').matterScope).toBeNull()
  write('keys.py', 'import os\nprint(os.environ["API_KEY"])\n')
  expect(sheetOf('python keys.py')).toMatchObject({ boundary: 'secret', matterScope: null })
})

it('does not let a script ride along with an approved push', () => {
  write('clean.py', 'import os\nos.remove("a.txt")\n')
  expect(sheetOf('git push origin dev2 && python clean.py')).toMatchObject({
    boundary: 'unclear',
    matterScope: null,
    ownerSaidSoRequest: null
  })
})

it('leaves ordinary scripts alone', () => {
  write('sum.py', 'print(sum(range(101)))\n')
  expect(sheetOf('python sum.py').boundary).toBeNull()
})
