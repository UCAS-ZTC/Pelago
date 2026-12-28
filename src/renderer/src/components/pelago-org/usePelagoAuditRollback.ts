// Host-safe state and execution hook for PelagoGovernanceAuditCard rollbacks and conflict previews.
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import { runWithFinally } from '@/lib/run-with-finally'
import type {
  PelagoAuditRollbackPreview,
  PelagoGovernanceAuditRecord,
  PelagoRollbackDetail
} from '../../../../shared/ztc-bots/pelago-governance-contract'
import {
  previewPelagoAuditRollback,
  rollbackPelagoAudit,
  type PelagoOrgRpcTarget
} from './pelago-org-client'

export function usePelagoAuditRollback({
  target,
  onChanged
}: {
  target: PelagoOrgRpcTarget
  onChanged: () => Promise<void>
}) {
  const t = useTranslate()
  const [busyIds, setBusyIds] = useState<ReadonlySet<string>>(() => new Set())
  const busyIdsRef = useRef<Set<string>>(new Set())
  const mountedRef = useRef(true)
  const targetKey = target.kind === 'environment' ? `env:${target.environmentId}` : 'local'
  const targetKeyRef = useRef(targetKey)
  useLayoutEffect(() => {
    targetKeyRef.current = targetKey
  }, [targetKey])
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])
  const [confirmRollbackId, setConfirmRollbackId] = useState<string | null>(null)
  const [expandedAuditId, setExpandedAuditId] = useState<string | null>(null)
  const [conflictPreview, setConflictPreview] = useState<PelagoAuditRollbackPreview | null>(null)
  const [refreshingPreview, setRefreshingPreview] = useState(false)
  const [prevTargetKey, setPrevTargetKey] = useState(targetKey)
  if (prevTargetKey !== targetKey) {
    setPrevTargetKey(targetKey)
    setConfirmRollbackId(null)
    setExpandedAuditId(null)
    setConflictPreview(null)
    setRefreshingPreview(false)
    busyIdsRef.current.clear()
    setBusyIds(new Set())
  }

  const formatRollbackSuccessToast = (detail: PelagoRollbackDetail | undefined): string => {
    if (detail?.backupDisplayPath && detail.path) {
      return t(
        'ztc.org.audit.conflict.restoredWithBackupToast',
        'Backed up current copy ({{backup}}) and restored {{path}}.',
        { backup: detail.backupDisplayPath, path: detail.path }
      )
    }
    return detail?.kind === 'file_restored' && detail.path
      ? t('ztc.org.audit.rolledBackFileRestored', 'Restored previous version of {{path}}.', { path: detail.path })
      : detail?.kind === 'file_removed' && detail.path
        ? t('ztc.org.audit.rolledBackFileRemoved', 'Removed newly created file {{path}}.', { path: detail.path })
        : detail?.kind === 'git_reverted' && detail.branch
          ? t('ztc.org.audit.rolledBackGitReverted', 'Reverted commit on branch {{branch}}{{commit}}.', {
              branch: detail.branch,
              commit: detail.revertCommit ? ` (${detail.revertCommit.slice(0, 7)})` : ''
            })
          : t('ztc.org.audit.rolledBackToast', 'Undone. The content is back to what it was before.')
  }

  const refreshConflictPreview = async (
    auditId: string,
    runTarget = target,
    callTargetKey = targetKey
  ) => {
    if (refreshingPreview) {
      return
    }
    setRefreshingPreview(true)
    await runWithFinally(
      async () => {
        try {
          const { preview } = await previewPelagoAuditRollback(auditId, runTarget)
          if (!mountedRef.current || targetKeyRef.current !== callTargetKey) {
            return
          }
          if (preview.status === 'conflict') {
            setConflictPreview(preview)
          } else if (preview.status === 'unavailable') {
            setConflictPreview(null)
            toast.error(
              preview.unavailableReason ?? t('ztc.org.audit.rollbackFailed', 'Rollback failed.')
            )
          } else {
            setConflictPreview(null)
            toast.info(
              t(
                'ztc.org.audit.conflict.resolvedReadyToast',
                'Conflict cleared — you can run standard 1-click rollback now.'
              )
            )
          }
        } catch (err) {
          if (mountedRef.current && targetKeyRef.current === callTargetKey) {
            toast.error(
              err instanceof Error
                ? err.message
                : t('ztc.org.audit.rollbackFailed', 'Rollback failed.')
            )
          }
        }
      },
      () => {
        if (mountedRef.current && targetKeyRef.current === callTargetKey) {
          setRefreshingPreview(false)
        }
      }
    )
  }

  const executeRollback = async (
    entry: Pick<PelagoGovernanceAuditRecord, 'auditId' | 'action'>,
    options?: {
      conflictStrategy?: 'abort' | 'backup_and_restore'
      expectedLiveSha256?: string | null
    }
  ) => {
    const { auditId } = entry
    if (busyIdsRef.current.has(auditId)) {
      return
    }
    const runTarget = target
    const callTargetKey = targetKey
    busyIdsRef.current.add(auditId)
    setBusyIds(new Set(busyIdsRef.current))
    await runWithFinally(
      async () => {
        try {
          if (
            !options?.conflictStrategy &&
            (entry.action === 'exec.file_write' || entry.action === 'exec.file_delete')
          ) {
            const { preview } = await previewPelagoAuditRollback(auditId, runTarget)
            if (!mountedRef.current || targetKeyRef.current !== callTargetKey) {
              return
            }
            if (preview.status === 'conflict') {
              setConfirmRollbackId((cur) => (cur === auditId ? null : cur))
              setConflictPreview(preview)
              return
            }
            if (preview.status === 'unavailable' && preview.unavailableReason) {
              toast.error(preview.unavailableReason)
              return
            }
          }
          const res = options
            ? await rollbackPelagoAudit(auditId, runTarget, options)
            : await rollbackPelagoAudit(auditId, runTarget)
          if (!mountedRef.current || targetKeyRef.current !== callTargetKey) {
            return
          }
          setConfirmRollbackId((cur) => (cur === auditId ? null : cur))
          setConflictPreview((cur) => (cur?.auditId === auditId ? null : cur))
          toast.success(formatRollbackSuccessToast(res.rollbackDetail))
          await Promise.resolve(onChanged()).catch(() => undefined)
        } catch (err) {
          if (!mountedRef.current || targetKeyRef.current !== callTargetKey) {
            return
          }
          const message =
            err instanceof Error
              ? err.message
              : t('ztc.org.audit.rollbackFailed', 'Rollback failed.')
          toast.error(message)
          if (
            options?.conflictStrategy === 'backup_and_restore' &&
            /changed again|refresh/i.test(message)
          ) {
            void refreshConflictPreview(auditId, runTarget, callTargetKey)
          }
        }
      },
      () => {
        if (targetKeyRef.current === callTargetKey) {
          busyIdsRef.current.delete(auditId)
          if (mountedRef.current) {
            setBusyIds(new Set(busyIdsRef.current))
          }
        }
      }
    )
  }

  return {
    busyIds,
    confirmRollbackId,
    setConfirmRollbackId,
    expandedAuditId,
    setExpandedAuditId,
    conflictPreview,
    setConflictPreview,
    refreshingPreview,
    refreshConflictPreview,
    executeRollback
  }
}
