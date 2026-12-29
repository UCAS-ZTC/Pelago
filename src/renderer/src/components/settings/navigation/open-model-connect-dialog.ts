// Global event trigger opening the lightweight "Connect a model" modal without leaving the current page.
import type { ZtcSharedRuntimeTarget } from '@/components/settings/bots/ztc-shared/ztc-shared-bot-client'

export const PELAGO_OPEN_MODEL_CONNECT_EVENT = 'pelago:open-model-connect'

export type PelagoOpenModelConnectDetail = {
  target?: ZtcSharedRuntimeTarget
}

export function openPelagoModelConnectDialog(target?: ZtcSharedRuntimeTarget): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent<PelagoOpenModelConnectDetail>(PELAGO_OPEN_MODEL_CONNECT_EVENT, {
        detail: { target }
      })
    )
  }
}
