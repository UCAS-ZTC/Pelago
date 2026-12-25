// Protection status probe (OS keychain vs session-only) and cross-window BroadcastChannel sync for drafts.
import { toast } from 'sonner'
import { create } from 'zustand'
import { translate } from '@/i18n/i18n'
import { createNonSecureContextUuid } from '../../../../shared/identifiers/non-secure-context-uuid'
import type { DraftProtectionMode } from './draft-scope-key'

const BROADCAST_CHANNEL_NAME = 'pelago-drafts'

export type DraftBroadcastMessage = {
  key: string
  action: 'set' | 'delete'
  rev: number
  senderId: string
  savedAt?: number
  payloadDigest?: string
}

export type DraftBroadcastMeta = {
  savedAt?: number
  payloadDigest?: string
}

type ProtectionStoreState = {
  mode: DraftProtectionMode
  probed: boolean
}

function isSyncSessionOnlyEnv(): boolean {
  if (typeof window === 'undefined') {
    return true
  }
  const settings = window.api?.settings
  if (!settings) {
    return true
  }
  return (
    typeof settings.getDraftProtectionStatus !== 'function' &&
    typeof settings.protectSharedDraft !== 'function'
  )
}

const useProtectionStore = create<ProtectionStoreState>(() => ({
  mode: isSyncSessionOnlyEnv() ? 'session-only' : 'os',
  probed: isSyncSessionOnlyEnv()
}))

let protectionProbePromise: Promise<DraftProtectionMode> | null = null

export function getDraftProtectionMode(): Promise<DraftProtectionMode> {
  if (protectionProbePromise) {
    return protectionProbePromise
  }
  protectionProbePromise = (async (): Promise<DraftProtectionMode> => {
    if (isSyncSessionOnlyEnv()) {
      useProtectionStore.setState({ mode: 'session-only', probed: true })
      return 'session-only'
    }
    const settings = window.api?.settings
    let mode: DraftProtectionMode = 'session-only'
    if (typeof settings?.getDraftProtectionStatus === 'function') {
      try {
        mode = (await settings.getDraftProtectionStatus()) === 'os' ? 'os' : 'session-only'
      } catch {
        mode = 'session-only'
      }
    } else if (typeof settings?.protectSharedDraft === 'function') {
      mode = 'os'
    }
    useProtectionStore.setState({ mode, probed: true })
    return mode
  })()
  return protectionProbePromise
}

export function refreshDraftProtectionMode(): Promise<DraftProtectionMode> {
  protectionProbePromise = null
  return getDraftProtectionMode()
}

export function useDraftProtectionMode(): DraftProtectionMode {
  const mode = useProtectionStore((state) => state.mode)
  const probed = useProtectionStore((state) => state.probed)
  if (!probed && !protectionProbePromise) {
    void getDraftProtectionMode()
  }
  return mode
}

export function warnDraftStorageFailure(): void {
  toast.error(
    translate(
      'ztc.shared.draftStorageFailed',
      'Draft recovery storage is unavailable. Save your edits before closing.'
    ),
    { id: 'pelago-shared-draft-storage' }
  )
}

export async function protectDraftBlob(
  mode: 'seal' | 'open',
  id: string,
  value: string
): Promise<string> {
  const result = await window.api?.settings?.protectSharedDraft?.(mode, id, value)
  if (!result) {
    throw new Error('Draft protection unavailable')
  }
  return result
}

const senderId = createNonSecureContextUuid()
const broadcastListeners = new Set<(message: DraftBroadcastMessage) => void>()
const revByKey = new Map<string, number>()
const lastSeenRevBySenderKey = new Map<string, number>()
let channel: BroadcastChannel | null | undefined

function getChannel(): BroadcastChannel | null {
  if (channel !== undefined) {
    return channel
  }
  if (typeof BroadcastChannel === 'undefined') {
    channel = null
    return null
  }
  try {
    const next = new BroadcastChannel(BROADCAST_CHANNEL_NAME)
    next.onmessage = (event: MessageEvent<unknown>) => {
      const data = event.data as Partial<DraftBroadcastMessage> | null
      if (
        !data ||
        typeof data.key !== 'string' ||
        (data.action !== 'set' && data.action !== 'delete') ||
        typeof data.rev !== 'number' ||
        !Number.isFinite(data.rev) ||
        typeof data.senderId !== 'string' ||
        data.senderId === senderId
      ) {
        return
      }
      const senderKey = `${data.senderId}\0${data.key}`
      const lastRev = lastSeenRevBySenderKey.get(senderKey) ?? 0
      if (data.rev <= lastRev) {
        return
      }
      lastSeenRevBySenderKey.set(senderKey, data.rev)
      const message: DraftBroadcastMessage = {
        key: data.key,
        action: data.action,
        rev: data.rev,
        senderId: data.senderId,
        ...(typeof data.savedAt === 'number' && Number.isFinite(data.savedAt)
          ? { savedAt: data.savedAt }
          : {}),
        ...(typeof data.payloadDigest === 'string' ? { payloadDigest: data.payloadDigest } : {})
      }
      for (const listener of broadcastListeners) {
        listener(message)
      }
    }
    channel = next
  } catch {
    channel = null
  }
  return channel
}

export function subscribeDraftBroadcast(
  listener: (message: DraftBroadcastMessage) => void
): () => void {
  getChannel()
  broadcastListeners.add(listener)
  return () => {
    broadcastListeners.delete(listener)
  }
}

export function broadcastDraftChange(
  key: string,
  action: 'set' | 'delete',
  meta?: DraftBroadcastMeta
): void {
  const ch = getChannel()
  if (!ch) {
    return
  }
  const rev = (revByKey.get(key) ?? 0) + 1
  revByKey.set(key, rev)
  try {
    ch.postMessage({
      key,
      action,
      rev,
      senderId,
      ...(meta?.savedAt !== undefined ? { savedAt: meta.savedAt } : {}),
      ...(meta?.payloadDigest !== undefined ? { payloadDigest: meta.payloadDigest } : {})
    } satisfies DraftBroadcastMessage)
  } catch {
    // Best-effort cross-window notification.
  }
}
