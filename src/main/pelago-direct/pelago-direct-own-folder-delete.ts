// What an employee loses of its own when one command deletes, moves and copies in its own folder: a folder it made, a
// few files, or both. Everything that goes is listed here, so that it can be saved first; what cannot be saved, or is
// more than ordinary work, is named as a loss, and the owner is asked.
import { type Dirent, lstatSync, readdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { isPathWithinFolderCaseAware as isInside } from '../bots/pelago-registered-project-filter'
import { windowsFsPath } from '../wsl/filesystem/wsl-unc-drive-fs-path'
import type { ShellCommand } from './pelago-direct-command-words'
import { isPlainOwnHomeFile } from './pelago-direct-own-delete-parse'
import type { DirectReadScope } from './pelago-direct-plain-read'
import { kindOf, MAX_SAVED, MAX_SAVED_BYTES } from './pelago-direct-shared-folder-listing'
import { hasProtectedWritableExternalPath } from './pelago-direct-writable-allowlist'

const MAX_FOLDERS = 1000
/** What may stand beside the delete of a whole folder: nothing of it starts a program or leads anywhere else. */
const PLAIN_BESIDE = new Set(
  (
    'rm del erase unlink remove-item ri rmdir rd mv move move-item mi ren rename-item rni cp copy copy-item cpi mkdir md ' +
    'if fi cd chdir pushd sl set-location push-location pwd get-location gl test-path test [ [[ true echo printf write-output ' +
    'write-host ls dir get-childitem gci get-item gi cat type get-content gc head tail wc stat tree select-object ' +
    'sort-object measure-object format-table format-list out-string out-null'
  ).split(' ')
)

const isLink = (path: string): boolean => {
  const info = lstatSync(windowsFsPath(path), { throwIfNoEntry: false })
  return info?.isSymbolicLink() === true
}

/** From the home folder down to the place: a link on the way would lead somewhere else. */
function isReachedThroughLink(path: string, home: string): boolean {
  for (let place = path; isInside(place, home) && resolve(place) !== resolve(home); place = dirname(place)) {
    if (isLink(place)) {
      return true
    }
  }
  return false
}

/** Files that an undo puts back: it refuses what could change who somebody is or what a program starts. */
const canComeBack = (path: string, home: string, scope: DirectReadScope): boolean =>
  isPlainOwnHomeFile(path, scope) &&
  !hasProtectedWritableExternalPath(path.slice(home.length).replaceAll('\\', '/'))

/** A repository without `.git`, as `git clone --bare` makes it, holds work that may be nowhere else. */
const isBareRepository = (names: ReadonlySet<string>): boolean =>
  names.has('HEAD') && names.has('objects') && names.has('refs')

/** How much one command may take with it, over all its folders. */
type Budget = { files: number; bytes: number }

/** Every file in a folder of the employee's own; null when the folder may not go without the owner. */
function filesOfOwnFolder(folder: string, scope: DirectReadScope, budget: Budget): string[] | null {
  const home = scope.launchDirectory ?? ''
  const shared = [
    ...(scope.writableAllowedDirs ?? []),
    ...(scope.readonlyAllowedDirs ?? []),
    ...(scope.registeredProjectDirs ?? []),
    ...(scope.subordinateHomes ?? []),
    ...(scope.sessionTempDirs ?? [])
  ]
  if (
    isReachedThroughLink(folder, home) ||
    shared.some((dir) => isInside(dir, folder) || (isInside(folder, dir) && !isInside(home, dir)))
  ) {
    return null
  }
  const files: string[] = []
  const open = [folder]
  for (let visited = 0; visited < open.length; visited += 1) {
    const here = open[visited]!
    let entries: Dirent[]
    try {
      entries = visited < MAX_FOLDERS ? readdirSync(windowsFsPath(here), { withFileTypes: true }) : []
    } catch {
      return null
    }
    if (visited >= MAX_FOLDERS || !canComeBack(here, home, scope) || isBareRepository(new Set(entries.map(({ name }) => name)))) {
      return null
    }
    for (const entry of entries) {
      const path = join(here, entry.name)
      const info = lstatSync(windowsFsPath(path), { throwIfNoEntry: false })
      if (info?.isDirectory() && !info.isSymbolicLink()) {
        open.push(path)
        continue
      }
      budget.files -= 1
      budget.bytes -= info?.size ?? 0
      if (!info?.isFile() || !canComeBack(path, home, scope) || budget.files < 0 || budget.bytes < 0) {
        return null
      }
      files.push(path)
    }
  }
  return files
}

export type OwnFolderLoss = { path: string; files: string[] }

/** Follows one reading of a command, part by part. */
export class OwnLosses {
  /** Folders of the employee's own that go, and names that are not there any more. */
  readonly folders: OwnFolderLoss[] = []
  /** Own files whose content is replaced. */
  readonly replaced = new Set<string>()
  /** Something of the employee's own would be gone for good. */
  isLasting = false
  private hasDelete = false
  private readonly movedTo: string[] = []
  private readonly budget: Budget = { files: MAX_SAVED, bytes: MAX_SAVED_BYTES }

  constructor(private readonly scope: DirectReadScope) {}

  private isOwn(path: string): boolean {
    return isInside(path, this.scope.launchDirectory ?? '')
  }

  deletes(path: string): void {
    this.hasDelete = true
    if (!this.isOwn(path)) {
      return
    }
    // `mv report.md old; rm -r old`: the report goes with it, and nobody would have saved it.
    if (this.movedTo.some((target) => isInside(target, path) || isInside(path, target))) {
      this.isLasting = true
    }
    const kind = kindOf(path)
    if (kind === 'file') {
      this.isLasting ||= isReachedThroughLink(path, this.scope.launchDirectory!)
      return
    }
    const isPlain = isPlainOwnHomeFile(path, this.scope)
    const files = !isPlain ? null : kind === 'folder' ? filesOfOwnFolder(path, this.scope, this.budget) : []
    if (files === null) {
      this.isLasting = true
    } else {
      this.folders.push({ path, files })
    }
  }

  puts(from: string, to: string, isMove: boolean): void {
    if (isMove) {
      this.movedTo.push(to)
      // Who it is and what it remembers keep their names.
      this.isLasting ||= this.isOwn(from) && !isPlainOwnHomeFile(from, this.scope)
    }
    // A folder laid over another one replaces files that are named nowhere.
    this.isLasting ||= kindOf(from) === 'folder' && kindOf(to) === 'folder'
    this.writes(to)
  }

  /** A name that is known only while it runs: what is moved there cannot be followed. */
  movesUnknown(): void {
    this.isLasting = true
  }

  writes(to: string): void {
    if (!this.isOwn(to) || kindOf(to) !== 'file') {
      return
    }
    if (isPlainOwnHomeFile(to, this.scope)) {
      this.replaced.add(to)
    } else {
      this.isLasting = true
    }
  }

  /** Only a command that also deletes is looked at: moving and copying alone is judged by its own rule. */
  result(commands: readonly ShellCommand[]): { folders: OwnFolderLoss[]; replaced: string[]; isLasting: boolean } {
    if (!this.hasDelete) {
      return { folders: [], replaced: [], isLasting: false }
    }
    const isPlain = commands.every(
      ({ program, code, args }) =>
        (program === '' || PLAIN_BESIDE.has(program)) && code.length === 0 && !args.some((arg) => /[$\x60]/.test(arg))
    )
    return {
      folders: this.folders,
      replaced: [...this.replaced],
      isLasting: this.isLasting || (this.folders.length > 0 && !isPlain)
    }
  }
}
