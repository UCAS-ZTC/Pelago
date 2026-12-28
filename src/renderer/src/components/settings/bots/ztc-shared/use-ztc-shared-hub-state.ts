// State, live onBotsChanged sync, conflict-safe SOUL.md save, and host-switch dirty protection for ZtcSharedBotHubCard.
import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import { ownBotHost } from '@/lib/bot-hosts'
import { onBotsChanged } from '@/lib/bots-changed-window-event'
import {
  isLineEndingNormalizedEqual,
  useDraftProtectionMode
} from '@/lib/drafts/encrypted-scoped-drafts'
import { runWithFinally } from '@/lib/run-with-finally'
import { getRuntimeTargetHostId } from '@/runtime/rpc/targets/runtime-client-target'
import { normalizeExecutionHostId } from '../../../../../../shared/execution-host/execution-host'
import { draftKey, memoryDrafts, soulDrafts } from './shared-hub-drafts'
import { usePelagoUnsavedConfirm } from './use-pelago-unsaved-confirm'
import {
  readZtcSharedHub,
  type ZtcSharedHubData,
  type ZtcSharedRuntimeTarget
} from './ztc-shared-bot-client'
import {
  pendingSoulSaves,
  persistSoulDraft,
  promptHostSwitchSoulDiscard,
  resolveLoadedSoulState,
  type SoulConflictState
} from './ztc-shared-soul-save-helper'

export type { SoulConflictState }

