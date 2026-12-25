// State and race-safe async controller for PelagoCompanySnapshotDialog.
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import { runWithFinally } from '@/lib/run-with-finally'
import {
  PELAGO_SNAPSHOT_MAX_BYTES,
  parsePelagoCompanySnapshot,
  type PelagoCompanySnapshot,
  type PelagoSnapshotImportMode,
  type PelagoSnapshotSecretFinding
} from '../../../../shared/ztc-bots/pelago-company-snapshot-schema'
import {
  formatSnapshotExportToasts,
  formatSnapshotImportedToast,
  type SnapshotExportTruncationCounts
} from './pelago-company-snapshot-patch'
import {
  applyPelagoSnapshotImport,
  exportPelagoCompanySnapshotFromHost,
  previewPelagoSnapshotImport,
  triggerSnapshotDownload,
  type PelagoSnapshotPreviewSummary
} from './pelago-company-snapshot-client'
import type { PelagoOrgRpcTarget } from './pelago-org-client'

export type SnapshotBusyAction = 'export' | 'preview' | 'apply' | null
export type PendingSnapshotExport = {
  snapshot: PelagoCompanySnapshot
  findings: PelagoSnapshotSecretFinding[]
  skippedRuleCount: number
  truncatedBotsCount?: number
  truncatedTopicsCount?: number
  truncatedSkillsCount?: number
}
export type PendingSnapshotImport = {
  fileName: string
  snapshot: PelagoCompanySnapshot
  secretFindings: PelagoSnapshotSecretFinding[]
  diff: PelagoSnapshotPreviewSummary
}

type SnapshotOptIns = {
  shell: boolean
  privateNet: boolean
  autonomous: boolean
  resetOriginBoundKeys: boolean
}

const DEFAULT_OPT_INS: SnapshotOptIns = {
  shell: false,
  privateNet: false,
  autonomous: false,
  resetOriginBoundKeys: false
}

