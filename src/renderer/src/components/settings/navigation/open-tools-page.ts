// The one way to "Models & Tools › Tools": the list, one tool's drawer, an online service, or the window for adding.
import { useSyncExternalStore } from 'react'
import type { OnlineProvider } from '@/components/tools-page/online-service-rows'
import { setSharedPelagoHostId } from '@/components/ztc-dashboard/use-pelago-host-selection'
import { ownBotHost } from '@/lib/bot-hosts'
import { showPelagoPlace } from '@/pelago-shell/pelago-page-places'
import { defaultScopeHost } from '@/runtime/hosts/selection/default-creation-host'
import { getRuntimeTargetHostId } from '@/runtime/rpc/targets/runtime-client-target'
import { useAppStore } from '@/store/index'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { openCompanyPage } from './open-company-page'

export type ToolsPageAim = {
  /** The computer the tool is on; this one where nothing is said. */
  target?: RuntimeClientTarget
  /** Opens this tool's drawer. */
  toolId?: string
  /** Opens the drawer of this service, or the window that connects it. */
  online?: OnlineProvider
  /** Opens "Add a tool". */
  add?: boolean
}
type PendingAim = Omit<ToolsPageAim, 'target'> & { hostId: string }

// Kept until the page of that computer has read its list: the page may be opened by the same click.
let pending: PendingAim | null = null
const listeners = new Set<() => void>()

function setPending(next: PendingAim | null): void {
  pending = next
  for (const listener of listeners) {
    listener()
  }
}

export function openToolsPage({ target, toolId, online, add }: ToolsPageAim = {}): void {
  openCompanyPage(() => {
    // Online services belong to the computer chosen in Settings, not to the one last looked at.
    const at = target ?? (online ? defaultScopeHost(useAppStore.getState().settings) : ownBotHost().target)
    const hostId = getRuntimeTargetHostId(at)
    setSharedPelagoHostId(hostId)
    setPending(toolId || online || add ? { hostId, toolId, online, add } : null)
    showPelagoPlace('tools')
  })
}

export function useToolsPageAim(hostId: string): PendingAim | null {
  const aim = useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => pending,
    () => null
  )
  return aim?.hostId === hostId ? aim : null
}

export function consumeToolsPageAim(aim: PendingAim): void {
  if (pending === aim) {
    setPending(null)
  }
}
