// Bot Governance Audit log card with snapshot diff viewer and 1-click rollback.
import { useEffect, useRef, useState } from 'react'
import { History, Loader2, RotateCcw } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { runWithFinally } from '@/lib/run-with-finally'
import type { PelagoGovernanceAuditRecord } from '../../../../shared/ztc-bots/pelago-governance-contract'
import {
  formatGovernanceDateTime,
  formatGovernanceReason,
  formatGovernanceRecordDisplay,
  formatPrettyJson,
  isAuditEntryIrreversible
} from './pelago-governance-format'
import { rollbackPelagoAudit, type PelagoOrgRpcTarget } from './pelago-org-client'

export function canRollbackAuditEntry(entry: PelagoGovernanceAuditRecord): boolean {
  if (entry.rolledBackAt !== null) {
    return false
  }
  if (isAuditEntryIrreversible(entry)) {
    return false
  }
  return (
    entry.beforeJson !== null ||
    (entry.action === 'bot.create' && entry.targetId.trim().length > 0)
  )
}

export function PelagoGovernanceAuditCard({
  target,
  audits,
  onChanged
}: {
  target: PelagoOrgRpcTarget
  audits: readonly PelagoGovernanceAuditRecord[]
  onChanged: () => Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
  const locale = useIntlLocale()
  const [busyIds, setBusyIds] = useState<ReadonlySet<string>>(() => new Set())
  const busyIdsRef = useRef<Set<string>>(new Set())
  const mountedRef = useRef(true)
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])
  const [confirmRollbackId, setConfirmRollbackId] = useState<string | null>(null)
  const [expandedAuditId, setExpandedAuditId] = useState<string | null>(null)

  const handleRollback = async (auditId: string) => {
    if (busyIdsRef.current.has(auditId)) {
      return
    }
    busyIdsRef.current.add(auditId)
    setBusyIds(new Set(busyIdsRef.current))
    await runWithFinally(
      async () => {
        try {
          const res = await rollbackPelagoAudit(auditId, target)
          if (mountedRef.current) {
            setConfirmRollbackId((cur) => (cur === auditId ? null : cur))
          }
          const detail = res.rollbackDetail
          const successMsg =
            detail?.kind === 'file_restored' && detail.path
              ? t('ztc.org.audit.rolledBackFileRestored', 'Restored previous version of {{path}}.', {
                  path: detail.path
                })
              : detail?.kind === 'file_removed' && detail.path
                ? t('ztc.org.audit.rolledBackFileRemoved', 'Removed newly created file {{path}}.', {
                    path: detail.path
                  })
                : detail?.kind === 'git_reverted' && detail.branch
                  ? t(
                      'ztc.org.audit.rolledBackGitReverted',
                      'Reverted commit on branch {{branch}}{{commit}}.',
                      {
                        branch: detail.branch,
                        commit: detail.revertCommit ? ` (${detail.revertCommit.slice(0, 7)})` : ''
                      }
                    )
                  : t('ztc.org.audit.rolledBackToast', 'Rolled back to previous snapshot.')
          toast.success(successMsg)
          await Promise.resolve(onChanged()).catch(() => undefined)
        } catch (err) {
          toast.error(
            err instanceof Error
              ? err.message
              : t('ztc.org.audit.rollbackFailed', 'Rollback failed.')
          )
        }
      },
      () => {
        busyIdsRef.current.delete(auditId)
        if (mountedRef.current) {
          setBusyIds(new Set(busyIdsRef.current))
        }
      }
    )
  }

  return (
    <Card size="sm" className="@container min-w-0 overflow-hidden">
      <CardHeader>
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <History className="size-4 shrink-0 text-primary" aria-hidden />
            <div className="min-w-0">
              <CardTitle>
                {t('ztc.org.audit.title', 'Governance & Execution Audit (Real Rollback)')}
              </CardTitle>
              <CardDescription>
                {t(
                  'ztc.org.audit.desc',
                  'Tracks employee configuration edits, project/shared file writes, isolated branch commits, and external commands — with 1-click real rollback for files and branches.'
                )}
              </CardDescription>
            </div>
          </div>
          <Badge variant="secondary">{audits.length}</Badge>
        </div>
      </CardHeader>
      <CardContent>
        <div className="scrollbar-sleek flex min-w-0 max-h-[30rem] flex-col gap-2 overflow-x-hidden overflow-y-auto">
          {audits.length === 0 ? (
            <p className="py-3 text-center text-xs text-muted-foreground">
              {t('ztc.org.audit.empty', 'No governance or execution audit records yet.')}
            </p>
          ) : (
            audits.map((entry) => {
              const busy = busyIds.has(entry.auditId)
              const confirmingRollback = confirmRollbackId === entry.auditId
              const expanded = expandedAuditId === entry.auditId
              const canRollback = canRollbackAuditEntry(entry)
              const irreversible = entry.rolledBackAt === null && isAuditEntryIrreversible(entry)
              const hasSnapshot = entry.beforeJson !== null || entry.afterJson !== null
              const display = formatGovernanceRecordDisplay(entry, t)
              const localizedReason = formatGovernanceReason(entry.reason, false, t)
              return (
                <div
                  key={entry.auditId}
                  data-pelago-audit-id={entry.auditId}
                  className="flex shrink-0 min-w-0 flex-col gap-1.5 overflow-hidden rounded-lg border border-border/70 bg-muted/15 px-2.5 py-2"
                >
                  <div className="flex min-w-0 flex-wrap items-start justify-between gap-1.5">
                    <div className="min-w-0 flex-1 basis-36 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-1">
                        <Badge variant="secondary" className="max-w-full">
                          <span className="truncate">
                            {entry.actorKind === 'bot'
                              ? (entry.actorBotName ??
                                entry.actorBotId ??
                                t('ztc.org.audit.botActorFallback', 'Bot'))
                              : t('ztc.org.ownerLabel', 'Owner')}
                          </span>
                        </Badge>
                        <Badge variant="outline" className="max-w-full">
                          <span className="truncate">{display.actionLabel}</span>
                        </Badge>
                        <span className="text-2xs text-muted-foreground tabular-nums">
                          {formatGovernanceDateTime(entry.createdAt, locale)}
                        </span>
                      </div>
                      <div
                        className="line-clamp-2 min-w-0 break-words text-xs text-foreground"
                        title={display.summary}
                      >
                        {display.summary}
                      </div>
                      {localizedReason ? (
                        <div
                          className="line-clamp-2 min-w-0 break-words text-2xs text-muted-foreground"
                          title={localizedReason}
                        >
                          {localizedReason}
                        </div>
                      ) : null}
                    </div>
                    <div className="flex shrink-0 flex-wrap items-center gap-1">
                      {hasSnapshot ? (
                        <Button
                          type="button"
                          size="xs"
                          variant="ghost"
                          aria-expanded={expanded}
                          onClick={() => setExpandedAuditId(expanded ? null : entry.auditId)}
                        >
                          {expanded
                            ? t('ztc.org.audit.hideDiff', 'Hide')
                            : t('ztc.org.audit.showDiff', 'Snapshot')}
                        </Button>
                      ) : null}
                      {entry.rolledBackAt !== null ? (
                        <Badge variant="outline">
                          {t('ztc.org.audit.rolledBack', 'Rolled back')}
                        </Badge>
                      ) : canRollback ? (
                        confirmingRollback ? (
                          <>
                            <Button
                              type="button"
                              size="xs"
                              variant="destructive"
                              disabled={busy}
                              onClick={() => void handleRollback(entry.auditId)}
                            >
                              {busy ? (
                                <Loader2
                                  className="size-3 animate-spin motion-reduce:animate-none"
                                  aria-hidden
                                />
                              ) : (
                                <RotateCcw className="size-3" aria-hidden />
                              )}
                              <span>{t('ztc.org.audit.confirmRollback', 'Confirm Rollback')}</span>
                            </Button>
                            <Button
                              type="button"
                              size="xs"
                              variant="ghost"
                              disabled={busy}
                              onClick={() => setConfirmRollbackId(null)}
                            >
                              {t('ztc.cards.cancel', 'Cancel')}
                            </Button>
                          </>
                        ) : (
                          <Button
                            type="button"
                            size="xs"
                            variant="outline"
                            disabled={busy}
                            onClick={() => setConfirmRollbackId(entry.auditId)}
                          >
                            {busy ? (
                              <Loader2
                                className="size-3 animate-spin motion-reduce:animate-none"
                                aria-hidden
                              />
                            ) : (
                              <RotateCcw className="size-3" aria-hidden />
                            )}
                            <span>{t('ztc.org.audit.rollback', 'Rollback')}</span>
                          </Button>
                        )
                      ) : irreversible ? (
                        <Badge
                          variant="secondary"
                          data-pelago-audit-irreversible=""
                          title={t(
                            'ztc.org.audit.irreversibleHint',
                            'External or terminal action cannot be automatically rolled back.'
                          )}
                        >
                          {t('ztc.org.audit.irreversibleBadge', 'Irreversible')}
                        </Badge>
                      ) : null}
                    </div>
                  </div>
                  {expanded ? (
                    <div className="grid min-w-0 grid-cols-1 gap-2 border-t border-border/60 pt-2 @lg:grid-cols-2">
                      <div className="min-w-0">
                        <div className="mb-1 text-3xs font-medium text-muted-foreground">
                          {t('ztc.org.audit.beforeLabel', 'Before')}
                        </div>
                        <pre className="scrollbar-sleek max-h-40 overflow-x-auto overflow-y-auto whitespace-pre-wrap break-words rounded-md bg-background/80 p-2 font-mono text-3xs text-foreground">
                          {formatPrettyJson(entry.beforeJson)}
                        </pre>
                      </div>
                      <div className="min-w-0">
                        <div className="mb-1 text-3xs font-medium text-muted-foreground">
                          {t('ztc.org.audit.afterLabel', 'After')}
                        </div>
                        <pre className="scrollbar-sleek max-h-40 overflow-x-auto overflow-y-auto whitespace-pre-wrap break-words rounded-md bg-background/80 p-2 font-mono text-3xs text-foreground">
                          {formatPrettyJson(entry.afterJson)}
                        </pre>
                      </div>
                    </div>
                  ) : null}
                </div>
              )
            })
          )}
        </div>
      </CardContent>
    </Card>
  )
}
