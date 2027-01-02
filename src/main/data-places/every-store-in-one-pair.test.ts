// The two things that matter most about the folders: with the old pair in force nothing is different for a user
// of today, and with the new pair in force nothing reads or writes the old folders, although they are full.
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  PELAGO_HOME_DIR_NAMES,
  PELAGO_USER_DATA_DIR_NAMES,
  pelagoPathsInTextToPair,
  type PelagoDataPair
} from '../../shared/app-lifecycle/pelago-data-places'
import {
  filesBelow,
  installHost,
  steady,
  touchedPaths,
  useEveryStore,
  wordingOfHooks
} from './every-store.test-fixture'
import { FILES_OF_TODAY, HOOKS_OF_TODAY } from './every-store-files.test-fixture'

let home = ''

beforeEach(() => {
  home = realpathSync(mkdtempSync(join(tmpdir(), 'pelago-every-store-')))
})
afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(home, { recursive: true, force: true })
})

const roots = (pair: PelagoDataPair) => ({
  data: join(home, PELAGO_HOME_DIR_NAMES[pair]),
  userData: join(home, 'AppData', 'Roaming', PELAGO_USER_DATA_DIR_NAMES[pair])
})

/** A new process: every module is loaded again and decides again. */
async function startWith(pair: PelagoDataPair, word: string) {
  vi.resetModules()
  const places = await import('./data-places-in-force')
  places.installPelagoDataPlacesForTests({
    pair,
    homeDir: home,
    appDataDir: join(home, 'AppData', 'Roaming'),
    reason: 'mark'
  })
  const { userData } = roots(pair)
  mkdirSync(userData, { recursive: true })
  vi.stubEnv('HOME', home)
  vi.stubEnv('USERPROFILE', home)
  vi.stubEnv('ORCA_USER_DATA_PATH', userData)
  installHost(home, userData)
  let read: string[] = []
  const touched = await touchedPaths(async () => {
    read = await useEveryStore(word, userData)
  })
  places.installPelagoDataPlacesForTests(null)
  return { read: read.join('\n'), touched }
}

const below = (path: string, folder: string) => path === folder || path.startsWith(`${folder}/`)
const bytesOf = (folder: string) =>
  readdirSync(folder, { recursive: true, withFileTypes: true })
    .map((entry) => join(entry.parentPath, entry.name))
    .sort()
    .map((path) => {
      const info = statSync(path)
      return [
        relative(folder, path),
        info.mtimeMs,
        info.isFile() ? readFileSync(path, 'base64') : ''
      ]
    })

it('old pair: every file lies where it lies today', async () => {
  const { read, touched } = await startWith('old', 'today')
  expect(filesBelow(home)).toEqual(FILES_OF_TODAY)
  if (process.platform === 'linux') {
    expect(wordingOfHooks(home)).toBe(HOOKS_OF_TODAY)
  }
  const { data, userData } = roots('new')
  expect(touched.filter((path) => below(path, data) || below(path, userData))).toEqual([])
  expect(read).toContain('today-key-0123456789')
}, 120_000)

it('new pair: the same files at the new places, and the full old folders are neither read nor changed', async () => {
  const before = await startWith('old', 'yesterday')
  expect(before.read).toContain('yesterday')
  const old = roots('old')
  const untouched = [bytesOf(old.data), bytesOf(old.userData)]

  const { read, touched } = await startWith('new', 'today')

  const inOld = touched.filter((path) => below(path, old.data) || below(path, old.userData))
  expect(inOld.map((path) => steady(relative(home, path)))).toEqual([])
  const current = roots('new')
  for (const folder of [current.data, current.userData]) {
    expect(touched.filter((path) => below(path, folder)).length).toBeGreaterThan(10)
  }
  expect([bytesOf(old.data), bytesOf(old.userData)]).toEqual(untouched)
  expect(read).not.toContain('yesterday')
  expect(read).toContain('today-key-0123456789')
  const moved = FILES_OF_TODAY.map((path) =>
    pelagoPathsInTextToPair(join(home, path), 'new', {
      homeDir: home,
      appDataDir: join(home, 'AppData', 'Roaming')
    })
  ).map((path) => relative(home, path))
  // A hook that is changed leaves the former file beside it.
  const now = filesBelow(home).filter(
    (path) =>
      !below(path, '.orca') && !below(path, 'AppData/Roaming/Orca') && !path.endsWith('.bak')
  )
  expect(now).toEqual(moved.sort())
  // Other agents' files were written before the move: each hook is there once, under the new name.
  for (const path of now.filter((name) => !below(name, '.pelago') && !below(name, 'AppData'))) {
    const text = readFileSync(join(home, path), 'utf8')
    expect(text, path).not.toMatch(/\.orca[\\/]+agent-hooks/)
  }
}, 180_000)
