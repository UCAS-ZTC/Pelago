// State and race-safe async controller for PelagoCompanySnapshotDialog.
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import { runWithFinally } from '@/lib/run-with-finally'
import {
  PELAGO_SNAPSHOT_MAX_BYTES,
  parsePelagoCompanySnapshot,
  type PelagoCompanySnapshot,
  type PelagoSnapshotDiffSummary,
  type PelagoSnapshotImportMode,
  type PelagoSnapshotSecretFinding
} from '../../../../shared/ztc-bots/pelago-company-snapshot-schema'
import {
  formatSnapshotExportToasts,
  formatSnapshotImportedToast
} from './pelago-company-snapshot-patch'
import {
  applyPelagoSnapshotImport,
  exportPelagoCompanySnapshotFromHost,
  previewPelagoSnapshotImport,
  triggerSnapshotDownload
} from './pelago-company-snapshot-client'
import type { PelagoOrgRpcTarget } from './pelago-org-client'

export type SnapshotBusyAction = 'export' | 'preview' | 'apply' | null
export type PendingSnapshotExport = {
  snapshot: PelagoCompanySnapshot
  findings: PelagoSnapshotSecretFinding[]
  skippedRuleCount: number
}
export type PendingSnapshotImport = {
  fileName: string
  snapshot: PelagoCompanySnapshot
  secretFindings: PelagoSnapshotSecretFinding[]
  diff: PelagoSnapshotDiffSummary
}

