// Settings, memory and records: copied with every path into the old folders turned into the new one.
// Always made from the original, never from an earlier copy, so it can be repeated after any stop.
import { lstat, readFile, rename } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { salvageLineHash } from '../bots/bot-memory-salvage'
import { storageSegmentForKey } from '../filesystem/folder-snapshot/folder-snapshot-types'
import { hashWorktreeId } from '../pty/history/terminal-history-id'
import { skillInstallStateKey } from '../skills/transaction-state/skill-install-provenance'
import { copyContentChecked, keepTimesAndRights, type DataMoveCopyDeps } from './data-move-copy'
import { replaceFileText } from './data-move-disk'
import { toolKeysFileOf, type DataMoveKeys } from './data-move-keys'
import { entryKey, sourceOf, stagedPathOf, type DataMoveEntry } from './data-move-list'
import { DataMovePutOff, isMissingFile, putOffForFile } from './data-move-put-off'

export type MovedTexts = {
  changedFiles: number
  toolKeys: { sealed: number; unopened: number; files: number; unassigned: number; noKey: boolean }
  /** Not text in UTF-8, so nothing in it was changed. */
  notText: string[]
}

/** Workspaces whose key holds a path: some folders are named by a hash of that key. */
export type ChangedWorkspaceKeys = Map<string, string>

const WORKSPACE_KEY_RE = /^[^\s:\\/]+::\S/

export const noteWorkspaceKey =
  (keys: ChangedWorkspaceKeys) =>
  (before: string, after: string): void => {
    if (WORKSPACE_KEY_RE.test(before) && before.length < 4096) {
      keys.set(before, after)
    }
  }

export async function moveTexts(
  deps: DataMoveCopyDeps,
  keys: DataMoveKeys,
  workspaces: ChangedWorkspaceKeys
): Promise<MovedTexts> {
  const moved: MovedTexts = {
    changedFiles: 0,
    toolKeys: { sealed: 0, unopened: 0, files: 0, unassigned: 0, noKey: false },
    notText: []
  }
  const owners = ownersOfToolKeys(deps)
  for (const entry of deps.list.entries) {
    if (entry.way !== 'text' && entry.way !== 'tool-keys') {
      continue
    }
    await deps.control.check()
    const before = await copyOriginal(deps, entry)
    if (before === null) {
      continue
    }
    if (entry.way === 'tool-keys') {
      await moveToolKeys(deps, entry, before, owners, keys, moved.toolKeys)
    } else if (!before.isText) {
      moved.notText.push(sourceOf(deps.plan, entry))
    } else {
      moved.changedFiles += await moveText(deps, entry, before.text)
    }
  }
  await renameWorkspaceFolders(deps, workspaces)
  await deps.journal.flush()
  return moved
}

type Original = { text: string; isText: boolean }

/** Null when the file is gone; the next comparison sees it. */
async function copyOriginal(
  deps: DataMoveCopyDeps,
  entry: DataMoveEntry
): Promise<Original | null> {
  const source = sourceOf(deps.plan, entry)
  const target = stagedPathOf(deps.plan, entry)
  try {
    const copied = await copyContentChecked(deps.disk, source, target)
    await keepTimesAndRights(source, target)
    const after = await lstat(source, { bigint: true })
    if (String(after.mtimeNs) === entry.mtimeNs && copied.bytes === entry.size) {
      deps.journal.copied({
        key: entryKey(entry),
        to: entry.to,
        size: entry.size,
        mtimeNs: entry.mtimeNs,
        hash: copied.hash,
        copySize: -1,
        copyMtimeNs: ''
      })
    } else {
      deps.journal.forget(entryKey(entry))
    }
    const content = copied.small ?? (await readFile(target))
    const text = content.toString('utf8')
    return { text, isText: Buffer.from(text, 'utf8').equals(content) }
  } catch (error) {
    if (isMissingFile(error) || (error instanceof DataMovePutOff && isMissingFile(error.cause))) {
      deps.journal.forget(entryKey(entry))
      return null
    }
    throw putOffForFile(error, source)
  }
}

/**
 * Lines taken out of a memory are kept under a hash of their words. With a new path in it a line has
 * other words, and its own hash would no longer lead to it.
 */
