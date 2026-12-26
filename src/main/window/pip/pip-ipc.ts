// Strict least-privilege IPC registration for the Cross-Platform Non-Stealing PiP Monitor Stack.
import { ipcMain } from 'electron'
import type { NativeSettingsProjection } from '../../core-desktop/native-settings-projection'
import {
  classifyTrustedIpcSender,
  createTrustedIpcRegistrar,
  type TrustedIpcSenderEvent
} from '../../ipc/renderer-requests/main-renderer-sender-trust'
import {
  PIP_CHANNELS,
  type PipActionResult,
  type PipMonitorUpsertInput
} from '../../../shared/window-surfaces/pip-monitor-types'
import { assertPipMonitorIpcSender } from './pip-ipc-trust'
import {
  bindPipMonitorStore,
  disposeAllPipMonitors,
  getPipMonitorSnapshot,
  listPipMonitors,
  removePipMonitor,
  triggerPipEmergencyStop,
  triggerPipTakeover,
  upsertPipMonitor
} from './pip-window-stack'

function resolveAuthorizedMonitorId(
  event: TrustedIpcSenderEvent,
  channel: string,
  requestedId: unknown
): string {
  const normalizedId = typeof requestedId === 'string' ? requestedId.trim() : ''
  // Main window may act on any active PiP monitor; a PiP window may act ONLY on its own bound monitorId.
  if (classifyTrustedIpcSender(event, 'main-only')) {
    if (!normalizedId) {
      throw new Error(`Missing monitorId for ${channel}.`)
    }
    return normalizedId
  }
  return assertPipMonitorIpcSender(event, channel, normalizedId || undefined)
}

export function registerPipMonitorHandlers(nativeSettings: NativeSettingsProjection): void {
  bindPipMonitorStore(nativeSettings)
  const trustedIpc = createTrustedIpcRegistrar(ipcMain)

  // Main-window only management channels.
  trustedIpc.handle(PIP_CHANNELS.list, 'main-only', () => listPipMonitors())

  trustedIpc.handle(
    PIP_CHANNELS.upsert,
    'main-only',
    (_event, input: PipMonitorUpsertInput) => {
      if (!input || typeof input.id !== 'string' || typeof input.title !== 'string') {
        return null
      }
      return upsertPipMonitor(input)
    }
  )

  trustedIpc.handle(PIP_CHANNELS.remove, 'main-only', (_event, id: string) =>
    typeof id === 'string' ? removePipMonitor(id) : false
  )

  trustedIpc.handle(PIP_CHANNELS.disposeAll, 'main-only', () => {
    disposeAllPipMonitors()
  })

  // PiP-window minimal least-privilege channels (also callable by main window for coordinated controls).
  trustedIpc.handle(PIP_CHANNELS.getSnapshot, 'guest-explicit', (event, id?: string) => {
    const authorizedId = resolveAuthorizedMonitorId(
      event as TrustedIpcSenderEvent,
      PIP_CHANNELS.getSnapshot,
      id
    )
    return getPipMonitorSnapshot(authorizedId)
  })

  trustedIpc.handle(
    PIP_CHANNELS.emergencyStop,
    'guest-explicit',
    async (event, id?: string): Promise<PipActionResult> => {
      const authorizedId = resolveAuthorizedMonitorId(
        event as TrustedIpcSenderEvent,
        PIP_CHANNELS.emergencyStop,
        id
      )
      return triggerPipEmergencyStop(authorizedId)
    }
  )

  trustedIpc.handle(
    PIP_CHANNELS.takeover,
    'guest-explicit',
    async (event, id?: string): Promise<PipActionResult> => {
      const authorizedId = resolveAuthorizedMonitorId(
        event as TrustedIpcSenderEvent,
        PIP_CHANNELS.takeover,
        id
      )
      return triggerPipTakeover(authorizedId)
    }
  )

  trustedIpc.handle(
    PIP_CHANNELS.dismiss,
    'guest-explicit',
    (event, id?: string): PipActionResult => {
      const authorizedId = resolveAuthorizedMonitorId(
        event as TrustedIpcSenderEvent,
        PIP_CHANNELS.dismiss,
        id
      )
      const removed = removePipMonitor(authorizedId)
      return {
        ok: removed,
        id: authorizedId,
        action: 'dismiss',
        ...(removed ? {} : { reason: 'not-found' })
      }
    }
  )
}
