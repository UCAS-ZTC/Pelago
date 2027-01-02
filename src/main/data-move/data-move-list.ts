// The list of everything a move has to carry, made by walking the old folders. Links are never
// followed: what lies behind them belongs to somebody else or is listed under its own name.
import { lstat, readdir, readlink } from 'node:fs/promises'
import { join } from 'node:path'
import { databasePartOf } from './data-move-database-table'
import {
  innerSettingsFolder,
  isSharedHistory,
  treatmentOf,
  type DataMoveWay
} from './data-move-file-table'
import type { DataMovePlan, DataMoveRoot } from './data-move-plan'
import { putOffForFile } from './data-move-put-off'

export type DataMoveEntry = {
  /** Position of the root in the plan. */
  root: number
  /** Below the old folder, with `/`. */
  path: string
  /** Below the new folder. Differs for the folder of settings inside an employee's folder. */
  to: string
  kind: 'file' | 'folder' | 'link'
  size: number
  mtimeNs: string
  way: Exclude<DataMoveWay, 'left-out'>
  what: string
  /** Target of a link, as written. */
  link?: string
  /** The first name of the same file, when it has several inside this root. */
  sameAs?: string
  /** Another program keeps a second name of this file; the new name is added to the same file. */
  shared?: true
}

export type LeftOutPlace = { root: number; path: string; what: string; size: number; files: number }

export type DataMoveList = {
  entries: DataMoveEntry[]
  leftOut: LeftOutPlace[]
  /** Neither file, folder nor link, for example a socket. */
  notCopied: { root: number; path: string }[]
  /** Files with a second name somewhere else that become files of their own. */
  separated: { root: number; path: string }[]
}

export type DataMoveListOptions = {
  /** Places that come back by themselves stay behind when the disk is too small. */
  withoutDownloads?: boolean
  onProgress?: (files: number) => void
  /** Throws to stop. Called between folders. */
  check?: () => Promise<void> | void
}

const SQLITE_COMPANION = 'page lists of databases, are built again'

class RootWalk {
  private readonly firstNames = new Map<string, { path: string; names: string[]; links: number }>()
  private readonly renamed = new Map<string, boolean>()

  constructor(
    private readonly root: DataMoveRoot,
    private readonly index: number,
    private readonly direction: DataMovePlan['direction'],
    private readonly list: DataMoveList,
    private readonly options: DataMoveListOptions
  ) {}

  async walk(): Promise<void> {
    if (!(await lstat(this.root.from).catch(() => null))) {
      // Only one of the two folders was ever used. The other one begins empty.
      return
    }
    await this.folder('')
    for (const { path, names, links } of this.firstNames.values()) {
      if (links > names.length && !isSharedHistory(this.root.roles, path)) {
        this.list.separated.push({ root: this.index, path })
      }
    }
  }

  private leftOut(path: string, what: string, size: number, files: number): void {
    const place = this.list.leftOut.find(
      (row) => row.root === this.index && row.what === what && row.path === path
    )
    if (place) {
      place.size += size
      place.files += files
    } else {
      this.list.leftOut.push({ root: this.index, path, what, size, files })
    }
  }

  /** `.orca` of an employee becomes `.pelago`, unless the employee already has both. */
  private async target(path: string): Promise<string> {
    const inner = innerSettingsFolder(path)
    const wanted = this.direction === 'new' ? 'pelago' : 'orca'
    if (!inner || inner.name === wanted) {
      return path
    }
    let free = this.renamed.get(inner.parent)
    if (free === undefined) {
      free = await lstat(join(this.root.from, inner.parent, `.${wanted}`)).then(
        () => false,
        () => true
      )
      this.renamed.set(inner.parent, free)
    }
    const old = `${inner.parent}.${inner.name}`
    return free ? `${inner.parent}.${wanted}${path.slice(old.length)}` : path
  }

  private async folder(folder: string): Promise<void> {
    await this.options.check?.()
    const absolute = folder ? join(this.root.from, folder) : this.root.from
    const names = await readdir(absolute).catch((error: unknown) => {
      throw putOffForFile(error, absolute)
    })
    names.sort()
    const present = new Set(names)
    for (const name of names) {
      const path = folder ? `${folder}/${name}` : name
      await this.entry(path, name, present)
    }
  }

