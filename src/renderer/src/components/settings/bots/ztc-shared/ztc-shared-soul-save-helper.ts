// Pure helpers for SOUL.md save/conflict reconciliation and host-switch dirty confirmation.
import { toast } from 'sonner'
import type { Translate } from '@/i18n/use-translate'
import { isLineEndingNormalizedEqual } from '@/lib/drafts/encrypted-scoped-drafts'
import { draftKey, soulDrafts } from './shared-hub-drafts'
import {
  saveZtcSharedSoul,
  type SaveZtcSharedSoulResult,
  type ZtcSharedHubData,
  type ZtcSharedRuntimeTarget
} from './ztc-shared-bot-client'

export type SoulConflictState = { diskSoul: string; diskSignature: string }

export const pendingSoulSaves = new Set<string>()

export function resolveLoadedSoulState(
  key: string,
  hub: ZtcSharedHubData,
  editedInMount: boolean
): {
  nextData: ZtcSharedHubData
  draftText: string
  conflict: SoulConflictState | null
  restored: { savedAt: number } | null
} {
  const draft = soulDrafts.get(key)
  const conflict =
    draft &&
    !pendingSoulSaves.has(key) &&
    !isLineEndingNormalizedEqual(draft.text, hub.soul) &&
    !isLineEndingNormalizedEqual(draft.soul, hub.soul)
  const nextData = conflict
    ? { ...hub, soul: draft.soul, soulSignature: draft.soulSignature }
    : hub
  if (draft && isLineEndingNormalizedEqual(draft.text, hub.soul) && !pendingSoulSaves.has(key)) {
    soulDrafts.delete(key)
  }
  const draftText = draft?.text ?? hub.soul
  const restored =
    draft && !isLineEndingNormalizedEqual(draft.text, hub.soul) && !conflict && !editedInMount
      ? { savedAt: soulDrafts.getSavedAt(key) ?? Date.now() }
      : null
  return {
    nextData,
    draftText,
    conflict: conflict ? { diskSoul: hub.soul, diskSignature: hub.soulSignature } : null,
    restored
  }
}

export async function persistSoulDraft(params: {
  key: string
  draftToSave: string
  expectedSig: string
  baseSoulSignature: string
  stableTarget?: ZtcSharedRuntimeTarget
}): Promise<SaveZtcSharedSoulResult> {
  const result = await saveZtcSharedSoul(
    params.draftToSave,
    params.expectedSig,
    params.stableTarget
  )
  if ('ok' in result && result.ok) {
    const pending = soulDrafts.get(params.key)
    if (pending && isLineEndingNormalizedEqual(pending.text, params.draftToSave)) {
      soulDrafts.delete(params.key)
    } else if (pending && pending.soulSignature === params.baseSoulSignature) {
      soulDrafts.set(params.key, {
        text: pending.text,
        soul: params.draftToSave,
        soulSignature: result.soulSignature
      })
    }
  }
  return result
}

export function promptHostSwitchSoulDiscard(params: {
  prevTarget: string
  folder: string
  currentTargetRef: React.RefObject<string>
  confirm: (opts: { title: string; description: string }) => Promise<boolean>
  t: Translate
}): void {
  const key = draftKey(params.prevTarget, params.folder)
  const unsavedDraft = soulDrafts.get(key)
  void params
    .confirm({
      title: params.t('ztc.shared.hostSwitchDirtyTitle', 'Discard unsaved SOUL.md edits?'),
      description: params.t(
        'ztc.shared.hostSwitchDirtyDesc',
        'You switched hosts with unsaved SOUL.md edits. Discard them, or keep editing to cache your draft until you return.'
      )
    })
    .then((discard) => {
      if (
        !unsavedDraft ||
        soulDrafts.get(key)?.text !== unsavedDraft.text ||
        params.currentTargetRef.current === params.prevTarget
      ) {
        return
      }
      if (discard) {
        soulDrafts.delete(key)
      } else {
        toast.info(
          params.t(
            'ztc.shared.soulDraftKeptForHost',
            'Unsaved SOUL.md draft kept for the previous host.'
          )
        )
      }
    })
}
