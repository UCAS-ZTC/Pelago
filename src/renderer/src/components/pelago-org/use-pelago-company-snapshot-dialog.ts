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
  target,
  onOpenChange,
  onImported
}: {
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
  const [prevTargetKey, setPrevTargetKey] = useState(targetKey)
  if (prevTargetKey !== targetKey) {
    setPrevTargetKey(targetKey)
    setBusyAction(null)
    setError(null)
    setPendingExport(null)
    setPendingImport(null)
    setImportMode('merge')
    setIncludeShellRules(false)
  }

  const busy = busyAction !== null
  const isCurrent = (seq: number, key: string): boolean =>
    mountedRef.current && opSeqRef.current === seq && targetKeyRef.current === key

  const resetState = (): void => {
    opSeqRef.current += 1
    setError(null)
    setPendingExport(null)
    setPendingImport(null)
    setImportMode('merge')
    setIncludeShellRules(false)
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
    toast.success(
      redacted
        ? t('pelago.snapshot.exportedRedactedToast', 'Exported redacted .pelago.json snapshot.')
        : t('pelago.snapshot.exportedToast', 'Exported clean .pelago.json snapshot.')
    )
    if (skippedRuleCount > 0) {
      toast.warning(
        t(
          'pelago.snapshot.skippedLegacyRulesToast',
          'Skipped {{count}} incompatible legacy event rule(s) during export.',
          { count: skippedRuleCount }
        )
      )
    }
  }

  const handleExport = async (): Promise<void> => {
    if (busy) {
      return
    }
    setPendingImport(null)
    await runBusyOp(
      'export',
      t('pelago.snapshot.exportFailed', 'Failed to export company snapshot.'),
      async (stillCurrent) => {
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
      }
    )
  }

  const refreshImportDiff = async (
    snapshot: PelagoCompanySnapshot,
    fileName: string,
    secretFindings: PelagoSnapshotSecretFinding[],
    nextMode: PelagoSnapshotImportMode,
    nextShell: boolean,
    seqOverride?: number
  ): Promise<void> => {
    await runBusyOp(
      'preview',
      t('pelago.snapshot.previewFailed', 'Failed to compute snapshot diff preview.'),
      async (stillCurrent) => {
        const diff = await previewPelagoSnapshotImport(snapshot, target, nextMode, nextShell)
        if (stillCurrent()) {
          setImportMode(nextMode)
          setIncludeShellRules(nextShell)
          setPendingImport({ fileName, snapshot, secretFindings, diff })
        }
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
    setPendingImport(null)
    if (file.size > PELAGO_SNAPSHOT_MAX_BYTES) {
      setError(t('pelago.snapshot.fileTooLarge', 'Snapshot file exceeds the 2 MB size limit.'))
      return
    }
    await runBusyOp(
      'preview',
      t('pelago.snapshot.previewFailed', 'Failed to compute snapshot diff preview.'),
      async (stillCurrent) => {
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
          setIncludeShellRules(false)
          setPendingImport({
            fileName: file.name,
            snapshot: parsed.snapshot,
            secretFindings: parsed.secretFindings,
            diff
          })
        }
      }
    )
  }

  const handleApplyImport = async (): Promise<void> => {
    if (!pendingImport || busy) {
      return
    }
    const { snapshot } = pendingImport
    const appliedMode = importMode
    const appliedShell = includeShellRules
    await runBusyOp(
      'apply',
      t('pelago.snapshot.importFailed', 'Failed to import company snapshot.'),
      async (stillCurrent) => {
        const summary = await applyPelagoSnapshotImport({
          incoming: snapshot,
          target,
          mode: appliedMode,
          includeShellRules: appliedShell
        })
        if (!stillCurrent()) {
          return
        }
        toast.success(
          t(
            'pelago.snapshot.importedToast',
            'Imported snapshot ({{depts}} departments, {{rules}} rules, {{facts}} shared facts).',
            {
              depts: summary.departmentsApplied,
              rules: summary.rulesApplied,
              facts: summary.factsAdded
            }
          )
        )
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
    fileInputRef,
    busyAction,
    busy,
    error,
    pendingExport,
    setPendingExport,
    pendingImport,
    importMode,
    includeShellRules,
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
