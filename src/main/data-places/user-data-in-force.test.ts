// The app's data folder on Windows, with real folders and a real mark: who decides it, and that the app,
// the command line, Codex homes and the employees' folder all come to the same answer.
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, win32 } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resolveLaunchUserDataPath } from '../../cli/runtime/profile/launch-user-data-path'
import { getDefaultUserDataPath, getPlatformUserDataPath } from '../../cli/runtime/profile/metadata'
import {
  PELAGO_HOME_MARK_FILE,
  parsePelagoHomeMark
} from '../../shared/app-lifecycle/pelago-data-places'
import { botsRootFolder } from '../bots/bot-home'
import { getOrcaUserDataPath } from '../codex/configuration/homes/codex-home-paths'
import { buildCommandCodeManagedScript } from '../command-code/command-code-managed-script'
import { ensureWindowsAppDataPath } from '../startup/windows-startup/windows-app-data-path'
import { formatPelagoDataPlacesFailure } from './data-places-failure-text'
import {
  PELAGO_DATA_MOVE_ENV,
  installPelagoDataPlacesForTests,
  pelagoDataPlaces,
  pelagoHomeFolder
} from './data-places-in-force'
import { writePelagoHomeMark } from './fresh-data-places-mark'

const realPlatform = process.platform
let home = ''
let appData = ''

const put = (path: string, text = 'x') => {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
}
const mark = { format: 1, origin: 'moved', state: 'confirmed', since: '2027-01-02' } as const
const startApp = (over: { explicit?: boolean; name?: string } = {}) => {
  const set = new Map<string, string>()
  ensureWindowsAppDataPath({
    getPath: () => appData,
    setPath: (name, value) => void set.set(name, value),
    getName: () => over.name ?? 'Pelago',
    isPackaged: over.name === undefined,
    commandLine: { hasSwitch: () => over.explicit === true }
  })
  return set.get('userData')
}

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'pelago-user-data-'))
  appData = join(home, 'AppData', 'Roaming')
  mkdirSync(appData, { recursive: true })
  Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
  vi.stubEnv('HOME', home)
  vi.stubEnv('USERPROFILE', home)
  vi.stubEnv('APPDATA', appData)
  vi.stubEnv('ORCA_USER_DATA_PATH', undefined)
  vi.stubEnv(PELAGO_DATA_MOVE_ENV, undefined)
  installPelagoDataPlacesForTests(null)
})
afterEach(() => {
  Object.defineProperty(process, 'platform', { value: realPlatform, configurable: true })
  vi.unstubAllEnvs()
  installPelagoDataPlacesForTests(null)
  rmSync(home, { recursive: true, force: true })
})

/** Every way to ask for the app's folder. */
const everybody = () => [
  getPlatformUserDataPath('win32', home),
  getDefaultUserDataPath('win32', home),
  resolveLaunchUserDataPath({}),
  getOrcaUserDataPath()
]

describe('a user of today', () => {
  it('keeps both old folders, and nothing is written to find that out', () => {
    put(join(appData, 'Orca', 'orca-data.json'))
    put(join(home, '.orca', 'bots', 'a', 'SOUL.md'))
    expect(startApp()).toBe(win32.join(appData, 'Orca'))
    expect(everybody()).toEqual(everybody().map(() => join(appData, 'orca')))
    expect(pelagoHomeFolder()).toBe(join(home, '.orca'))
    expect(buildCommandCodeManagedScript()).toContain('%APPDATA%\\orca\\agent-hooks')
    expect(readdirSync(appData)).toEqual(['Orca'])
    expect(readdirSync(home).sort()).toEqual(['.orca', 'AppData'])
  })

  it('with the switch off a new computer starts in the old folders too', () => {
    expect(startApp()).toBe(win32.join(appData, 'Orca'))
    expect(readdirSync(appData)).toEqual([])
  })

  it('an explicit folder and a developer build are left alone', () => {
    expect(startApp({ explicit: true })).toBeUndefined()
    expect(startApp({ name: 'Pelago Dev' })).toBe(win32.join(appData, 'Pelago Dev'))
  })
})

