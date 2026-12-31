// `find logs -name "*.tmp" -delete` in the employee's own folder: which files it would delete, so that they can be saved
// first. A condition that is not understood counts as met; what is found then is more than what goes, never less.
import { type Dirent, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { windowsFsPath } from '../wsl/filesystem/wsl-unc-drive-fs-path'
import { isPlainOwnHomeFile } from './pelago-direct-own-delete-parse'
import type { DirectReadScope } from './pelago-direct-plain-read'

const MAX_FILES = 100
const MAX_FOLDERS = 400
/** Any of these makes the simple reading of a name wrong. */
const COMBINES_RE = /^(?:-o|-or|-not|!|\(|\)|,|-prune)$/
const RUNS_OR_FOLLOWS_RE = /^-(?:exec\w*|ok\w*|L|H|follow|fprint\w*|fls)$/

const asPattern = (glob: string, flags: string): RegExp =>
  new RegExp(
    `^${glob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`,
    flags
  )

function nameTest(args: readonly string[]): (name: string) => boolean {
  if (args.some((arg) => COMBINES_RE.test(arg) || arg.includes('['))) {
    return () => true
  }
  const tests = args.flatMap((arg, index) =>
    /^-i?name$/.test(arg) ? [asPattern(args[index + 1] ?? '*', arg === '-iname' ? 'i' : '')] : []
  )
  return (name) => tests.every((test) => test.test(name))
}

/** Null when it deletes nothing, reaches out of the employee's own files, or finds too many to save. */
export function filesFoundToDelete(
  args: readonly string[],
  dir: string,
  scope: DirectReadScope
): string[] | null {
  const firstCondition = args.findIndex((arg) => /^[-!(]/.test(arg))
  const starts = firstCondition === -1 ? args : args.slice(0, firstCondition)
  // A condition after `-delete` comes too late: everything is gone by then.
  if (args.indexOf('-delete') !== args.length - 1 || starts.length === 0 || args.some((arg) => RUNS_OR_FOLLOWS_RE.test(arg))) {
    return null
  }
  const isMeant = nameTest(args)
  const open = starts.map((start) => resolve(dir, start))
  const found: string[] = []
  for (let visited = 0; visited < open.length; visited += 1) {
    if (visited >= MAX_FOLDERS || found.length > MAX_FILES) {
      return null
    }
    let entries: Dirent[]
    try {
      entries = readdirSync(windowsFsPath(open[visited]!), { withFileTypes: true })
    } catch {
      return null
    }
    for (const entry of entries) {
      const path = join(open[visited]!, entry.name)
      if (entry.isDirectory()) {
        open.push(path)
      } else if (isMeant(entry.name)) {
        found.push(path)
      }
    }
  }
  return found.length <= MAX_FILES && found.every((path) => isPlainOwnHomeFile(path, scope)) ? found : null
}
