const LAZY_MODAL_IDS = ['quick-open', 'worktree-palette', 'workspace-cleanup'] as const

export type LazyModalId = (typeof LAZY_MODAL_IDS)[number]

const LAZY_MODAL_ID_SET = new Set<string>(LAZY_MODAL_IDS)

// Only quick pickers safely unmount after close; dialogs with post-close handoffs/toasts remain latched.
const EPHEMERAL_LAZY_MODAL_IDS = new Set<LazyModalId>(['quick-open', 'worktree-palette'])

export function isLazyModalId(value: string): value is LazyModalId {
  return LAZY_MODAL_ID_SET.has(value)
}

export function resolveMountedLazyModalIds(
  activeModal: string,
  mountedIds: ReadonlySet<LazyModalId>
): ReadonlySet<LazyModalId> {
  if (!isLazyModalId(activeModal) || mountedIds.has(activeModal)) {
    return mountedIds
  }
  const next = new Set(mountedIds)
  next.add(activeModal)
  return next
}

export function hasInactiveEphemeralLazyModal(
  activeModal: string,
  mountedIds: ReadonlySet<LazyModalId>
): boolean {
  for (const id of mountedIds) {
    if (EPHEMERAL_LAZY_MODAL_IDS.has(id) && id !== activeModal) {
      return true
    }
  }
  return false
}

export function pruneInactiveEphemeralLazyModalIds(
  activeModal: string,
  mountedIds: ReadonlySet<LazyModalId>
): ReadonlySet<LazyModalId> {
  if (!hasInactiveEphemeralLazyModal(activeModal, mountedIds)) {
    return mountedIds
  }
  const next = new Set<LazyModalId>()
  for (const id of mountedIds) {
    if (!EPHEMERAL_LAZY_MODAL_IDS.has(id) || id === activeModal) {
      next.add(id)
    }
  }
  return next
}
