// Zero-dependency per-worktree active-file MRU stack for Engineering Mode dedicated editor Ctrl+Tab switching.
const MAX_MRU_ENTRIES = 32
const dedicatedEditorMruByWorktree = new Map<string, string[]>()

/** Records an active-file visit for Engineering Mode dedicated editor Ctrl+Tab MRU toggling. */
export function recordPelagoIdeDedicatedEditorFileVisit(
  worktreeId: string | null | undefined,
  fileId: string,
  previousFileId?: string | null
): void {
  if (!worktreeId || !fileId) {
    return
  }
  const existing = dedicatedEditorMruByWorktree.get(worktreeId) ?? []
  const next: string[] = [fileId]
  if (previousFileId && previousFileId !== fileId) {
    next.push(previousFileId)
  }
  for (const candidate of existing) {
    if (candidate !== fileId && candidate !== previousFileId && next.length < MAX_MRU_ENTRIES) {
      next.push(candidate)
    }
  }
  dedicatedEditorMruByWorktree.set(worktreeId, next)
}

export function getPelagoIdeDedicatedEditorMru(worktreeId: string): readonly string[] {
  return dedicatedEditorMruByWorktree.get(worktreeId) ?? []
}