export function useZtcSharedHubState({
  hostId, stableTarget, targetKey, offline
}: {
  hostId?: string; stableTarget?: ZtcSharedRuntimeTarget; targetKey: string; offline?: boolean
}) {
  const t = useTranslate()
  const confirmDiscard = usePelagoUnsavedConfirm()
  const draftProtection = useDraftProtectionMode()
  const tRef = useRef(t)
  const confirmRef = useRef(confirmDiscard)
  useEffect(() => {
    tRef.current = t
    confirmRef.current = confirmDiscard
  }, [t, confirmDiscard])

  const [data, setData] = useState<ZtcSharedHubData | null>(null)
  const [soulDraft, setSoulDraft] = useState('')
  const [soulConflict, setSoulConflict] = useState<SoulConflictState | null>(null)
  const [soulRestored, setSoulRestored] = useState<{ savedAt: number } | null>(null)
  const [loading, setLoading] = useState(true)
  const [savingSoul, setSavingSoul] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const targetKeyRef = useRef(targetKey)
  const dataRef = useRef<ZtcSharedHubData | null>(null)
  const soulDraftRef = useRef('')
  const dirtyRef = useRef(false)
  const mountedRef = useRef(true)
  const editedInMountRef = useRef(false)
  const loadSeqRef = useRef(0)

  const changeSoulDraft = (text: string) => {
    if (!data) {
      return
    }
    editedInMountRef.current = true
    setSoulRestored(null)
    const key = draftKey(targetKey, data.folder)
    if (isLineEndingNormalizedEqual(text, data.soul) && !soulConflict && !pendingSoulSaves.has(key)) {
      soulDrafts.delete(key)
    } else {
      soulDrafts.set(key, { text, soul: data.soul, soulSignature: data.soulSignature, savedAt: Date.now() })
    }
    setSoulDraft(text)
  }

  const soulDirty =
    data !== null &&
    (!isLineEndingNormalizedEqual(soulDraft, data.soul) ||
      Boolean(soulConflict && !isLineEndingNormalizedEqual(soulDraft, soulConflict.diskSoul)))
  useEffect(() => {
    targetKeyRef.current = targetKey
    dataRef.current = data
    soulDraftRef.current = soulDraft
    dirtyRef.current = soulDirty
  }, [targetKey, data, soulDraft, soulDirty])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  // React to cross-window BroadcastChannel updates/deletes on soulDrafts.
  useEffect(() => {
    return soulDrafts.useDrafts.subscribe((nextMap) => {
      const currentData = dataRef.current
      if (!currentData) {
        return
      }
      const key = draftKey(targetKeyRef.current, currentData.folder)
      if (pendingSoulSaves.has(key)) {
        return
      }
      const entry = nextMap.get(key)
      const nextText = entry ? entry.text : currentData.soul
      if (nextText === soulDraftRef.current) {
        return
      }
      soulDraftRef.current = nextText
      dirtyRef.current = !isLineEndingNormalizedEqual(nextText, currentData.soul)
      setSoulDraft(nextText)
      if (!entry) {
        setSoulConflict(null)
        setSoulRestored(null)
      }
    })
  }, [])

  const load = useCallback(
    async (silent = false) => {
      if (offline) {
        if (mountedRef.current) {
          setLoading(false)
        }
        return
      }
      const seq = ++loadSeqRef.current
      const callTargetKey = targetKeyRef.current
      if (mountedRef.current && !silent) {
        setLoading(true)
        setError(null)
      }
      await runWithFinally(
        async () => {
          try {
            const hub = await readZtcSharedHub(stableTarget)
            const key = draftKey(callTargetKey, hub.folder)
            await Promise.all([soulDrafts.restore(key), memoryDrafts.restore(key)])
            if (!mountedRef.current || loadSeqRef.current !== seq) {
              return
            }
            const resolved = resolveLoadedSoulState(key, hub, editedInMountRef.current)
            dataRef.current = resolved.nextData
            soulDraftRef.current = resolved.draftText
            dirtyRef.current = !isLineEndingNormalizedEqual(resolved.draftText, hub.soul)
            setData(resolved.nextData)
            setSoulDraft(resolved.draftText)
            setSoulConflict(resolved.conflict)
            setSoulRestored(resolved.restored)
          } catch (err: unknown) {
            if (!mountedRef.current || loadSeqRef.current !== seq || silent) {
              return
            }
            setError(
              err instanceof Error
                ? err.message
                : tRef.current('ztc.shared.loadFailed', 'Failed to load shared bot configuration')
            )
          }
        },
        () => {
          if (mountedRef.current && loadSeqRef.current === seq) {
            setLoading(false)
          }
        }
      )
    },
    [offline, stableTarget]
  )

  const prevLoadTargetRef = useRef(targetKey)
  useEffect(() => {
    const prevTarget = prevLoadTargetRef.current
    const switchedTarget = prevTarget !== targetKey
    prevLoadTargetRef.current = targetKey
    if (switchedTarget) {
      if (dirtyRef.current && dataRef.current) {
        promptHostSwitchSoulDiscard({
          prevTarget,
          folder: dataRef.current.folder,
          currentTargetRef: targetKeyRef,
          confirm: confirmRef.current,
          t: tRef.current
        })
      }
      loadSeqRef.current += 1
      editedInMountRef.current = false
      setData(null)
      setSoulDraft('')
      setSoulConflict(null)
      setSoulRestored(null)
      setSavingSoul(false)
      setError(null)
    }
    void load()
  }, [load, targetKey])

  const effectiveHostId = hostId
    ? (normalizeExecutionHostId(hostId) ?? undefined)
    : getRuntimeTargetHostId(stableTarget ?? ownBotHost().target)

  useEffect(() => {
    if (offline) {
      return
    }
    return onBotsChanged(() => void load(true), effectiveHostId, {
      kinds: ['settings', 'org', 'artifacts', 'bot']
    })
  }, [effectiveHostId, load, offline])

  const handleSaveSoul = async (expectedSignatureOverride?: string): Promise<void> => {
    if (!data || offline) {
      return
    }
    const callTarget = targetKey
    const key = draftKey(callTarget, data.folder)
    if (pendingSoulSaves.has(key)) {
      return
    }
    pendingSoulSaves.add(key)
    const draftToSave = soulDraft
    const expectedSig = expectedSignatureOverride ?? data.soulSignature
    setSavingSoul(true)
    await runWithFinally(
      async () => {
        try {
          const result = await persistSoulDraft({
            key, draftToSave, expectedSig, baseSoulSignature: data.soulSignature, stableTarget
          })
          if (!mountedRef.current || targetKeyRef.current !== callTarget) {
            return
          }
          if ('pendingApproval' in result && result.pendingApproval) {
            toast.info(t('pelago.drafts.pendingApprovalPreserved', 'Submitted for approval; your draft has been preserved.'))
            return
          }
          if ('ok' in result && !result.ok) {
            setSoulConflict({ diskSoul: result.soul, diskSignature: result.soulSignature })
            toast.error(t('ztc.shared.soulConflictPreserved', 'SOUL.md changed on disk. Your draft was preserved — choose Overwrite or Reload.'))
            return
          }
          const nextSignature = 'soulSignature' in result ? result.soulSignature : expectedSig
          loadSeqRef.current += 1
          dataRef.current = dataRef.current ? { ...dataRef.current, soul: draftToSave, soulSignature: nextSignature } : null
          dirtyRef.current = !isLineEndingNormalizedEqual(soulDraftRef.current, draftToSave)
          setLoading(false)
          setSoulConflict(null)
          setSoulRestored(null)
          setData((prev) => (prev ? { ...prev, soul: draftToSave, soulSignature: nextSignature } : prev))
          toast.success(t('ztc.shared.soulSaved', 'Shared instructions saved. Every employee uses them from the next reply on.'))
        } catch (err: unknown) {
          if (mountedRef.current && targetKeyRef.current === callTarget) {
            toast.error(err instanceof Error ? err.message : t('ztc.shared.soulSaveFailed', 'Could not save shared instructions'))
          }
        }
      },
      () => {
        pendingSoulSaves.delete(key)
        if (mountedRef.current && targetKeyRef.current === callTarget) {
          setSavingSoul(false)
        }
      }
    )
  }

  const handleOverwriteConflict = (): void => {
    if (soulConflict) {
      void handleSaveSoul(soulConflict.diskSignature)
    }
  }

  const handleReloadConflict = (): void => {
    if (!soulConflict) {
      return
    }
    const { diskSoul, diskSignature } = soulConflict
    if (data) {
      soulDrafts.delete(draftKey(targetKey, data.folder))
    }
    dataRef.current = dataRef.current
      ? { ...dataRef.current, soul: diskSoul, soulSignature: diskSignature }
      : null
    soulDraftRef.current = diskSoul
    dirtyRef.current = false
    setData((prev) => (prev ? { ...prev, soul: diskSoul, soulSignature: diskSignature } : prev))
    setSoulDraft(diskSoul)
    setSoulConflict(null)
    setSoulRestored(null)
  }

  const handleDiscardSoul = (): void => {
    if (soulConflict) {
      handleReloadConflict()
      return
    }
    if (!data) {
      return
    }
    soulDraftRef.current = data.soul
    soulDrafts.delete(draftKey(targetKey, data.folder))
    dirtyRef.current = false
    setSoulDraft(data.soul)
    setSoulRestored(null)
  }

  return {
    data, setData, soulDraft, setSoulDraft: changeSoulDraft, soulConflict, soulRestored,
    draftProtection, loading, savingSoul, error, load, handleSaveSoul,
    handleOverwriteConflict, handleReloadConflict, handleDiscardSoul
  }
}
