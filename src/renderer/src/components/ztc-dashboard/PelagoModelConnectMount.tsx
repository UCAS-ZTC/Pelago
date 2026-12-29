// App-level mount for the direct "Connect a model" dialog so callers stay on their current screen after connecting.
import { useEffect, useMemo, useState } from 'react'
import { useLatchedOpen } from '@/app-shell/root-surfaces/use-latched-open'
import { useModelFabricProviders } from '@/components/bots/use-model-fabric-providers'
import type { ZtcSharedRuntimeTarget } from '@/components/settings/bots/ztc-shared/ztc-shared-bot-client'
import {
  PELAGO_OPEN_MODEL_CONNECT_EVENT,
  type PelagoOpenModelConnectDetail
} from '@/components/settings/navigation/open-model-connect-dialog'
import { botHostTarget } from '@/lib/bot-hosts'
import { emitBotsChangedWindowEvent } from '@/lib/bots-changed-window-event'
import { getRuntimeTargetHostId } from '@/runtime/rpc/targets/runtime-client-target'
import { PelagoWelcomeModelConnect } from './PelagoWelcomeModelConnect'
import { useSelectedPelagoHostId } from './use-pelago-host-selection'

function PelagoModelConnectHost({
  open,
  requestedTarget,
  onOpenChange
}: {
  open: boolean
  requestedTarget?: ZtcSharedRuntimeTarget
  onOpenChange: (next: boolean) => void
}): React.JSX.Element {
  const selectedHostId = useSelectedPelagoHostId()
  const resolvedTarget = useMemo<ZtcSharedRuntimeTarget>(
    () => requestedTarget ?? botHostTarget(selectedHostId),
    [requestedTarget, selectedHostId]
  )
  const resolvedHostId = getRuntimeTargetHostId(resolvedTarget)
  const { providers, reload } = useModelFabricProviders({
    hostId: resolvedHostId,
    target: resolvedTarget,
    enabled: open
  })
  const existingIds = useMemo(() => new Set(providers.map((p) => p.id)), [providers])

  return (
    <PelagoWelcomeModelConnect
      open={open}
      onOpenChange={onOpenChange}
      existingIds={existingIds}
      target={resolvedTarget}
      onChanged={() => {
        reload()
        emitBotsChangedWindowEvent(resolvedHostId, { kinds: ['settings'] })
      }}
    />
  )
}

export function PelagoModelConnectMount(): React.JSX.Element | null {
  const [state, setState] = useState<{ open: boolean; target?: ZtcSharedRuntimeTarget }>({
    open: false
  })
  const hasOpened = useLatchedOpen(state.open)

  useEffect(() => {
    const onOpen = (event: Event): void => {
      const detail = (event as CustomEvent<PelagoOpenModelConnectDetail | undefined>).detail
      setState({ open: true, target: detail?.target })
    }
    window.addEventListener(PELAGO_OPEN_MODEL_CONNECT_EVENT, onOpen)
    return () => window.removeEventListener(PELAGO_OPEN_MODEL_CONNECT_EVENT, onOpen)
  }, [])

  if (!hasOpened) {
    return null
  }
  return (
    <PelagoModelConnectHost
      open={state.open}
      requestedTarget={state.target}
      onOpenChange={(next) => {
        if (!next) {
          setState((prev) => (prev.open ? { ...prev, open: false } : prev))
        }
      }}
    />
  )
}
