// Links of the old folders, made new. A link into the old folders leads into the new ones; every other
// link keeps its target. Nothing behind a link is read or copied.
import { lstat, readlink, rm, stat } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import type { DataMoveDisk } from './data-move-disk'
import { sourceOf, stagedPathOf, type DataMoveEntry } from './data-move-list'
import type { DataMovePathMap } from './data-move-path-map'
import type { DataMovePlan } from './data-move-plan'

/** Null when `path` is not below `folder`. */
export function pathBelow(folder: string, path: string): string | null {
  const below = relative(folder, path)
  return below === '..' || below.startsWith(`..${sep}`) || isAbsolute(below) ? null : below
}

/** Where the new link points. */
export function movedLinkTarget(
  plan: DataMovePlan,
  entry: DataMoveEntry,
  paths: DataMovePathMap
): string {
  const link = entry.link ?? ''
  const root = plan.roots[entry.root]
  const source = sourceOf(plan, entry)
  const absolute = resolve(dirname(source), link)
  if (!isAbsolute(link)) {
    if (pathBelow(root.from, absolute) !== null) {
      return link
    }
    if (dirname(root.from) === dirname(root.to) && mapped(plan, absolute, paths) === absolute) {
      return link
    }
  }
  return mapped(plan, absolute, paths)
}

function mapped(plan: DataMovePlan, absolute: string, paths: DataMovePathMap): string {
  for (const root of plan.roots) {
    const below = pathBelow(root.from, absolute)
    const named = root.name === 'home' ? plan.named.home : plan.named.data
    if (below !== null && named) {
      return paths.path(below ? join(named, below) : named)
    }
  }
  return paths.path(absolute)
}

/** False when the system does not allow the link; the report names it. */
export async function makeMovedLink(
  plan: DataMovePlan,
  entry: DataMoveEntry,
  disk: DataMoveDisk,
  paths: DataMovePathMap
): Promise<boolean> {
  const target = movedLinkTarget(plan, entry, paths)
  const path = stagedPathOf(plan, entry)
  if ((await readlink(path).catch(() => null)) === target) {
    return true
  }
  await rm(path, { force: true })
  // The new target does not exist yet, so the old link says whether it is a folder.
  const behind = await stat(sourceOf(plan, entry)).catch(() => null)
  const isFile = behind !== null && !behind.isDirectory()
  try {
    await disk.makeLink(target, path, isFile ? 'file' : isAbsolute(target) ? 'junction' : 'dir')
    return true
  } catch {
    if (!isFile) {
      return false
    }
  }
  // Windows lets only some users link to a file. A second name of the same file needs no permission.
  const original = await lstat(target).catch(() => null)
  return original?.isFile()
    ? disk.hardLink(target, path).then(
        () => true,
        () => false
      )
    : false
}
