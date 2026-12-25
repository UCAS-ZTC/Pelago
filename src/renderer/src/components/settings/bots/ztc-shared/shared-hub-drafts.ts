// Backward-compatible Shared Hub draft adapters delegating to the unified v2 encrypted scoped drafts engine.
import { getDiskBaselineSignature } from '../../../../../../shared/file-write/disk-baseline-signature'
import {
  memoryAddScopedDrafts,
  soulScopedDrafts,
  type ScopedDraftPayload
} from '@/lib/drafts/encrypted-scoped-drafts'

export type SoulDraft = { text: string; soul: string; soulSignature: string; savedAt?: number }
export const draftKey = (target: string, folder?: string): string => JSON.stringify([target, folder])

const EMPTY_DISK_SIG = getDiskBaselineSignature('')

function toSoulDraft(payload: ScopedDraftPayload | undefined): SoulDraft | undefined {
  if (!payload) {
    return undefined
  }
  return {
    text: payload.text,
    soul: payload.baselineText ?? '',
    soulSignature: payload.baselineSignature
  }
}

export const soulDrafts = {
  useDrafts: soulScopedDrafts.useDrafts,
  get: (key: string): SoulDraft | undefined => toSoulDraft(soulScopedDrafts.get(key)),
  getSavedAt: (key: string): number | undefined => soulScopedDrafts.get(key)?.savedAt,
  set: (key: string, value?: SoulDraft): void => {
    soulScopedDrafts.set(
      key,
      value === undefined
        ? undefined
        : {
            text: value.text,
            baselineSignature: value.soulSignature,
            baselineText: value.soul,
            savedAt: value.savedAt ?? Date.now()
          }
    )
  },
  delete: (key: string): void => soulScopedDrafts.delete(key),
  restore: async (key: string): Promise<void> => {
    await soulScopedDrafts.restore(key, { legacyKey: key })
  }
}

export const memoryDrafts = {
  useDrafts: memoryAddScopedDrafts.useDrafts,
  get: (key: string): string | undefined => memoryAddScopedDrafts.get(key)?.text,
  set: (key: string, value?: string): void => {
    memoryAddScopedDrafts.set(
      key,
      value === undefined
        ? undefined
        : {
            text: value,
            baselineSignature: EMPTY_DISK_SIG,
            baselineText: '',
            savedAt: Date.now()
          }
    )
  },
  delete: (key: string): void => memoryAddScopedDrafts.delete(key),
  restore: async (key: string): Promise<void> => {
    await memoryAddScopedDrafts.restore(key, { legacyKey: key })
  }
}
