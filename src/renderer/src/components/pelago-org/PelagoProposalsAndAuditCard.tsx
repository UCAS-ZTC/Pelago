// Pending Owner approval proposals (Mode C / high-risk Mode A) and Bot Governance Audit log with 1-click rollback.
import { useState } from 'react'
import { Check, ChevronDown, ChevronUp, History, RotateCcw, ShieldQuestion, X } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { useIntlLocale, useTranslate, type Translate } from '@/i18n/use-translate'
import { runWithFinally } from '@/lib/run-with-finally'
import type {
  PelagoGovernanceAction,
  PelagoGovernanceAuditRecord,
  PelagoGovernanceProposalRecord
} from '../../../../shared/ztc-bots/pelago-governance-contract'
import {
  decidePelagoProposal,
  rollbackPelagoAudit,
  type PelagoOrgRpcTarget
} from './pelago-org-client'

const ACTION_FALLBACKS: Record<PelagoGovernanceAction, string> = {
  'shared_soul.set': 'Update Shared SOUL',
  'shared_defaults.set': 'Update Shared Defaults',
  'shared_memory.edit': 'Edit Shared Memory',
  'shared_memory.undo': 'Undo Shared Memory',
  'event_rule.upsert': 'Save Event Rule',
  'event_rule.toggle': 'Toggle Event Rule',
  'event_rule.delete': 'Delete Event Rule',
  'bot.org.assign': 'Update Org Assignment',
  'bot.configure': 'Configure Bot',
  'bot.create': 'Create Subordinate Bot',
  'department.upsert': 'Save Department',
  'department.delete': 'Delete Department',
  'department.assign': 'Assign Department Members',
  'department.memory.set': 'Update Department Memory',
  'group_meta.set': 'Update Channel Type',
  'pipeline.upsert': 'Save SOP Pipeline',
  'pipeline.toggle': 'Toggle SOP Pipeline',
  'pipeline.delete': 'Delete SOP Pipeline',
  'pipeline.gate_approval': 'Approve SOP Pipeline Gate'
}

function labelAction(action: PelagoGovernanceAction, t: Translate): string {
  return t(`ztc.org.actions.${action}`, ACTION_FALLBACKS[action] ?? action)
}

function formatDateTime(ms: number, locale: string): string {
  try {
    return new Date(ms).toLocaleString(locale, {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    })
  } catch {
    return String(ms)
  }
}

function formatPrettyJson(raw: string | null): string {
  if (!raw) {
    return '—'
  }
  try {
    return JSON.stringify(JSON.parse(raw), null, 2)
  } catch {
    return raw
  }
}

export function canRollbackAuditEntry(entry: PelagoGovernanceAuditRecord): boolean {
  return (
    entry.rolledBackAt === null &&
    (entry.beforeJson !== null ||
      (entry.action === 'bot.create' && entry.targetId.trim().length > 0))
  )
}

