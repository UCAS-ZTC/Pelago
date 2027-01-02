// The old folders against the list the copy was made from. Before the switch any difference goes back
// into the copy; after it, a difference means somebody still works in the old folder.
import {
  sourceOf,
  listDataMove,
  entryKey,
  type DataMoveEntry,
  type DataMoveList
} from './data-move-list'
import type { DataMovePlan } from './data-move-plan'
import type { DataMoveDisk } from './data-move-disk'
import { isMissingFile, putOffForFile } from './data-move-put-off'

export type DataMoveChange = {
  path: string
  kind: 'new' | 'changed' | 'gone'
}

const sameThing = (before: DataMoveEntry, now: DataMoveEntry): boolean =>
  before.kind === now.kind && before.link === now.link && before.to === now.to

/** `hashes` are the ones noted while copying. A file with a new time and the same content is unchanged. */
export async function changesSince(
  plan: DataMovePlan,
  before: DataMoveList,
  hashes: (key: string) => string | null,
  disk: Pick<DataMoveDisk, 'hashOf'>,
  options: {
    withoutDownloads?: boolean
    check?: () => Promise<void>
    /** Histories shared with other programs go on changing in the old folder. */
    ignoreShared?: boolean
  } = {}
): Promise<DataMoveChange[]> {
  const now = await listDataMove(plan, options)
  const known = new Map(before.entries.map((entry) => [entryKey(entry), entry]))
  const changes: DataMoveChange[] = []
  for (const entry of now.entries) {
    const key = entryKey(entry)
    const was = known.get(key)
    known.delete(key)
    if (options.ignoreShared && (entry.shared || was?.shared)) {
      continue
    }
    const path = sourceOf(plan, entry)
    if (!was) {
      changes.push({ path, kind: 'new' })
    } else if (!sameThing(was, entry)) {
      changes.push({ path, kind: 'changed' })
    } else if (entry.kind === 'file') {
      // A file that is no longer noted as done was written while it was read. A second name inside
      // the folder has no note of its own; the first name speaks for it.
      const hash = was.sameAs && was.sameAs === entry.sameAs ? '' : hashes(key)
      const untouched = was.size === entry.size && was.mtimeNs === entry.mtimeNs
      if (hash === null || (!untouched && !(await hasHash(disk, path, was, entry, hash)))) {
        changes.push({ path, kind: 'changed' })
      }
    }
  }
  for (const entry of known.values()) {
    if (!(options.ignoreShared && entry.shared)) {
      changes.push({ path: sourceOf(plan, entry), kind: 'gone' })
    }
  }
  return changes
}

async function hasHash(
  disk: Pick<DataMoveDisk, 'hashOf'>,
  path: string,
  was: DataMoveEntry,
  now: DataMoveEntry,
  hash: string
): Promise<boolean> {
  if (was.size !== now.size || (hash === '' && !now.shared && !now.sameAs)) {
    return false
  }
  // Another name of one file has the same content by itself.
  if (hash === '') {
    return true
  }
  try {
    return (await disk.hashOf(path)) === hash
  } catch (error) {
    if (isMissingFile(error)) {
      return false
    }
    throw putOffForFile(error, path)
  }
}
