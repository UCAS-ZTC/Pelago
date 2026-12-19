// State, live onBotsChanged sync, conflict-safe SOUL.md save, and host-switch dirty protection for ZtcSharedBotHubCard.
import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import { ownBotHost } from '@/lib/bot-hosts'
import { onBotsChanged } from '@/lib/bots-changed-window-event'
import { runWithFinally } from '@/lib/run-with-finally'
import { getRuntimeTargetHostId } from '@/runtime/rpc/targets/runtime-client-target'
import { normalizeExecutionHostId } from '../../../../../../shared/execution-host/execution-host'
import { usePelagoUnsavedConfirm } from './use-pelago-unsaved-confirm'
import { readZtcSharedHub, saveZtcSharedSoul, type ZtcSharedHubData, type ZtcSharedRuntimeTarget } from './ztc-shared-bot-client'

export type SoulConflictState = { diskSoul: string; diskSignature: string }

export function useZtcSharedHubState({ hostId, stableTarget, targetKey, offline }: {
  hostId?: string
  stableTarget?: ZtcSharedRuntimeTarget
  targetKey: string
  offline?: boolean
}) {
  const t = useTranslate()
  const confirmDiscard = usePelagoUnsavedConfirm()
  const tRef = useRef(t)
  const confirmRef = useRef(confirmDiscard)
  useEffect(() => {
    tRef.current = t
    confirmRef.current = confirmDiscard
  }, [t, confirmDiscard])

  const [data, setData] = useState<ZtcSharedHubData | null>(null)
  const [soulDraft, setSoulDraft] = useState('')
  const [soulConflict, setSoulConflict] = useState<SoulConflictState | null>(null)
  const [loading, setLoading] = useState(true)
  const [savingSoul, setSavingSoul] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const targetKeyRef = useRef(targetKey)
  const dataRef = useRef<ZtcSharedHubData | null>(null)
  const soulDraftRef = useRef('')
  const dirtyRef = useRef(false)
  const mountedRef = useRef(true)
  const loadSeqRef = useRef(0)
  const stashedDraftsRef = useRef<Map<string, string>>(new Map())

  const soulDirty =
    data !== null &&
    (soulDraft !== data.soul || Boolean(soulConflict && soulDraft !== soulConflict.diskSoul))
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

  const load = useCallback(
    async (preserveDirty = false, silent = false) => {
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
            if (!mountedRef.current || loadSeqRef.current !== seq) {
              return
            }
            const stashed = stashedDraftsRef.current.get(callTargetKey)
            if (stashed !== undefined) {
              stashedDraftsRef.current.delete(callTargetKey)
              setData(hub)
              setSoulDraft(stashed)
              setSoulConflict(null)
              return
            }
            const prev = dataRef.current
            if (preserveDirty && dirtyRef.current) {
              if (
                prev &&
                prev.soulSignature !== hub.soulSignature &&
                hub.soul !== prev.soul &&
                hub.soul !== soulDraftRef.current
              ) {
                setData({ ...hub, soul: prev.soul, soulSignature: prev.soulSignature })
                setSoulConflict({ diskSoul: hub.soul, diskSignature: hub.soulSignature })
              } else {
                dataRef.current = hub
                if (hub.soul === soulDraftRef.current) {
                  dirtyRef.current = false
                  setSoulConflict(null)
                }
                setData(hub)
              }
              return
            }
            dataRef.current = hub
            soulDraftRef.current = hub.soul
            dirtyRef.current = false
            setData(hub)
            setSoulDraft(hub.soul)
            setSoulConflict(null)
          } catch (err: unknown) {
            if (!mountedRef.current || loadSeqRef.current !== seq) {
              return
            }
            if (!silent) {
              setError(
                err instanceof Error
                  ? err.message
                  : tRef.current(
                      'ztc.shared.loadFailed',
                      'Failed to load shared bot configuration'
                    )
              )
            }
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
      if (dirtyRef.current) {
        const unsavedDraft = soulDraftRef.current
        void confirmRef
          .current({
            title: tRef.current('ztc.shared.hostSwitchDirtyTitle', 'Discard unsaved SOUL.md edits?'),
            description: tRef.current(
              'ztc.shared.hostSwitchDirtyDesc',
              'You switched hosts with unsaved SOUL.md edits. Discard them, or keep editing to cache your draft until you return.'
            )
          })
          .then((discard) => {
            if (discard) {
              stashedDraftsRef.current.delete(prevTarget)
            } else {
              stashedDraftsRef.current.set(prevTarget, unsavedDraft)
              toast.info(
                tRef.current(
                  'ztc.shared.soulDraftKeptForHost',
                  'Unsaved SOUL.md draft kept for the previous host.'
                )
              )
            }
          })
      }
      loadSeqRef.current += 1
      setData(null)
      setSoulDraft('')
      setSoulConflict(null)
      setSavingSoul(false)
      setError(null)
    }
    void load(!switchedTarget)
  }, [load, targetKey])

  const effectiveHostId = hostId
    ? (normalizeExecutionHostId(hostId) ?? undefined)
    : getRuntimeTargetHostId(stableTarget ?? ownBotHost().target)

  useEffect(() => {
    if (offline) {
      return
    }
    return onBotsChanged(
      () => {
        void load(true, true)
      },
      effectiveHostId,
      { kinds: ['settings', 'org', 'artifacts', 'bot'] }
    )
  }, [effectiveHostId, load, offline])

  const handleSaveSoul = async (expectedSignatureOverride?: string): Promise<void> => {
    if (!data || offline) {
      return
    }
    const callTarget = targetKey
    const draftToSave = soulDraft
    const expectedSig = expectedSignatureOverride ?? data.soulSignature
    setSavingSoul(true)
    await runWithFinally(
      async () => {
        try {
          const result = await saveZtcSharedSoul(draftToSave, expectedSig, stableTarget)
          if (!mountedRef.current || targetKeyRef.current !== callTarget) {
            return
          }
          if (!result.ok) {
            setSoulConflict({ diskSoul: result.soul, diskSignature: result.soulSignature })
            toast.error(
              t(
                'ztc.shared.soulConflictPreserved',
                'SOUL.md changed on disk. Your draft was preserved — choose Overwrite or Reload.'
              )
            )
            return
          }
          loadSeqRef.current += 1
          dataRef.current = dataRef.current
            ? { ...dataRef.current, soul: draftToSave, soulSignature: result.soulSignature }
            : null
          dirtyRef.current = soulDraftRef.current !== draftToSave
          setLoading(false)
          setSoulConflict(null)
          setData((prev) =>
            prev ? { ...prev, soul: draftToSave, soulSignature: result.soulSignature } : prev
          )
          toast.success(
            t(
              'ztc.shared.soulSaved',
              'Shared global instructions saved (hot-reloads on bots’ next turn)'
            )
          )
        } catch (err: unknown) {
          if (mountedRef.current && targetKeyRef.current === callTarget) {
            toast.error(
              err instanceof Error
                ? err.message
                : t('ztc.shared.soulSaveFailed', 'Could not save shared instructions')
            )
          }
        }
      },
      () => {
        if (mountedRef.current && targetKeyRef.current === callTarget) {
          setSavingSoul(false)
        }
      }
    )
  }

  const handleOverwriteConflict = (): void => {
    if (!soulConflict) {
      return
    }
    void handleSaveSoul(soulConflict.diskSignature)
  }

  const handleReloadConflict = (): void => {
    if (!soulConflict) {
      return
    }
    const { diskSoul, diskSignature } = soulConflict
    dataRef.current = dataRef.current
      ? { ...dataRef.current, soul: diskSoul, soulSignature: diskSignature }
      : null
    soulDraftRef.current = diskSoul
    dirtyRef.current = false
    setData((prev) => (prev ? { ...prev, soul: diskSoul, soulSignature: diskSignature } : prev))
    setSoulDraft(diskSoul)
    setSoulConflict(null)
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
    dirtyRef.current = false
    setSoulDraft(data.soul)
  }

  return {
    data, setData, soulDraft, setSoulDraft, soulConflict, loading, savingSoul, error,
    load, handleSaveSoul, handleOverwriteConflict, handleReloadConflict, handleDiscardSoul
  }
}
