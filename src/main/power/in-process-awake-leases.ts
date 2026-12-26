// Plain-Node registry tracking active in-process agent work leases (Pelago Direct turns & SOP Pipelines).
export type InProcessAwakeWorkKind = 'pelago-direct' | 'pelago-pipeline'

export type InProcessAwakeLeaseEntry = {
  leaseKey: string
  kind: InProcessAwakeWorkKind
}

export type InProcessAwakeLeaseEvent = {
  type: 'acquired' | 'released'
  leaseKey: string
  kind: InProcessAwakeWorkKind
}

type InProcessAwakeLeaseListener = (event: InProcessAwakeLeaseEvent) => void

const activeLeases = new Map<string, InProcessAwakeWorkKind>()
const listeners = new Set<InProcessAwakeLeaseListener>()

function emit(event: InProcessAwakeLeaseEvent): void {
  for (const listener of listeners) {
    try {
      listener(event)
    } catch {
      // Observers must never break agent turn or pipeline execution.
    }
  }
}

/** Acquires an in-process awake lease and returns an idempotent release function. */
export function acquireInProcessAwakeLease(
  leaseKey: string,
  kind: InProcessAwakeWorkKind
): () => void {
  activeLeases.set(leaseKey, kind)
  emit({ type: 'acquired', leaseKey, kind })
  let released = false
  return () => {
    if (released) {
      return
    }
    released = true
    if (activeLeases.delete(leaseKey)) {
      emit({ type: 'released', leaseKey, kind })
    }
  }
}

export function listActiveInProcessAwakeLeases(): InProcessAwakeLeaseEntry[] {
  return [...activeLeases.entries()].map(([leaseKey, kind]) => ({ leaseKey, kind }))
}

export function hasActiveInProcessAwakeLease(kind?: InProcessAwakeWorkKind): boolean {
  if (!kind) {
    return activeLeases.size > 0
  }
  for (const value of activeLeases.values()) {
    if (value === kind) {
      return true
    }
  }
  return false
}

export function subscribeInProcessAwakeLeases(listener: InProcessAwakeLeaseListener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function _resetInProcessAwakeLeasesForTests(): void {
  activeLeases.clear()
  listeners.clear()
}