export function usePelagoCompanySnapshotDialog(props: {
  open: boolean
  target: PelagoOrgRpcTarget
  onOpenChange: (open: boolean) => void
  onImported?: () => Promise<void> | void
}) {
  const { open, target, onOpenChange, onImported } = props
  const t = useTranslate()
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const targetKey = target.kind === 'environment' ? `env:${target.environmentId}` : 'local'
  const targetKeyRef = useRef(targetKey)
  const mountedRef = useRef(true)
  const opSeqRef = useRef(0)

  useLayoutEffect(() => { targetKeyRef.current = targetKey }, [targetKey])
  useEffect(() => {
    mountedRef.current = true
    return () => { mountedRef.current = false }
  }, [])
  useEffect(() => { opSeqRef.current += 1 }, [targetKey, open])

  const [busyAction, setBusyAction] = useState<SnapshotBusyAction>(null)
  const [error, setError] = useState<string | null>(null)
  const [pendingExport, setPendingExport] = useState<PendingSnapshotExport | null>(null)
  const [pendingImport, setPendingImport] = useState<PendingSnapshotImport | null>(null)
  const [importMode, setImportMode] = useState<PelagoSnapshotImportMode>('merge')
  const [optIns, setOptIns] = useState<SnapshotOptIns>(DEFAULT_OPT_INS)
  const clearFlags = (): void => { setPendingImport(null); setOptIns(DEFAULT_OPT_INS) }
  const resetTransientFields = (): void => {
    setError(null)
    setPendingExport(null)
    setImportMode('merge')
    clearFlags()
  }
  const [prevScope, setPrevScope] = useState({ targetKey, open })
  if (prevScope.targetKey !== targetKey || prevScope.open !== open) {
    setPrevScope({ targetKey, open })
    if (prevScope.targetKey !== targetKey || !open) {
      setBusyAction(null)
      resetTransientFields()
    }
  }
  const busy = busyAction !== null
  const isCurrent = (seq: number, key: string): boolean =>
    mountedRef.current && opSeqRef.current === seq && targetKeyRef.current === key
  const resetState = (): void => {
    opSeqRef.current += 1
    resetTransientFields()
    if (fileInputRef.current) { fileInputRef.current.value = '' }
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
          if (isStillCurrent()) { setError(err instanceof Error ? err.message : fallbackError) }
        }
      },
      () => {
        const shouldClear = clearOnKeyMatchOnly
          ? mountedRef.current && targetKeyRef.current === startedKey
          : isStillCurrent()
        if (shouldClear) { setBusyAction(null) }
      }
    )
  }

  const notifyExportSuccess = (
    redacted: boolean,
    skippedRuleCount: number,
    truncation?: SnapshotExportTruncationCounts
  ): void => {
    const msgs = formatSnapshotExportToasts(t, redacted, skippedRuleCount, truncation)
    toast.success(msgs.success)
    if (msgs.warning) { toast.warning(msgs.warning) }
  }

  const handleExport = async (): Promise<void> => {
    if (busy) { return }
    clearFlags()
    const errText = t('pelago.snapshot.exportFailed', 'Failed to export company snapshot.')
    await runBusyOp('export', errText, async (stillCurrent) => {
      const result = await exportPelagoCompanySnapshotFromHost(target)
      if (!stillCurrent()) { return }
      if (result.findings.length > 0) { setPendingExport(result); return }
      triggerSnapshotDownload(result.snapshot, false)
      notifyExportSuccess(false, result.skippedRuleCount, result)
    })
  }

  const refreshImportDiff = async (
    snapshot: PelagoCompanySnapshot,
    fileName: string,
    secretFindings: PelagoSnapshotSecretFinding[],
    nextMode: PelagoSnapshotImportMode,
    nextShell: boolean,
    nextAutonomous = false,
    seqOverride?: number,
    nextPrivateNet?: boolean,
    nextResetOriginBoundKeys?: boolean
  ): Promise<void> => {
    const modeChanged = nextMode !== importMode
    const effectivePrivateNet = modeChanged ? false : (nextPrivateNet ?? optIns.privateNet)
    const effectiveResetOrigin =
      modeChanged || nextMode !== 'replace' ? false : (nextResetOriginBoundKeys ?? optIns.resetOriginBoundKeys)
    const errText = t('pelago.snapshot.previewFailed', 'Failed to compute snapshot diff preview.')
    await runBusyOp(
      'preview',
      errText,
      async (stillCurrent) => {
        const diff = await previewPelagoSnapshotImport(snapshot, target, nextMode, nextShell, {
          includeAutonomousPolicy: nextAutonomous,
          includePrivateNetwork: effectivePrivateNet,
          resetOriginBoundKeys: effectiveResetOrigin
        })
        if (!stillCurrent()) { return }
        setImportMode(nextMode)
        setOptIns({
          shell: nextShell,
          privateNet:
            modeChanged || diff.modelFabricPrivateNetworkCount + diff.a2aPeersPrivateNetworkCount === 0
              ? false
              : effectivePrivateNet,
          autonomous: modeChanged || !diff.autonomousPolicyEscalation ? false : nextAutonomous,
          resetOriginBoundKeys:
            modeChanged || nextMode !== 'replace' || diff.modelFabricOriginResetProviderIds.length === 0
              ? false
              : effectiveResetOrigin
        })
        setPendingImport({ fileName, snapshot, secretFindings, diff })
      },
      seqOverride
    )
  }

  const updatePreviewOptIn = (key: 'privateNet' | 'resetOriginBoundKeys', value: boolean): void => {
    if (value === optIns[key] || busy) { return }
    if (!pendingImport) {
      setOptIns((prev) => ({ ...prev, [key]: value }))
      return
    }
    const nextPrivateNet = key === 'privateNet' ? value : optIns.privateNet
    const nextResetOrigin = key === 'resetOriginBoundKeys' ? value : optIns.resetOriginBoundKeys
    void refreshImportDiff(
      pendingImport.snapshot, pendingImport.fileName, pendingImport.secretFindings,
      importMode, optIns.shell, optIns.autonomous, undefined, nextPrivateNet, nextResetOrigin
    )
  }

  const handleFilePicked = async (event: React.ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file || busy) { return }
    setPendingExport(null)
    clearFlags()
    if (file.size > PELAGO_SNAPSHOT_MAX_BYTES) {
      setError(t('pelago.snapshot.fileTooLarge', 'Snapshot file exceeds the 2 MB size limit.'))
      return
    }
    const errText = t('pelago.snapshot.previewFailed', 'Failed to compute snapshot diff preview.')
    await runBusyOp('preview', errText, async (stillCurrent) => {
      const text = await file.text()
      if (!stillCurrent()) { return }
      const parsed = parsePelagoCompanySnapshot(text)
      if (!parsed.ok) { setError(parsed.error); return }
      const diff = await previewPelagoSnapshotImport(parsed.snapshot, target, importMode, false, {
        includePrivateNetwork: false, resetOriginBoundKeys: false
      })
      if (stillCurrent()) {
        setPendingImport({ fileName: file.name, snapshot: parsed.snapshot, secretFindings: parsed.secretFindings, diff })
      }
    })
  }

  const handleApplyImport = async (): Promise<void> => {
    if (!pendingImport || busy) { return }
    const errText = t('pelago.snapshot.importFailed', 'Failed to import company snapshot.')
    await runBusyOp(
      'apply',
      errText,
      async (stillCurrent) => {
        const summary = await applyPelagoSnapshotImport({
          incoming: pendingImport.snapshot, target, mode: importMode,
          includeShellRules: optIns.shell,
          includePrivateNetwork: optIns.privateNet,
          includeAutonomousPolicy: optIns.autonomous,
          resetOriginBoundKeys: importMode === 'replace' && optIns.resetOriginBoundKeys
        })
        if (!stillCurrent()) { return }
        toast.success(formatSnapshotImportedToast(t, summary))
        if (summary.providersSkippedOriginProtected > 0) {
          toast.info(
            t(
              'pelago.org.snapshot.originResetSkippedSummary',
              'Skipped {{count}} origin-protected provider(s) to keep saved API keys safe.',
              { count: summary.providersSkippedOriginProtected }
            )
          )
        }
        if (summary.unresolvedRuleRefs > 0 || summary.unresolvedPipelineRefs > 0) {
          toast.warning(
            t(
              'pelago.snapshot.unresolvedCrossHostRefsToast',
              'Imported with {{rules}} unresolved event rule target(s) and {{pipelines}} unresolved pipeline target(s) — please review bindings.',
              { rules: summary.unresolvedRuleRefs, pipelines: summary.unresolvedPipelineRefs }
            )
          )
        }
        resetState()
        onOpenChange(false)
        await Promise.resolve(onImported?.()).catch(() => {})
      },
      undefined,
      true
    )
  }

  const handleRedactAndExport = (): void => {
    if (!pendingExport) { return }
    try {
      const { snapshot, skippedRuleCount, ...truncation } = pendingExport
      triggerSnapshotDownload(snapshot, true)
      setPendingExport(null)
      setError(null)
      notifyExportSuccess(true, skippedRuleCount, truncation)
    } catch (err) {
      setError(err instanceof Error ? err.message : t('pelago.snapshot.exportFailed', 'Failed to export company snapshot.'))
    }
  }

  return {
    bindFileInput: (el: HTMLInputElement | null) => { fileInputRef.current = el },
    openFilePicker: () => fileInputRef.current?.click(),
    busyAction, busy, error, pendingExport, setPendingExport, pendingImport, importMode,
    includeShellRules: optIns.shell,
    includePrivateNetwork: optIns.privateNet,
    includeAutonomousPolicy: optIns.autonomous,
    resetOriginBoundKeys: optIns.resetOriginBoundKeys,
    setIncludePrivateNetwork: (v: boolean) => updatePreviewOptIn('privateNet', v),
    setResetOriginBoundKeys: (v: boolean) => updatePreviewOptIn('resetOriginBoundKeys', v),
    closeDialog: () => { if (!busy) { resetState(); onOpenChange(false) } },
    handleExport, handleFilePicked, handleApplyImport, handleRedactAndExport, refreshImportDiff
  }
}