function withNewLineHashes(before: string, after: string): string {
  try {
    const old = JSON.parse(before) as SalvageFile
    const moved = JSON.parse(after) as SalvageFile
    for (const [bot, { sources }] of Object.entries(old.bots)) {
      const now = moved.bots[bot].sources
      moved.bots[bot].sources = Object.fromEntries(
        Object.entries(sources).map(([hash, source]) => {
          const line = now[hash]
          const isOwnHash = salvageLineHash(source.month, source.line) === hash
          return [isOwnHash ? salvageLineHash(line.month, line.line) : hash, line]
        })
      )
    }
    return JSON.stringify(moved)
  } catch {
    // Not the file it should be; its reader says so, as before the move.
    return after
  }
}

type SalvageFile = {
  bots: Record<string, { sources: Record<string, { month: string; line: string }> }>
}

async function moveText(
  deps: DataMoveCopyDeps,
  entry: DataMoveEntry,
  before: string
): Promise<number> {
  const changed = deps.paths.text(before)
  if (changed === before) {
    return 0
  }
  const after =
    entry.path === 'bot-memory-salvage.json' ? withNewLineHashes(before, changed) : changed
  const source = sourceOf(deps.plan, entry)
  const target = stagedPathOf(deps.plan, entry)
  await replaceFileText(target, after)
  await keepTimesAndRights(source, target)
  const renamed = nameOfSkillRecord(entry, before, after)
  if (renamed) {
    await rename(target, join(dirname(target), renamed))
  }
  return 1
}

/** Records of installed skills are named by a hash of the folder they speak of. */
function nameOfSkillRecord(entry: DataMoveEntry, before: string, after: string): string | null {
  if (!entry.path.startsWith('skill-installs/')) {
    return null
  }
  const [old, moved] = [before, after].map((text) => {
    try {
      const record: unknown = JSON.parse(text)
      return typeof record === 'object' &&
        record !== null &&
        'canonicalPath' in record &&
        typeof record.canonicalPath === 'string'
        ? `${skillInstallStateKey(record.canonicalPath)}.json`
        : null
    } catch {
      return null
    }
  })
  return old === basename(entry.path) && moved !== old ? moved : null
}

/** File name of the keys → the folder they are sealed for, as the data names it. */
function ownersOfToolKeys({ plan, list }: DataMoveCopyDeps): Map<string, string> {
  const folders = list.entries.flatMap((entry) => {
    const root = plan.roots[entry.root]
    const named = root.name === 'home' ? plan.named.home : plan.named.data
    return entry.kind === 'folder' && named && /^(?:bots\/[^/]+|mcp-servers)$/.test(entry.path)
      ? [join(named, entry.path)]
      : []
  })
  return new Map(folders.map((folder) => [toolKeysFileOf(folder), folder]))
}

async function moveToolKeys(
  deps: DataMoveCopyDeps,
  entry: DataMoveEntry,
  before: Original,
  owners: ReadonlyMap<string, string>,
  keys: DataMoveKeys,
  result: MovedTexts['toolKeys']
): Promise<void> {
  result.files += 1
  const owner = owners.get(basename(entry.path))
  if (!owner) {
    // Of an employee who is gone. Kept as it is.
    result.unassigned += 1
    return
  }
  const folder = deps.paths.path(owner)
  const resealed = await keys.reseal(owner, folder, before.text)
  if (!resealed) {
    result.noKey = true
    return
  }
  result.sealed += resealed.sealed
  result.unopened += resealed.unopened
  const target = stagedPathOf(deps.plan, entry)
  await replaceFileText(target, resealed.text)
  await rename(target, join(dirname(target), toolKeysFileOf(folder)))
}

/** Histories of terminals and snapshots for undo lie under a hash of the workspace's key. */
async function renameWorkspaceFolders(
  deps: DataMoveCopyDeps,
  workspaces: ChangedWorkspaceKeys
): Promise<void> {
  const folders = deps.list.entries.filter((entry) => entry.kind === 'folder')
  for (const [before, after] of workspaces) {
    for (const [old, moved] of [
      [hashWorktreeId(before), hashWorktreeId(after)],
      // Snapshots add the computer in front of the key.
      [storageSegmentForKey(`local:${before}`), storageSegmentForKey(`local:${after}`)]
    ]) {
      for (const folder of folders) {
        const parent = folder.path.slice(0, -old.length)
        if (
          folder.path.endsWith(`/${old}`) &&
          /^(?:terminal-history[^/]*(?:\/[^/]+)?|folder-snapshots)\/$/.test(parent)
        ) {
          const target = stagedPathOf(deps.plan, folder)
          await rename(target, join(dirname(target), moved)).catch((error: unknown) => {
            if (!isMissingFile(error)) {
              throw error
            }
          })
        }
      }
    }
  }
}