export function PelagoProposalsAndAuditCard({
  target,
  proposals,
  audits,
  onChanged
}: {
  target: PelagoOrgRpcTarget
  proposals: readonly PelagoGovernanceProposalRecord[]
  audits: readonly PelagoGovernanceAuditRecord[]
  onChanged: () => Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
  const locale = useIntlLocale()
  const [busyId, setBusyId] = useState<string | null>(null)
  const [expandedProposalId, setExpandedProposalId] = useState<string | null>(null)
  const [proposalNotes, setProposalNotes] = useState<Record<string, string>>({})
  const [expandedAuditId, setExpandedAuditId] = useState<string | null>(null)

  const handleDecide = async (proposalId: string, decision: 'approved' | 'rejected') => {
    setBusyId(proposalId)
    await runWithFinally(
      async () => {
        try {
          const note = proposalNotes[proposalId]?.trim()
          await decidePelagoProposal({ proposalId, decision, ...(note ? { note } : {}) }, target)
          setProposalNotes((prev) => {
            const copy = { ...prev }
            delete copy[proposalId]
            return copy
          })
          toast.success(
            decision === 'approved'
              ? t('ztc.org.proposals.approvedToast', 'Proposal approved and applied.')
              : t('ztc.org.proposals.rejectedToast', 'Proposal rejected.')
          )
          await onChanged()
        } catch (err) {
          toast.error(
            err instanceof Error ? err.message : t('ztc.org.actionFailed', 'Action failed.')
          )
        }
      },
      () => setBusyId(null)
    )
  }

  const handleRollback = async (auditId: string) => {
    setBusyId(auditId)
    await runWithFinally(
      async () => {
        try {
          await rollbackPelagoAudit(auditId, target)
          toast.success(
            t('ztc.org.audit.rolledBackToast', 'Configuration rolled back to previous snapshot.')
          )
          await onChanged()
        } catch (err) {
          toast.error(
            err instanceof Error
              ? err.message
              : t('ztc.org.audit.rollbackFailed', 'Rollback failed.')
          )
        }
      },
      () => setBusyId(null)
    )
  }

  return (
    <div className="@container">
      <div className="grid grid-cols-1 gap-3 @3xl:grid-cols-2">
        <Card size="sm">
          <CardHeader>
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <ShieldQuestion className="size-4 shrink-0 text-ztc-chart-3" aria-hidden />
                <div className="min-w-0">
                  <CardTitle>{t('ztc.org.proposals.title', 'Pending Owner Approvals')}</CardTitle>
                  <CardDescription>
                    {t(
                      'ztc.org.proposals.desc',
                      'High-risk changes (Mode A) or all bot governance edits (Mode C) appear here for 1-click confirmation.'
                    )}
                  </CardDescription>
                </div>
              </div>
              <Badge variant={proposals.length > 0 ? 'default' : 'secondary'}>
                {proposals.length}
              </Badge>
            </div>
          </CardHeader>
          <CardContent>
            <div className="scrollbar-sleek flex max-h-96 flex-col gap-2 overflow-y-auto">
              {proposals.length === 0 ? (
                <p className="py-3 text-center text-xs text-muted-foreground">
                  {t('ztc.org.proposals.empty', 'No pending proposals awaiting your approval.')}
                </p>
              ) : (
                proposals.map((item) => {
                  const busy = busyId === item.proposalId
                  const expanded = expandedProposalId === item.proposalId
                  return (
                    <div
                      key={item.proposalId}
                      className="flex flex-col gap-1.5 rounded-lg border border-border bg-muted/20 p-2.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge variant="outline">{labelAction(item.action, t)}</Badge>
                          <span className="text-xs font-semibold text-foreground">
                            {item.actorBotName}
                          </span>
                          <span className="text-2xs text-muted-foreground tabular-nums">
                            {formatDateTime(item.createdAt, locale)}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-1">
                          <Button
                            size="xs"
                            variant="ghost"
                            aria-expanded={expanded}
                            onClick={() => setExpandedProposalId(expanded ? null : item.proposalId)}
                          >
                            {expanded ? (
                              <ChevronUp className="size-3" aria-hidden />
                            ) : (
                              <ChevronDown className="size-3" aria-hidden />
                            )}
                            <span>
                              {expanded
                                ? t('ztc.org.proposals.hideDetails', 'Hide')
                                : t('ztc.org.proposals.inspect', 'Inspect')}
                            </span>
                          </Button>
                          <Button
                            size="xs"
                            variant="default"
                            disabled={busy}
                            onClick={() => void handleDecide(item.proposalId, 'approved')}
                          >
                            <Check className="size-3" aria-hidden />
                            <span>{t('ztc.org.proposals.approve', 'Approve')}</span>
                          </Button>
                          <Button
                            size="xs"
                            variant="ghost"
                            disabled={busy}
                            onClick={() => void handleDecide(item.proposalId, 'rejected')}
                          >
                            <X className="size-3" aria-hidden />
                            <span>{t('ztc.org.proposals.reject', 'Reject')}</span>
                          </Button>
                        </div>
                      </div>
                      <div className="text-xs text-foreground">{item.summary}</div>
                      {item.reason ? (
                        <div className="text-2xs text-muted-foreground">{item.reason}</div>
                      ) : null}
                      {expanded ? (
                        <div className="mt-1 flex flex-col gap-2 border-t border-border/60 pt-2">
                          <div className="flex flex-wrap gap-2 text-2xs text-muted-foreground">
                            <span>
                              {t('ztc.org.proposals.targetLabel', 'Target: {{target}}', {
                                target: item.targetId
                              })}
                            </span>
                            {item.delegationId ? (
                              <span className="font-mono">{item.delegationId}</span>
                            ) : null}
                          </div>
                          <pre className="scrollbar-sleek max-h-48 overflow-auto rounded-md bg-background/80 p-2 font-mono text-2xs text-foreground">
                            {formatPrettyJson(item.payloadJson)}
                          </pre>
                          <Input
                            density="compact"
                            value={proposalNotes[item.proposalId] ?? ''}
                            onChange={(e) =>
                              setProposalNotes((prev) => ({
                                ...prev,
                                [item.proposalId]: e.target.value
                              }))
                            }
                            aria-label={t(
                              'ztc.org.proposals.notePlaceholder',
                              'Optional decision note…'
                            )}
                            placeholder={t(
                              'ztc.org.proposals.notePlaceholder',
                              'Optional decision note…'
                            )}
                          />
                        </div>
                      ) : null}
                    </div>
                  )
                })
              )}
            </div>
          </CardContent>
        </Card>

        <Card size="sm" className="@container">
          <CardHeader>
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <History className="size-4 shrink-0 text-primary" aria-hidden />
                <div className="min-w-0">
                  <CardTitle>
                    {t('ztc.org.audit.title', 'Bot Governance Audit & Rollback')}
                  </CardTitle>
                  <CardDescription>
                    {t(
                      'ztc.org.audit.desc',
                      'Every configuration edit executed by bots is captured with a before/after snapshot for 1-click rollback.'
                    )}
                  </CardDescription>
                </div>
              </div>
              <Badge variant="secondary">{audits.length}</Badge>
            </div>
          </CardHeader>
          <CardContent>
            <div className="scrollbar-sleek flex max-h-96 flex-col gap-2 overflow-y-auto">
              {audits.length === 0 ? (
                <p className="py-3 text-center text-xs text-muted-foreground">
                  {t('ztc.org.audit.empty', 'No bot-applied governance edits recorded yet.')}
                </p>
              ) : (
                audits.map((entry) => {
                  const busy = busyId === entry.auditId
                  const expanded = expandedAuditId === entry.auditId
                  const canRollback = canRollbackAuditEntry(entry)
                  const hasSnapshot = entry.beforeJson !== null || entry.afterJson !== null
                  return (
                    <div
                      key={entry.auditId}
                      className="flex flex-col gap-1.5 rounded-lg border border-border/70 bg-muted/15 px-2.5 py-2"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-1.5">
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
                              <span className="truncate">{labelAction(entry.action, t)}</span>
                            </Badge>
                            <span className="text-2xs text-muted-foreground tabular-nums">
                              {formatDateTime(entry.createdAt, locale)}
                            </span>
                          </div>
                          <div className="truncate text-xs text-foreground" title={entry.summary}>
                            {entry.summary}
                          </div>
                          {entry.reason ? (
                            <div
                              className="truncate text-2xs text-muted-foreground"
                              title={entry.reason}
                            >
                              {entry.reason}
                            </div>
                          ) : null}
                        </div>
                        <div className="flex shrink-0 flex-wrap items-center gap-1">
                          {hasSnapshot ? (
                            <Button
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
                            <Button
                              size="xs"
                              variant="outline"
                              disabled={busy}
                              onClick={() => void handleRollback(entry.auditId)}
                            >
                              <RotateCcw className="size-3" aria-hidden />
                              <span>{t('ztc.org.audit.rollback', 'Rollback')}</span>
                            </Button>
                          ) : null}
                        </div>
                      </div>
                      {expanded ? (
                        <div className="grid grid-cols-1 gap-2 border-t border-border/60 pt-2 @lg:grid-cols-2">
                          <div>
                            <div className="mb-1 text-3xs font-medium text-muted-foreground">
                              {t('ztc.org.audit.beforeLabel', 'Before')}
                            </div>
                            <pre className="scrollbar-sleek max-h-40 overflow-auto rounded-md bg-background/80 p-2 font-mono text-3xs text-foreground">
                              {formatPrettyJson(entry.beforeJson)}
                            </pre>
                          </div>
                          <div>
                            <div className="mb-1 text-3xs font-medium text-muted-foreground">
                              {t('ztc.org.audit.afterLabel', 'After')}
                            </div>
                            <pre className="scrollbar-sleek max-h-40 overflow-auto rounded-md bg-background/80 p-2 font-mono text-3xs text-foreground">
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
      </div>
    </div>
  )
}
