import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { PELAGO_HOME_MARK_FILE } from '../../shared/app-lifecycle/pelago-data-places'
import {
  PelagoDataPlacesError,
  decidePelagoDataPlaces,
  installPelagoDataPlacesForTests,
  pelagoHomeFolder,
  pelagoUserDataFolder,
  toCurrentPelagoPath,
  type PelagoDataPlacesInput
} from './data-places-in-force'

const MARK = JSON.stringify({
  format: 1,
  origin: 'moved',
  state: 'confirmed',
  since: '2027-01-02T00:00:00.000Z'
})
let root = ''
let home = ''
let appData = ''

const input = (over: Partial<PelagoDataPlacesInput> = {}): PelagoDataPlacesInput => ({
  platform: 'win32',
  homeDir: home,
  appDataDir: appData,
  turnedOn: true,
  ...over
})
const put = (path: string, text = 'x') => {
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, text)
}
const pairOf = (over?: Partial<PelagoDataPlacesInput>) => decidePelagoDataPlaces(input(over)).pair

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'pelago-places-'))
  home = join(root, 'home')
  appData = join(home, 'AppData', 'Roaming')
  mkdirSync(appData, { recursive: true })
})
afterEach(() => {
  installPelagoDataPlacesForTests(null)
  rmSync(root, { recursive: true, force: true })
})

describe('which pair is in force', () => {
  it('keeps the old pair on other systems and while the switch is off', () => {
    for (const platform of ['linux', 'darwin'] as const) {
      put(join(appData, 'Pelago', PELAGO_HOME_MARK_FILE), MARK)
      expect(decidePelagoDataPlaces(input({ platform }))).toMatchObject({
        pair: 'old',
        reason: 'not-used'
      })
    }
    rmSync(join(appData, 'Pelago'), { recursive: true })
    expect(pairOf({ turnedOn: false })).toBe('old')
  })

  it.each([
    ['the home folder', () => put(join(home, '.orca', 'bots', 'a', 'SOUL.md'))],
    ['the app folder', () => put(join(appData, 'Orca', 'orca-data.json'))]
  ])('old data in %s is never passed over for an empty new pair', (_name, fill) => {
    fill()
    expect(decidePelagoDataPlaces(input())).toMatchObject({ pair: 'old', reason: 'old-data' })
    // Not even when somebody has made the new folders by hand.
    mkdirSync(join(home, '.pelago'))
    mkdirSync(join(appData, 'Pelago'))
    expect(pairOf()).toBe('old')
  })

  it('starts with the new pair where there is no data, and writes nothing to find out', () => {
    expect(decidePelagoDataPlaces(input())).toMatchObject({ pair: 'new', reason: 'fresh' })
    expect(readdirSync(home)).toEqual(['AppData'])
    expect(readdirSync(appData)).toEqual([])
  })

  it('the mark decides, whatever the switch says and although the old pair is still there', () => {
    put(join(home, '.orca', 'bots', 'a', 'SOUL.md'))
    put(join(home, '.pelago', 'bots', 'a', 'SOUL.md'))
    put(join(appData, 'Pelago', PELAGO_HOME_MARK_FILE), MARK)
    for (const turnedOn of [true, false]) {
      expect(decidePelagoDataPlaces(input({ turnedOn }))).toMatchObject({
        pair: 'new',
        reason: 'mark'
      })
    }
  })

  const problemOf = (over?: Partial<PelagoDataPlacesInput>) => {
    try {
      return pairOf(over)
    } catch (error) {
      return error instanceof PelagoDataPlacesError ? error.problem : error
    }
  }

  it('stops instead of falling back to the backup when the new pair is damaged', () => {
    put(join(home, '.orca', 'bots', 'a', 'SOUL.md'))
    const mark = join(appData, 'Pelago', PELAGO_HOME_MARK_FILE)
    for (const turnedOn of [true, false]) {
      for (const text of ['', '{"format":1', '{}']) {
        put(mark, text)
        expect(problemOf({ turnedOn })).toBe('mark-unreadable')
      }
      rmSync(mark)
      mkdirSync(mark)
      expect(problemOf({ turnedOn })).toBe('mark-unreadable')
      rmSync(mark, { recursive: true })
      put(mark, MARK)
      expect(problemOf({ turnedOn })).toBe('home-missing')
      rmSync(mark)
      put(join(home, '.pelago', PELAGO_HOME_MARK_FILE), MARK)
      expect(problemOf({ turnedOn })).toBe('mark-missing')
      rmSync(join(home, '.pelago'), { recursive: true })
    }
  })

  it('between the two renames of a move the old pair is still in force', () => {
    put(join(home, '.orca', 'bots', 'a', 'SOUL.md'))
    put(join(home, '.pelago', PELAGO_HOME_MARK_FILE), MARK)
    put(join(appData, 'Pelago.moving', PELAGO_HOME_MARK_FILE), MARK)
    expect(problemOf()).toBe('old')
    expect(problemOf({ turnedOn: false })).toBe('old')
  })
})

describe('the folders', () => {
  it('on this system they are the ones of today', () => {
    expect(pelagoHomeFolder('/home/mei')).toBe(join('/home/mei', '.orca'))
    expect(pelagoUserDataFolder('/a')).toBe(join('/a', 'Orca'))
    expect(pelagoUserDataFolder('/a', 'orca')).toBe(join('/a', 'orca'))
    expect(toCurrentPelagoPath('~/.orca/bots')).toBe('~/.orca/bots')
  })

  it('with the new pair in force all of them change together', () => {
    installPelagoDataPlacesForTests(decidePelagoDataPlaces(input()))
    expect(pelagoHomeFolder(home)).toBe(join(home, '.pelago'))
    expect(pelagoUserDataFolder(appData, 'orca')).toBe(join(appData, 'Pelago'))
    expect(toCurrentPelagoPath(join(home, '.orca', 'bots'))).toBe(join(home, '.pelago', 'bots'))
  })
})
