// The two pairs of data folders: what lies in them, which one is in force, and what the mover wrote.
import { createHash } from 'node:crypto'
import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync, statSync } from 'node:fs'
import path from 'node:path'
import { expect } from './windows-identity.mjs'

const home = process.env.USERPROFILE ?? ''
const appData = process.env.APPDATA ?? ''
export const OLD = { home: path.join(home, '.orca'), data: path.join(appData, 'Orca') }
export const NEW = { home: path.join(home, '.pelago'), data: path.join(appData, 'Pelago') }
/** The one file the new version may write into the old folders: it keeps an earlier version out. */
const LOCK = 'orcad.lock'
/** The program that kept the terminals ends before the move: it takes its own files away and writes its log. */
const OF_TERMINALS = /^data: (?:daemon[\\/]|logs[\\/]daemon\.log$)/

/** The name of a folder of the old pair in `pair`. */
export const inPair = (pair, folder) =>
  folder.startsWith(OLD.home) ? folder.replace(OLD.home, pair.home) : folder.replace(OLD.data, pair.data)

/** Every file of a pair with its size, its time and the checksum of its content. */
export function contentsOf(pair) {
  const files = new Map()
  for (const [name, folder] of Object.entries(pair)) {
    for (const entry of readdirSync(folder, { recursive: true, withFileTypes: true })) {
      if (!entry.isFile() || entry.name === LOCK) {
        continue
      }
      const file = path.join(entry.parentPath, entry.name)
      const { size, mtimeMs } = statSync(file)
      files.set(`${name}: ${path.relative(folder, file)}`, `${size} ${mtimeMs} ${hashOf(file)}`)
    }
  }
  return files
}

function hashOf(file) {
  const hash = createHash('sha256')
  const block = Buffer.allocUnsafe(8 * 1024 * 1024)
  const handle = openSync(file, 'r')
  try {
    for (let read = readSync(handle, block); read > 0; read = readSync(handle, block)) {
      hash.update(block.subarray(0, read))
    }
  } finally {
    closeSync(handle)
  }
  return hash.digest('hex')
}

export function expectUntouched(pair, before, when) {
  const now = contentsOf(pair)
  const different = [
    ...[...before].filter(([file, seen]) => now.get(file) !== seen).map(([file]) => file),
    ...[...now.keys()].filter((file) => !before.has(file)).map((file) => `${file} (new)`)
  ]
  const changed = different.filter((file) => !OF_TERMINALS.test(file))
  if (changed.length < different.length) {
    console.log(`SEEN: the ended terminal program changed ${different.filter((file) => OF_TERMINALS.test(file)).join(', ')}`)
  }
  const named = changed.length ? `. Changed: ${changed.slice(0, 20).join(', ')}` : ''
  expect(
    changed.length === 0,
    `${when}: the old folders are byte for byte as before (${before.size} files)${named}`
  )
}

const json = (file) => JSON.parse(readFileSync(file, 'utf8'))

export function expectConfirmed() {
  for (const folder of Object.values(NEW)) {
    const mark = json(path.join(folder, 'pelago-home.json'))
    expect(
      mark.origin === 'moved' && mark.state === 'confirmed',
      `${folder} is in force, its mark says ${mark.origin} and ${mark.state}`
    )
    expect(!existsSync(`${folder}.moving`), `no half copy beside it`)
  }
}

export function expectNotMoved(when) {
  for (const folder of Object.values(NEW)) {
    expect(!existsSync(folder), `${when}: ${folder} is not there`)
  }
}

export const readReport = () => json(path.join(NEW.data, 'data-move', 'report.json'))

/** Names beside the folders, for the log of a run that failed. */
export const namesBeside = () =>
  [home, appData]
    .flatMap((folder) => readdirSync(folder).filter((name) => /orca|pelago/i.test(name)))
    .join(', ')
