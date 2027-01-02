// The start of the app that belongs to the move: once after "later" the question is passed over, and a
// named profile folder follows the data.
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  app: { isPackaged: false, commandLine: { hasSwitch: () => false }, getPath: () => '' },
  BrowserWindow: class {},
  dialog: {},
  ipcMain: {},
  nativeTheme: {},
  safeStorage: {},
  session: {},
  shell: {}
}))

import { startDataMoveInstead } from './data-move-start'
import { argumentsAfterDataMove, mayPassOnce } from './data-move-visit'
import { dataMovePlan } from './data-move-plan'

let root = ''
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'pelago-start-'))
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

it('passes the question once, and not with an old note', () => {
  const note = join(root, 'pass-once')
  const now = Date.now()
  expect(mayPassOnce(root, now)).toBe(false)
  writeFileSync(note, String(now - 1000))
  expect(mayPassOnce(root, now)).toBe(true)
  expect(mayPassOnce(root, now)).toBe(false)
  writeFileSync(note, String(now - 3_600_000))
  expect(mayPassOnce(root, now)).toBe(false)
  expect(existsSync(note)).toBe(false)
})

it('only the named folder of the old data is exchanged, and only after a move', () => {
  const plan = dataMovePlan({
    fromHome: join(root, '.orca'),
    fromData: join(root, 'Orca'),
    toHome: join(root, '.pelago'),
    toData: join(root, 'Pelago')
  })
  const argv = [`--user-data-dir=${join(root, 'Orca')}`, '--user-data-dir=/other', 'pelago://x']
  expect(argumentsAfterDataMove(argv, plan, 'old')).toEqual(argv)
  expect(argumentsAfterDataMove(argv, plan, 'moved')).toEqual([
    `--user-data-dir=${join(root, 'Pelago')}`,
    '--user-data-dir=/other',
    'pelago://x'
  ])
})

it('takes no start on another system', () => {
  mkdirSync(join(root, '.orca'))
  vi.stubEnv('PELAGO_DATA_MOVE', '1')
  vi.stubEnv('PELAGO_DATA_MOVE_ANY_START', '1')
  vi.stubEnv('HOME', root)
  expect(process.platform === 'win32' || startDataMoveInstead([])).toBe(
    process.platform === 'win32'
  )
  vi.unstubAllEnvs()
})
