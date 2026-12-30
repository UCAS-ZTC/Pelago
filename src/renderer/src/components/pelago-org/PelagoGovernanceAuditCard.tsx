// Bot Governance Audit log card with snapshot diff viewer and 1-click rollback.
import { History, Loader2, RotateCcw } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { proposalActorWords } from '@/lib/pelago-memory-source'
import type { PelagoGovernanceAuditRecord } from '../../../../shared/ztc-bots/pelago-governance-contract'
import { PelagoAuditRollbackConflictDialog } from './PelagoAuditRollbackConflictDialog'
import { PelagoAuditShellChangesBox } from './PelagoAuditShellChangesBox'
import { formatAuditRolledBackBadge } from './pelago-audit-undo-format'
import {
  extractShellWorkspaceChanges,
  formatGovernanceDateTime,
  formatGovernanceReason,
  formatGovernanceRecordDisplay,
  formatPrettyJson,
  isAuditEntryIrreversible
} from './pelago-governance-format'
import type { PelagoOrgRpcTarget } from './pelago-org-client'
import { usePelagoAuditRollback } from './usePelagoAuditRollback'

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
  botNameById,
  onChanged
}: {
  target: PelagoOrgRpcTarget
  audits: readonly PelagoGovernanceAuditRecord[]
  botNameById?: ReadonlyMap<string, string>
  onChanged: () => Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
  const locale = useIntlLocale()
  const {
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
  } = usePelagoAuditRollback({ target, onChanged })

  return (
    <Card size="sm" className="@container min-w-0 overflow-hidden">
      <CardHeader>
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <History className="size-4 shrink-0 text-primary" aria-hidden />
            <div className="min-w-0">
              <CardTitle>
                {t('ztc.org.audit.title', 'What employees changed (you can undo it)')}
              </CardTitle>
              <CardDescription>
                {t(
                  'ztc.org.audit.desc',
                  'Lists changed settings, files and code, and the commands that were run. File and code changes can be undone with one click.'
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
              {t('ztc.org.audit.empty', 'Employees have not changed anything yet.')}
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
              const approvedBy =
                display.approvedProposalId && entry.authorizedByBotId
                  ? botNameById?.get(entry.authorizedByBotId)
                  : undefined
              const localizedReason = formatGovernanceReason(entry.reason, false, t)
              const shellChanges =
                entry.action === 'exec.shell' ? extractShellWorkspaceChanges(entry.afterJson) : null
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
                              ? (entry.actorBotName
                                ? proposalActorWords(entry.actorBotName)
                                : t('ztc.org.audit.botActorFallback', 'Bot'))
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
                      {approvedBy ? (
                        <div className="min-w-0 break-words text-2xs text-muted-foreground">
                          {t('ztc.org.audit.approvedBy', 'Approved by {{name}}', {
                            name: approvedBy
                          })}
                        </div>
                      ) : null}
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
                          {formatAuditRolledBackBadge(entry, audits, t)}
                        </Badge>
                      ) : canRollback ? (
                        confirmingRollback ? (
                          <>
                            <Button
                              type="button"
                              size="xs"
                              variant="destructive"
                              disabled={busy}
                              onClick={() => void executeRollback(entry)}
                            >
                              {busy ? (
                                <Loader2
                                  className="size-3 animate-spin motion-reduce:animate-none"
                                  aria-hidden
                                />
                              ) : (
                                <RotateCcw className="size-3" aria-hidden />
                              )}
                              <span>{t('ztc.org.audit.confirmRollback', 'Undo this change')}</span>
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
                            'What a command or external tool changed cannot be undone automatically.'
                          )}
                        >
                          {t('ztc.org.audit.irreversibleBadge', 'Cannot be undone automatically')}
                        </Badge>
                      ) : null}
                    </div>
                  </div>
                  {shellChanges ? <PelagoAuditShellChangesBox changes={shellChanges} /> : null}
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
      <PelagoAuditRollbackConflictDialog
        preview={conflictPreview}
        busy={conflictPreview !== null && busyIds.has(conflictPreview.auditId)}
        refreshing={refreshingPreview}
        onClose={() => setConflictPreview(null)}
        onRefreshPreview={() => {
          if (conflictPreview) {
            void refreshConflictPreview(conflictPreview.auditId)
          }
        }}
        onConfirmBackupAndRestore={() => {
          if (!conflictPreview) {
            return
          }
          const targetAudit = audits.find((a) => a.auditId === conflictPreview.auditId)
          void executeRollback(
            targetAudit ?? { auditId: conflictPreview.auditId, action: 'exec.file_write' },
            {
              conflictStrategy: 'backup_and_restore',
              expectedLiveSha256: conflictPreview.liveSha256
            }
          )
        }}
      />
    </Card>
  )
}
