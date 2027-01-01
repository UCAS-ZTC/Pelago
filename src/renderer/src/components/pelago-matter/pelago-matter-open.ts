// The one window of a matter: any row or card of a task, sheet, question, file or run asks for it here.
import { useSyncExternalStore } from 'react'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { PelagoMatterRef } from '../../../../shared/ztc-bots/pelago-matter-contract'

export type OpenedMatter = {
  hostId: ExecutionHostId
  ref: PelagoMatterRef
  /** What the click does where no matter stands behind the row, or the host is older and has no such page. */
  otherwise?: () => void
}

let opened: OpenedMatter | null = null
const listeners = new Set<() => void>()

function show(next: OpenedMatter | null): void {
  opened = next
  listeners.forEach((listener) => listener())
}

/** In a window that has no place for the page, as one with a chat alone, the click does what it did before. */
export function openPelagoMatter(matter: OpenedMatter): void {
  if (listeners.size > 0) {
    show(matter)
  } else {
    matter.otherwise?.()
  }
}
export const closePelagoMatter = (): void => show(null)

export function useOpenedPelagoMatter(): OpenedMatter | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => opened,
    () => null
  )
}