describe('the new pair in force', () => {
  beforeEach(() => {
    put(join(appData, 'Orca', 'orca-data.json'))
    put(join(home, '.orca', 'bots', 'a', 'SOUL.md'))
    writePelagoHomeMark(join(appData, 'Pelago'), mark)
    writePelagoHomeMark(join(home, '.pelago'), mark)
  })

  it('everybody uses the new folders, also with an old path in the environment', () => {
    expect(startApp()).toBe(win32.join(appData, 'Pelago'))
    expect(everybody()).toEqual(everybody().map(() => join(appData, 'Pelago')))
    vi.stubEnv('ORCA_USER_DATA_PATH', join(appData, 'orca'))
    expect(getDefaultUserDataPath('win32', home)).toBe(join(appData, 'Pelago'))
    expect(getOrcaUserDataPath()).toBe(join(appData, 'Pelago'))
    expect(resolveLaunchUserDataPath({ ORCA_USER_DATA_PATH: join(appData, 'Orca') })).toBe(
      join(appData, 'Pelago')
    )
    expect(buildCommandCodeManagedScript()).toContain('%APPDATA%\\Pelago\\agent-hooks')
  })

  it('a lost folder stops the start with a message that names it', () => {
    rmSync(join(home, '.pelago'), { recursive: true })
    installPelagoDataPlacesForTests(null)
    let caught: unknown
    try {
      startApp()
    } catch (error) {
      caught = error
    }
    const text = formatPelagoDataPlacesFailure(caught, (_key, fallback, options) =>
      String(fallback).replace('{{path}}', String((options as { path: string }).path))
    )
    expect(text).toContain(join(home, '.pelago'))
    expect(formatPelagoDataPlacesFailure(new Error('x'), () => '')).toBeUndefined()
  })
})

describe('a computer without any data, with the switch on', () => {
  beforeEach(() => vi.stubEnv(PELAGO_DATA_MOVE_ENV, '1'))

  it('starts in the new folders, writes the mark and keeps to it when an Orca appears', () => {
    expect(startApp()).toBe(win32.join(appData, 'Pelago'))
    for (const folder of [join(appData, 'Pelago'), join(home, '.pelago')]) {
      expect(readdirSync(folder)).toEqual([PELAGO_HOME_MARK_FILE])
      expect(
        parsePelagoHomeMark(readFileSync(join(folder, PELAGO_HOME_MARK_FILE), 'utf8'))
      ).toMatchObject({ origin: 'fresh', state: 'confirmed' })
    }
    put(join(appData, 'Orca', 'orca-data.json'))
    installPelagoDataPlacesForTests(null)
    expect(pelagoDataPlaces()).toMatchObject({ pair: 'new', reason: 'mark' })
  })

  it('old data is never passed over: the old pair stays until it has been moved', () => {
    put(join(home, '.orca', 'bots', 'a', 'SOUL.md'))
    expect(startApp()).toBe(win32.join(appData, 'Orca'))
    expect(existsSync(join(appData, 'Pelago'))).toBe(false)
  })
})

describe("the employees' folder", () => {
  it.each(['old', 'new'] as const)(
    'is found for every profile of a real setup, %s pair',
    (pair) => {
      installPelagoDataPlacesForTests({ pair, homeDir: home, appDataDir: appData, reason: 'mark' })
      const expected = join(home, pair === 'old' ? '.orca' : '.pelago', 'bots')
      for (const userData of [
        join(appData, 'Orca'),
        join(appData, 'Pelago'),
        join(appData, 'orca-dev'),
        join(home, '.orca'),
        join(home, '.pelago')
      ]) {
        expect(botsRootFolder({ userData, appData, home }), userData).toBe(expected)
      }
      const isolated = join(home, 'somewhere')
      expect(botsRootFolder({ userData: isolated, appData, home })).toBe(join(isolated, 'bots'))
    }
  )
})
