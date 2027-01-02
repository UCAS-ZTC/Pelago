import { describe, expect, it } from 'vitest'
import {
  currentPelagoPath,
  currentPelagoPathsInText,
  isPelagoDataSegment,
  isPelagoUserDataSegment,
  parsePelagoHomeMark,
  pelagoPathInPair,
  pelagoPathsInTextToPair,
  type PelagoDataPlaces
} from './pelago-data-places'

const parents = { homeDir: 'C:\\Users\\mei 1', appDataDir: 'C:\\Users\\mei 1\\AppData\\Roaming' }
const moved: PelagoDataPlaces = { ...parents, pair: 'new' }
const notMoved: PelagoDataPlaces = { ...parents, pair: 'old' }

describe('pelago data folder names', () => {
  it('recognises both names, machine folders, and folders a move puts aside', () => {
    for (const name of ['.orca', '.pelago']) {
      for (const segment of [
        name,
        name.toUpperCase(),
        `${name}-0a1b2c3d`,
        `${name}.moving`,
        `${name}.failed-2027-01-02`,
        `${name}.before-20270102`
      ]) {
        expect(isPelagoDataSegment(segment), segment).toBe(true)
      }
    }
    for (const name of ['Orca', 'orca', 'Pelago', 'Pelago.moving', 'Pelago.failed-2027-01-02']) {
      expect(isPelagoUserDataSegment(name), name).toBe(true)
    }
  })

  it('does not claim neighbours', () => {
    for (const segment of [
      '.orca-remote',
      '.orca-relay',
      '.orcas',
      'orca',
      '.pelago.json',
      'x.orca'
    ]) {
      expect(isPelagoDataSegment(segment), segment).toBe(false)
    }
    for (const segment of ['orca-dev', 'Orca.exe', 'Pelago Dev', '.orca']) {
      expect(isPelagoUserDataSegment(segment), segment).toBe(false)
    }
  })
})

describe('currentPelagoPath', () => {
  const cases: [string, string][] = [
    ['C:\\Users\\mei 1\\.orca', 'C:\\Users\\mei 1\\.pelago'],
    ['C:\\Users\\mei 1\\.orca\\', 'C:\\Users\\mei 1\\.pelago\\'],
    ['c:/users/MEI 1/.ORCA/bots/a/SOUL.md', 'c:/users/MEI 1/.pelago/bots/a/SOUL.md'],
    ['C:\\Users/mei 1\\.\\.orca/bots', 'C:\\Users/mei 1\\.\\.pelago/bots'],
    ['~/.orca/bots/a', '~/.pelago/bots/a'],
    ['~\\.orca', '~\\.pelago'],
    ['%USERPROFILE%\\.orca\\bots', '%USERPROFILE%\\.pelago\\bots'],
    ['$HOME/.orca/bots', '$HOME/.pelago/bots'],
    ['$env:USERPROFILE\\.orca\\bots', '$env:USERPROFILE\\.pelago\\bots'],
    ['/mnt/c/Users/mei 1/.orca/bots', '/mnt/c/Users/mei 1/.pelago/bots'],
    ['/c/Users/mei 1/.orca/bots', '/c/Users/mei 1/.pelago/bots'],
    ['\\\\?\\C:\\Users\\mei 1\\.orca\\bots', '\\\\?\\C:\\Users\\mei 1\\.pelago\\bots'],
    ['file:///C:/Users/mei%201/.orca/bots/a.md', 'file:///C:/Users/mei%201/.pelago/bots/a.md'],
    [
      'C:\\Users\\mei 1\\AppData\\Roaming\\Orca\\x.db',
      'C:\\Users\\mei 1\\AppData\\Roaming\\Pelago\\x.db'
    ],
    ['C:/Users/mei 1/AppData/Roaming/orca', 'C:/Users/mei 1/AppData/Roaming/Pelago'],
    ['%APPDATA%\\Orca\\logs', '%APPDATA%\\Pelago\\logs'],
    ['$env:APPDATA\\orca', '$env:APPDATA\\Pelago'],
    ['~/AppData/Roaming/Orca/logs', '~/AppData/Roaming/Pelago/logs'],
    // The folders of settings inside an employee's home and in the company's tool list.
    ['~/.orca/bots/a/.orca/bot-tools.json', '~/.pelago/bots/a/.pelago/bot-tools.json'],
    ['~/.pelago/bots/a/.orca/bot-tools.json', '~/.pelago/bots/a/.pelago/bot-tools.json'],
    [
      '%APPDATA%\\Orca\\mcp-servers\\.orca\\x.json',
      '%APPDATA%\\Pelago\\mcp-servers\\.pelago\\x.json'
    ]
  ]
  it.each(cases)('%s', (before, after) => {
    expect(currentPelagoPath(before, moved)).toBe(after)
    expect(currentPelagoPath(after, moved)).toBe(after)
    expect(currentPelagoPath(before, notMoved)).toBe(before)
    expect(currentPelagoPath(after, notMoved)).toBe(after)
  })

  it.each([
    'C:\\Users\\mei 1\\.orca-relay\\x',
    'C:\\Users\\mei 1\\.orca.before-20270102\\bots',
    'C:\\Users\\mei 1\\.orcas',
    'C:\\Users\\other\\.orca\\bots',
    'C:\\Users\\mei 1\\project\\.orca\\issue-command',
    'D:\\Users\\mei 1\\.orca\\bots',
    'D:\\copy\\C\\Users\\mei 1\\.orca',
    'C:\\Users\\mei 1\\AppData\\Roaming\\orca-dev',
    'C:\\Users\\mei 1\\AppData\\Local\\Orca',
    '/home/mei/.orca/bots',
    '~/.orca/bots/a/project/.orca/issue-command'.replace('~/.orca', '~/.pelago'),
    '.orca/bot-tools.json'
  ])('leaves %s alone', (path) => {
    expect(currentPelagoPath(path, moved)).toBe(path)
  })

  it("keeps a project inside an employee's folder as it is", () => {
    expect(currentPelagoPath('~/.orca/bots/a/project/.orca/issue-command', moved)).toBe(
      '~/.pelago/bots/a/project/.orca/issue-command'
    )
  })

  it('goes the way back for the mover', () => {
    expect(pelagoPathInPair('~/.pelago/bots/a/.pelago/x', 'old', parents)).toBe(
      '~/.orca/bots/a/.orca/x'
    )
    expect(pelagoPathInPair('%APPDATA%\\Pelago\\x', 'old', parents)).toBe('%APPDATA%\\Orca\\x')
  })

  it('works for an %APPDATA% on another drive and for a home with other letters', () => {
    const places: PelagoDataPlaces = {
      pair: 'new',
      homeDir: 'D:\\\u7528\u6237\\\u5f20 (a+b)',
      appDataDir: 'E:\\Roaming'
    }
    expect(currentPelagoPath('E:\\Roaming\\Orca\\a', places)).toBe('E:\\Roaming\\Pelago\\a')
    const home = 'D:/\u7528\u6237/\u5f20 (a+b)'
    expect(currentPelagoPath(`${home}/.orca/bots`, places)).toBe(`${home}/.pelago/bots`)
    expect(currentPelagoPath(`file:///${encodeURI(home)}/.orca/bots`, places)).toBe(
      `file:///${encodeURI(home)}/.pelago/bots`
    )
    // Here ~/AppData/Roaming is not %APPDATA%.
    expect(currentPelagoPath('~/AppData/Roaming/Orca', places)).toBe('~/AppData/Roaming/Orca')
  })
})

