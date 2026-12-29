// Shared registry of finished-task unified tab IDs currently folded out of each group's top tab strip.
// Published by TabBar (`useTabBarFinishedTaskFolding`) so close-scope commands, keyboard navigation,
// context menus, and drag-and-drop all see the exact same visible-tab set without recomputing it.

const EMPTY_FOLDED_TAB_IDS: ReadonlySet<string> = new Set()

type RegistryEntry = {
  owner: symbol
  foldedIds: ReadonlySet<string>
}

const foldedTabIdsByGroupKey = new Map<string, RegistryEntry>()

function groupKey(worktreeId: string, groupId: string): string {
  return `${worktreeId}\u0000${groupId}`
}

/** Publishes the exact folded unified tab IDs computed by a mounted TabBar for `(worktreeId, groupId)`. */
export function publishFoldedFinishedTaskTabIds(
  worktreeId: string,
  groupId: string,
  owner: symbol,
  foldedIds: ReadonlySet<string>
): void {
  const key = groupKey(worktreeId, groupId)
  if (foldedIds.size === 0) {
    const existing = foldedTabIdsByGroupKey.get(key)
    if (existing && existing.owner === owner) {
      foldedTabIdsByGroupKey.delete(key)
    }
    return
  }
  foldedTabIdsByGroupKey.set(key, { owner, foldedIds })
}

/** Clears the published folded tab IDs on TabBar unmount unless a newer mount already took ownership. */
export function clearFoldedFinishedTaskTabIds(
  worktreeId: string,
  groupId: string,
  owner: symbol
): void {
  const key = groupKey(worktreeId, groupId)
  const existing = foldedTabIdsByGroupKey.get(key)
  if (existing && existing.owner === owner) {
    foldedTabIdsByGroupKey.delete(key)
  }
}

/** Returns the unified tab IDs currently folded out of `(worktreeId, groupId)`'s top tab bar. */
export function getFoldedFinishedTaskTabIds(
  worktreeId: string,
  groupId: string
): ReadonlySet<string> {
  if (foldedTabIdsByGroupKey.size === 0) {
    return EMPTY_FOLDED_TAB_IDS
  }
  return foldedTabIdsByGroupKey.get(groupKey(worktreeId, groupId))?.foldedIds ?? EMPTY_FOLDED_TAB_IDS
}

/** Test-only helper to seed folded unified tab IDs directly when a test does not mount TabBar. */
export function setFoldedFinishedTaskTabIdsForTests(
  worktreeId: string,
  groupId: string,
  foldedIds: Iterable<string>
): () => void {
  const owner = Symbol('test-folded-finished-tasks')
  publishFoldedFinishedTaskTabIds(worktreeId, groupId, owner, new Set(foldedIds))
  return () => clearFoldedFinishedTaskTabIds(worktreeId, groupId, owner)
}

/** Test-only cleanup helper. */
export function clearAllFoldedFinishedTaskTabIdsForTests(): void {
  foldedTabIdsByGroupKey.clear()
}