  private async entry(path: string, name: string, siblings: ReadonlySet<string>): Promise<void> {
    const absolute = join(this.root.from, path)
    const stats = await lstat(absolute, { bigint: true }).catch((error: unknown) => {
      throw putOffForFile(error, absolute)
    })
    const treatment = treatmentOf(this.root.roles, path)
    const isFolder = stats.isDirectory()
    const stays =
      treatment.way === 'left-out' || (treatment.downloadable && this.options.withoutDownloads)
    if (stays) {
      const held = isFolder ? await folderSize(absolute) : { size: Number(stats.size), files: 1 }
      this.leftOut(path, treatment.what, held.size, held.files)
      return
    }
    const common = {
      root: this.index,
      path,
      to: await this.target(path),
      mtimeNs: String(stats.mtimeNs),
      what: treatment.what
    }
    if (isFolder) {
      this.list.entries.push({ ...common, kind: 'folder', size: 0, way: 'copy' })
      await this.folder(path)
      return
    }
    if (stats.isSymbolicLink()) {
      const link = await readlink(absolute).catch((error: unknown) => {
        throw putOffForFile(error, absolute)
      })
      this.list.entries.push({ ...common, kind: 'link', size: 0, way: 'copy', link })
      return
    }
    if (!stats.isFile()) {
      this.list.notCopied.push({ root: this.index, path })
      return
    }
    const part = databasePartOf(name)
    if (part && siblings.has(part.database)) {
      if (part.part === 'shm') {
        this.leftOut(path, SQLITE_COMPANION, Number(stats.size), 1)
        return
      }
      const parent = path.slice(0, path.length - name.length)
      const main = treatmentOf(this.root.roles, parent + part.database)
      common.what = main.what
      this.list.entries.push({
        ...common,
        kind: 'file',
        size: Number(stats.size),
        way: main.way === 'database' ? 'database' : 'copy'
      })
      return
    }
    const entry: DataMoveEntry = {
      ...common,
      kind: 'file',
      size: Number(stats.size),
      way: treatment.way === 'left-out' ? 'copy' : treatment.way
    }
    if (stats.nlink > 1n && entry.way === 'copy') {
      this.severalNames(entry, `${stats.dev}:${stats.ino}`, Number(stats.nlink))
    }
    this.list.entries.push(entry)
    if (this.list.entries.length % 500 === 0) {
      this.options.onProgress?.(this.list.entries.length)
    }
  }

  private severalNames(entry: DataMoveEntry, file: string, links: number): void {
    if (isSharedHistory(this.root.roles, entry.path)) {
      entry.shared = true
      return
    }
    const first = this.firstNames.get(file)
    if (!first) {
      this.firstNames.set(file, { path: entry.path, names: [entry.path], links })
      return
    }
    first.names.push(entry.path)
    entry.sameAs = first.path
  }
}

async function folderSize(folder: string): Promise<{ size: number; files: number }> {
  let size = 0
  let files = 0
  const waiting = [folder]
  while (waiting.length > 0) {
    const next = waiting.pop()!
    for (const entry of await readdir(next, { withFileTypes: true }).catch(() => [])) {
      const path = join(next, entry.name)
      if (entry.isDirectory()) {
        waiting.push(path)
      } else if (entry.isFile()) {
        files += 1
        size += await lstat(path).then(
          (stats) => stats.size,
          () => 0
        )
      }
    }
  }
  return { size, files }
}

/** Parents come before their content; the order is the same on every run. */
export async function listDataMove(
  plan: DataMovePlan,
  options: DataMoveListOptions = {}
): Promise<DataMoveList> {
  const list: DataMoveList = { entries: [], leftOut: [], notCopied: [], separated: [] }
  for (const [index, root] of plan.roots.entries()) {
    await new RootWalk(root, index, plan.direction, list, options).walk()
  }
  return list
}

export const entryKey = (entry: Pick<DataMoveEntry, 'root' | 'path'>): string =>
  `${entry.root}:${entry.path}`

export const sourceOf = (plan: DataMovePlan, entry: DataMoveEntry): string =>
  join(plan.roots[entry.root].from, entry.path)

export const stagedPathOf = (
  plan: DataMovePlan,
  entry: Pick<DataMoveEntry, 'root' | 'to'>
): string => join(plan.roots[entry.root].stage, entry.to)