describe('paths inside a text', () => {
  it('replaces whole paths and nothing else', () => {
    const before = [
      'type "C:\\Users\\mei 1\\.orca\\bots\\a\\MEMORY.md" && dir %APPDATA%\\Orca',
      '"path":"C:\\\\Users\\\\mei 1\\\\.orca\\\\bots\\\\a"',
      'id-1::C:\\Users\\mei 1\\.orca\\bots\\a and ORCA_USER_DATA_PATH=C:\\Users\\mei 1\\AppData\\Roaming\\Orca',
      'see ~/.orca. Not ~/.orca-remote, not C:\\Users\\mei 1\\AppData\\Roaming\\Orca.exe, not x/.orca/y'
    ].join('\n')
    const after = [
      'type "C:\\Users\\mei 1\\.pelago\\bots\\a\\MEMORY.md" && dir %APPDATA%\\Pelago',
      '"path":"C:\\\\Users\\\\mei 1\\\\.pelago\\\\bots\\\\a"',
      'id-1::C:\\Users\\mei 1\\.pelago\\bots\\a and ORCA_USER_DATA_PATH=C:\\Users\\mei 1\\AppData\\Roaming\\Pelago',
      'see ~/.pelago. Not ~/.orca-remote, not C:\\Users\\mei 1\\AppData\\Roaming\\Orca.exe, not x/.orca/y'
    ].join('\n')
    expect(currentPelagoPathsInText(before, moved)).toBe(after)
    expect(currentPelagoPathsInText(before, notMoved)).toBe(before)
    expect(pelagoPathsInTextToPair(after, 'old', parents)).toBe(before)
  })

  it('stays fast on a long hostile text', () => {
    const text = `${'/./'.repeat(20_000)}${'C:\\Users\\'.repeat(20_000)}${'~/'.repeat(20_000)}`
    const start = performance.now()
    currentPelagoPathsInText(text, moved)
    currentPelagoPath(text, moved)
    expect(performance.now() - start).toBeLessThan(2000)
  })
})

describe('the mark', () => {
  const mark = { format: 1, origin: 'moved', state: 'switched', since: '2027-01-02T00:00:00.000Z' }

  it('reads a mark, also one with more fields or from a later version', () => {
    expect(parsePelagoHomeMark(JSON.stringify(mark))).toEqual(mark)
    expect(parsePelagoHomeMark(JSON.stringify({ ...mark, format: 2, more: [1] }))).toEqual({
      ...mark,
      format: 2
    })
  })

  it.each(['', '{', 'null', '[]', '{}', '"x"', JSON.stringify({ ...mark, state: 'copying' })])(
    'refuses %s',
    (text) => {
      expect(parsePelagoHomeMark(text)).toBeNull()
    }
  )
})
