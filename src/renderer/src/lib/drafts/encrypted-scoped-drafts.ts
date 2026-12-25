// Public unified encrypted scoped drafts registry for all 6 Pelago draft scopes.
import { getDiskBaselineSignature } from '../../../../shared/file-write/disk-baseline-signature'
import { defineDraftKind, type ScopedDraftStore } from './define-draft-kind'
import {
  draftScopeKey,
  isLineEndingNormalizedEqual,
  isValidScopedDraftPayload,
  type DraftKind,
  type ScopedDraftPayload
} from './draft-scope-key'

export {
  defineDraftKind,
  type DefineDraftKindOptions,
  type ScopedDraftStore
} from './define-draft-kind'
export { DRAFT_TTL_MS, pruneExpiredDrafts } from './draft-idb-transport'
export {
  getDraftProtectionMode,
  refreshDraftProtectionMode,
  useDraftProtectionMode,
  type DraftBroadcastMessage
} from './draft-protection-and-broadcast'
export {
  DRAFT_KINDS,
  buildDraftStorageId,
  draftScopeKey,
  isLineEndingNormalizedEqual,
  isValidScopedDraftPayload,
  normalizeLineEndings,
  sha256Base64Url,
  sha256Base64UrlSync,
  type DraftKind,
  type DraftProtectionMode,
  type ScopedDraftPayload
} from './draft-scope-key'

export const soulScopedDrafts = defineDraftKind<ScopedDraftPayload>(
  'soul',
  isValidScopedDraftPayload,
  {
    legacyPrefix: 'soul:',
    migrateLegacy: (legacy) => {
      if (
        typeof legacy === 'object' &&
        legacy !== null &&
        'text' in legacy &&
        typeof legacy.text === 'string' &&
        'soul' in legacy &&
        typeof legacy.soul === 'string' &&
        'soulSignature' in legacy &&
        typeof legacy.soulSignature === 'string'
      ) {
        return {
          text: legacy.text,
          baselineSignature: legacy.soulSignature,
          baselineText: legacy.soul,
          savedAt: Date.now()
        }
      }
      return undefined
    }
  }
)

const EMPTY_DISK_SIG = getDiskBaselineSignature('')

export const memoryAddScopedDrafts = defineDraftKind<ScopedDraftPayload>(
  'memory-add',
  isValidScopedDraftPayload,
  {
    legacyPrefix: 'memory:',
    migrateLegacy: (legacy) =>
      typeof legacy === 'string'
        ? { text: legacy, baselineSignature: EMPTY_DISK_SIG, baselineText: '', savedAt: Date.now() }
        : undefined
  }
)

export const topicScopedDrafts = defineDraftKind<ScopedDraftPayload>('topic', isValidScopedDraftPayload)
export const deptMemoryScopedDrafts = defineDraftKind<ScopedDraftPayload>(
  'dept-memory',
  isValidScopedDraftPayload
)
export const channelPurposeScopedDrafts = defineDraftKind<ScopedDraftPayload>(
  'channel-purpose',
  isValidScopedDraftPayload
)
export const factEditScopedDrafts = defineDraftKind<ScopedDraftPayload>(
  'fact-edit',
  isValidScopedDraftPayload
)

const DRAFT_STORE_BY_KIND: Record<DraftKind, ScopedDraftStore<ScopedDraftPayload>> = {
  soul: soulScopedDrafts,
  'memory-add': memoryAddScopedDrafts,
  topic: topicScopedDrafts,
  'dept-memory': deptMemoryScopedDrafts,
  'channel-purpose': channelPurposeScopedDrafts,
  'fact-edit': factEditScopedDrafts
}

export function getScopedDraftStore(kind: DraftKind): ScopedDraftStore<ScopedDraftPayload> {
  return DRAFT_STORE_BY_KIND[kind]
}

export function clearScopedDraft(kind: DraftKind, scopeParts: readonly string[]): void {
  const key = draftScopeKey(scopeParts)
  getScopedDraftStore(kind).delete(key, scopeParts)
}

export function reconcileScopedDraftAfterSave(
  kind: DraftKind,
  scopeParts: readonly string[],
  submittedText: string,
  savedText: string,
  oldBaselineSignature: string | readonly string[],
  newSignature?: string,
  isEqual: (a: string, b: string) => boolean = isLineEndingNormalizedEqual
): void {
  const store = getScopedDraftStore(kind)
  const key = draftScopeKey(scopeParts)
  const pending = store.get(key)
  if (!pending) {
    return
  }
  const nextSig = newSignature ?? getDiskBaselineSignature(savedText)
  const matchesBaseline = Array.isArray(oldBaselineSignature)
    ? oldBaselineSignature.includes(pending.baselineSignature)
    : pending.baselineSignature === oldBaselineSignature
  if (isEqual(pending.text, submittedText) || isEqual(pending.text, savedText)) {
    store.delete(key, scopeParts)
  } else if (matchesBaseline) {
    store.set(key, { ...pending, baselineSignature: nextSig, baselineText: savedText }, scopeParts)
  }
}
