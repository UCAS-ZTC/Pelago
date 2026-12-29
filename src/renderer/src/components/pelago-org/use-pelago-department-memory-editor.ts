// Shared fetch, live onBotsChanged sync, pre-CAS remote fallback, and conflict-safe save hook for Department Memory editors.
import { useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import { useTranslate } from '@/i18n/use-translate'
import { onBotsChanged } from '@/lib/bots-changed-window-event'
import { isRemoteHostPreCas, markRemoteHostPreCas } from '@/lib/drafts/cas-compat'
import { reconcileScopedDraftAfterSave } from '@/lib/drafts/encrypted-scoped-drafts'
import { useEncryptedDraft } from '@/lib/drafts/use-encrypted-draft'
import { runWithFinally } from '@/lib/run-with-finally'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { getDiskBaselineSignature } from '../../../../shared/file-write/disk-baseline-signature'
import {
  fetchPelagoDepartmentMemory,
  savePelagoDepartmentMemory,
  type PelagoOrgRpcTarget
} from './pelago-org-client'

const EMPTY_SIG = getDiskBaselineSignature('')

export function usePelagoDepartmentMemoryEditor({
  deptId,
  deptName,
  hostId,
  target,
  offline,
  containerRef
}: {
  deptId: string
  deptName: string
  hostId: ExecutionHostId
  target: PelagoOrgRpcTarget | null
  offline: boolean
  containerRef: React.RefObject<HTMLElement | null>
}) {
  const t = useTranslate()
  const remoteEnvId = target?.kind === 'environment' ? target.environmentId : null
  const [savedText, setSavedText] = useState('')
  const [savedSignature, setSavedSignature] = useState(EMPTY_SIG)
  const [casSupported, setCasSupported] = useState(
    () => remoteEnvId === null || !isRemoteHostPreCas('dept-memory', remoteEnvId)
  )
  const [hasLoaded, setHasLoaded] = useState(false)
  const [loading, setLoading] = useState(() => !offline && target !== null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [reloadNonce, setReloadNonce] = useState(0)
  const [saving, setSaving] = useState(false)
  const requestSeqRef = useRef(0)

  const scopeParts = useMemo(() => [hostId, deptId], [deptId, hostId])
  const loaded = hasLoaded && !loading && loadError === null
  const deptDraft = useEncryptedDraft({
    kind: 'dept-memory',
    scopeParts,
    diskText: savedText,
    diskSignature: savedSignature,
    loaded,
    saving,
    entityLabel: deptName,
    discardContainerRef: containerRef
  })

  useEffect(() => {
    if (offline || !target) {
      return
    }
    let active = true
    const seq = ++requestSeqRef.current
    setLoading(true)
    setLoadError(null)
    void fetchPelagoDepartmentMemory(deptId, target)
      .then((res) => {
        if (!active || seq !== requestSeqRef.current) {
          return
        }
        if (remoteEnvId !== null) {
          if (res.signature === undefined) {
            markRemoteHostPreCas('dept-memory', remoteEnvId)
            setCasSupported(false)
          } else {
            setCasSupported(true)
          }
        }
        setSavedText(res.text)
        setSavedSignature(res.signature ?? getDiskBaselineSignature(res.text))
        setHasLoaded(true)
        setLoadError(null)
      })
      .catch((err: unknown) => {
        if (!active || seq !== requestSeqRef.current) {
          return
        }
        setLoadError(
          err instanceof Error
            ? err.message
            : translate('ztc.org.dept.memoryLoadFailed', 'Could not load department MEMORY.md.')
        )
      })
      .finally(() => {
        if (active && seq === requestSeqRef.current) {
          setLoading(false)
        }
      })
    return () => {
      active = false
    }
  }, [deptId, offline, reloadNonce, remoteEnvId, target])

  useEffect(() => {
    if (offline || !target) {
      return
    }
    let active = true
    const stop = onBotsChanged(
      () => {
        const seq = ++requestSeqRef.current
        void fetchPelagoDepartmentMemory(deptId, target)
          .then((res) => {
            if (!active || seq !== requestSeqRef.current) {
              return
            }
            if (remoteEnvId !== null) {
              if (res.signature === undefined) {
                markRemoteHostPreCas('dept-memory', remoteEnvId)
                setCasSupported(false)
              } else {
                setCasSupported(true)
              }
            }
            setHasLoaded(true)
            setLoadError(null)
            setSavedText(res.text)
            setSavedSignature(res.signature ?? getDiskBaselineSignature(res.text))
          })
          .catch(() => undefined)
      },
      hostId,
      { kinds: ['org'] }
    )
    return () => {
      active = false
      stop()
    }
  }, [deptId, hostId, offline, remoteEnvId, target])

  const saveMemory = async (textToSave: string, expectedSig: string): Promise<void> => {
    if (offline || !target || !hasLoaded || loadError !== null || saving) {
      return
    }
    const draftBaseSig = deptDraft.expectedSignature
    requestSeqRef.current += 1
    setSaving(true)
    await runWithFinally(
      async () => {
        try {
          const shouldSendCas =
            casSupported && (remoteEnvId === null || !isRemoteHostPreCas('dept-memory', remoteEnvId))
          const res = await savePelagoDepartmentMemory(
            {
              deptId,
              text: textToSave,
              ...(shouldSendCas ? { expectedSignature: expectedSig } : {})
            },
            target
          )
          requestSeqRef.current += 1
          if (res && 'conflict' in res && res.conflict) {
            setSavedText(res.text)
            setSavedSignature(res.signature)
            deptDraft.handleSaveConflict(res.text, res.signature)
            toast.error(
              t(
                'pelago.drafts.conflictToast',
                'This content changed elsewhere. Your draft is safe — compare, load the latest version, or overwrite it.'
              )
            )
            return
          }
          if (res && 'pendingApproval' in res && res.pendingApproval) {
            toast.info(
              t(
                'pelago.drafts.pendingApprovalPreserved',
                'Submitted for approval; your draft has been preserved.'
              )
            )
            return
          }
          const persisted = typeof res.text === 'string' ? res.text : textToSave
          const nextSig =
            res && 'signature' in res && res.signature
              ? res.signature
              : getDiskBaselineSignature(persisted)
          reconcileScopedDraftAfterSave(
            'dept-memory',
            scopeParts,
            textToSave,
            persisted,
            [draftBaseSig, expectedSig],
            nextSig
          )
          setSavedText(persisted)
          setSavedSignature(nextSig)
          deptDraft.clearOnSaved(persisted, nextSig)
          toast.success(t('ztc.org.dept.memorySaved', 'Department MEMORY.md saved.'))
        } catch (err) {
          toast.error(err instanceof Error ? err.message : t('ztc.org.saveFailed', 'Could not save the settings.'))
        }
      },
      () => setSaving(false)
    )
  }

  const handleReloadConflict = (): void => {
    if (deptDraft.conflict) {
      setSavedText(deptDraft.conflict.diskText)
      setSavedSignature(deptDraft.conflict.diskSignature)
    }
    deptDraft.acceptDisk()
  }

  const handleOverwriteConflict = (): void => {
    const { text, expectedSignature } = deptDraft.keepMine()
    void saveMemory(text, expectedSignature)
  }

  const handleRetry = (): void => {
    setLoading(true)
    setLoadError(null)
    setReloadNonce((n) => n + 1)
  }

  return {
    deptDraft,
    hasLoaded,
    loaded,
    loading,
    loadError,
    saving,
    saveMemory,
    handleReloadConflict,
    handleOverwriteConflict,
    handleRetry
  }
}