export function usePelagoCompanySnapshotDialog({
  open,
  target,
  onOpenChange,
  onImported
}: {
  open: boolean
  target: PelagoOrgRpcTarget
  onOpenChange: (open: boolean) => void
  onImported?: () => Promise<void> | void
}) {
  const t = useTranslate()
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const targetKey = target.kind === 'environment' ? `env:${target.environmentId}` : 'local'
  const targetKeyRef = useRef(targetKey)
  const mountedRef = useRef(true)
  const opSeqRef = useRef(0)

  useLayoutEffect(() => {
    targetKeyRef.current = targetKey
  }, [targetKey])
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const [busyAction, setBusyAction] = useState<SnapshotBusyAction>(null)
  const [error, setError] = useState<string | null>(null)
  const [pendingExport, setPendingExport] = useState<PendingSnapshotExport | null>(null)
  const [pendingImport, setPendingImport] = useState<PendingSnapshotImport | null>(null)
  const [importMode, setImportMode] = useState<PelagoSnapshotImportMode>('merge')
  const [includeShellRules, setIncludeShellRules] = useState(false)
  const [includePrivateNetwork, setIncludePrivateNetwork] = useState(false)
  const clearFlags = (): void => {
    setPendingImport(null)
    setIncludeShellRules(false)
    setIncludePrivateNetwork(false)
  }
  const resetTransientFields = (): void => {
    setError(null)
    setPendingExport(null)
    setImportMode('merge')
    clearFlags()
  }
  const [prevTargetKey, setPrevTargetKey] = useState(targetKey)
  const [prevOpen, setPrevOpen] = useState(open)
  if (prevTargetKey !== targetKey || prevOpen !== open) {
    setPrevTargetKey(targetKey)
    setPrevOpen(open)
    if (prevTargetKey !== targetKey || !open) {
      setBusyAction(null)
      resetTransientFields()
    }
  }
  useEffect(() => {
    opSeqRef.current += 1
  }, [targetKey, open])
  const busy = busyAction !== null
  const isCurrent = (seq: number, key: string): boolean =>
    mountedRef.current && opSeqRef.current === seq && targetKeyRef.current === key
  const resetState = (): void => {
    opSeqRef.current += 1
    resetTransientFields()
    if (fileInputRef.current) {
      fileInputRef.current.value = ''
    }
  }

  const runBusyOp = async (
    action: Exclude<SnapshotBusyAction, null>,
    fallbackError: string,
    task: (isStillCurrent: () => boolean) => Promise<void>,
    seqOverride?: number,
    clearOnKeyMatchOnly = false
  ): Promise<void> => {
    const seq = seqOverride ?? (opSeqRef.current += 1)
    const startedKey = targetKey
    const isStillCurrent = (): boolean => isCurrent(seq, startedKey)
    setBusyAction(action)
    setError(null)
    await runWithFinally(
      async () => {
        try {
          await task(isStillCurrent)
        } catch (err) {
          if (isStillCurrent()) {
            setError(err instanceof Error ? err.message : fallbackError)
          }
        }
      },
      () => {
        const shouldClear = clearOnKeyMatchOnly
          ? mountedRef.current && targetKeyRef.current === startedKey
          : isStillCurrent()
        if (shouldClear) {
          setBusyAction(null)
        }
      }
    )
  }

  const notifyExportSuccess = (redacted: boolean, skippedRuleCount: number): void => {
    const msgs = formatSnapshotExportToasts(t, redacted, skippedRuleCount)
    toast.success(msgs.success)
    if (msgs.warning) {
      toast.warning(msgs.warning)
    }
  }

  const handleExport = async (): Promise<void> => {
    if (busy) {
      return
    }
    clearFlags()
    const errText = t('pelago.snapshot.exportFailed', 'Failed to export company snapshot.')
    await runBusyOp('export', errText, async (stillCurrent) => {
      const result = await exportPelagoCompanySnapshotFromHost(target)
      if (!stillCurrent()) {
        return
      }
      if (result.findings.length > 0) {
        setPendingExport(result)
      } else {
        triggerSnapshotDownload(result.snapshot, false)
        notifyExportSuccess(false, result.skippedRuleCount)
      }
    })
  }

  const refreshImportDiff = async (
    snapshot: PelagoCompanySnapshot,
    fileName: string,
    secretFindings: PelagoSnapshotSecretFinding[],
    nextMode: PelagoSnapshotImportMode,
    nextShell: boolean,
    seqOverride?: number
  ): Promise<void> => {
    const errText = t('pelago.snapshot.previewFailed', 'Failed to compute snapshot diff preview.')
    await runBusyOp(
      'preview',
      errText,
      async (stillCurrent) => {
        const diff = await previewPelagoSnapshotImport(snapshot, target, nextMode, nextShell)
        if (!stillCurrent()) {
          return
        }
        setImportMode(nextMode)
        setIncludeShellRules(nextShell)
        if (
          nextMode !== importMode ||
          diff.modelFabricPrivateNetworkCount + diff.a2aPeersPrivateNetworkCount === 0
        ) {
          setIncludePrivateNetwork(false)
        }
        setPendingImport({ fileName, snapshot, secretFindings, diff })
      },
      seqOverride
    )
  }

  const handleFilePicked = async (event: React.ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file || busy) {
      return
    }
    setPendingExport(null)
    clearFlags()
    if (file.size > PELAGO_SNAPSHOT_MAX_BYTES) {
      setError(t('pelago.snapshot.fileTooLarge', 'Snapshot file exceeds the 2 MB size limit.'))
      return
    }
    const errText = t('pelago.snapshot.previewFailed', 'Failed to compute snapshot diff preview.')
    await runBusyOp('preview', errText, async (stillCurrent) => {
      const text = await file.text()
      if (!stillCurrent()) {
        return
      }
      const parsed = parsePelagoCompanySnapshot(text)
      if (!parsed.ok) {
        setError(parsed.error)
        return
      }
      const diff = await previewPelagoSnapshotImport(parsed.snapshot, target, importMode, false)
      if (stillCurrent()) {
        setPendingImport({
          fileName: file.name,
          snapshot: parsed.snapshot,
          secretFindings: parsed.secretFindings,
          diff
        })
      }
    })
  }

  const handleApplyImport = async (): Promise<void> => {
    if (!pendingImport || busy) {
      return
    }
    const { snapshot } = pendingImport
    const args = {
      incoming: snapshot,
      target,
      mode: importMode,
      includeShellRules,
      includePrivateNetwork
    }
    const errText = t('pelago.snapshot.importFailed', 'Failed to import company snapshot.')
    await runBusyOp(
      'apply',
      errText,
      async (stillCurrent) => {
        const summary = await applyPelagoSnapshotImport(args)
        if (!stillCurrent()) {
          return
        }
        toast.success(formatSnapshotImportedToast(t, summary))
        resetState()
        onOpenChange(false)
        await Promise.resolve(onImported?.()).catch(() => {})
      },
      undefined,
      true
    )
  }

  const handleRedactAndExport = (): void => {
    if (!pendingExport) {
      return
    }
    try {
      triggerSnapshotDownload(pendingExport.snapshot, true)
      const skipped = pendingExport.skippedRuleCount
      setPendingExport(null)
      setError(null)
      notifyExportSuccess(true, skipped)
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t('pelago.snapshot.exportFailed', 'Failed to export company snapshot.')
      )
    }
  }

  return {
    bindFileInput: (el: HTMLInputElement | null) => {
      fileInputRef.current = el
    },
    openFilePicker: () => fileInputRef.current?.click(),
    busyAction,
    busy,
    error,
    pendingExport,
    setPendingExport,
    pendingImport,
    importMode,
    includeShellRules,
    includePrivateNetwork,
    setIncludePrivateNetwork,
    closeDialog: () => {
      if (!busy) {
        resetState()
        onOpenChange(false)
      }
    },
    handleExport,
    handleFilePicked,
    handleApplyImport,
    handleRedactAndExport,
    refreshImportDiff
  }
}
