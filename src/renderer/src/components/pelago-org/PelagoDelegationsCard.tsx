// Live zero-token event-driven delegation feed showing auto-harvested reports, fail-fast crashes, stalls, rework, and batch status.
import { useState } from 'react'
import {
  Activity,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  RotateCcw,
  XCircle
} from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Textarea } from '@/components/ui/textarea'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { runWithFinally } from '@/lib/run-with-finally'
import type { PelagoDelegationRecord } from '../../../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoDelegationGrantScope } from '../../../../shared/ztc-bots/pelago-org-schema'
import { openDelegationAssigneeSession } from './pelago-delegation-session-open'
import { actOnPelagoDelegationRpc, type PelagoOrgRpcTarget } from './pelago-org-client'

function statusVariant(
  status: PelagoDelegationRecord['status']
): 'default' | 'secondary' | 'destructive' | 'outline' {
  if (status === 'failed' || status === 'escalated' || status === 'stalled') {
    return 'destructive'
  }
  if (status === 'submitted' || status === 'in_progress' || status === 'assigned') {
    return 'default'
  }
  if (status === 'accepted') {
    return 'secondary'
  }
  return 'outline'
}

const GRANT_FALLBACKS: Record<PelagoDelegationGrantScope, string> = {
  manage_own_rules: 'Own Event Rules',
  manage_own_soul: 'Own SOUL',
  manage_shared_hub: 'Shared Hub'
}

function labelGrant(scope: PelagoDelegationGrantScope, t: Translate): string {
  return t(`ztc.org.delegation.grantScopes.${scope}`, GRANT_FALLBACKS[scope] ?? scope)
}

export function PelagoDelegationsCard({
  target,
  delegations,
  botNameById,
  onChanged
}: {
  target: PelagoOrgRpcTarget
  delegations: readonly PelagoDelegationRecord[]
  botNameById: ReadonlyMap<string, string>
  onChanged: () => Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
  const [busyId, setBusyId] = useState<string | null>(null)
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [reworkOpenId, setReworkOpenId] = useState<string | null>(null)
  const [reworkFeedback, setReworkFeedback] = useState('')

  const handleAction = async (
    delegationId: string,
    action: 'accept' | 'reject' | 'cancel',
    feedback?: string
  ) => {
    setBusyId(delegationId)
    await runWithFinally(
      async () => {
        try {
          await actOnPelagoDelegationRpc(
            { delegationId, action, ...(feedback ? { feedback } : {}) },
            target
          )
          if (action === 'reject') {
            setReworkOpenId(null)
            setReworkFeedback('')
            toast.success(
              t('ztc.org.delegation.reworkSent', 'Rework feedback sent to subordinate session.')
            )
          }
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

  const handleOpenSession = (item: PelagoDelegationRecord, assigneeName: string) =>
    openDelegationAssigneeSession({ delegation: item, assigneeName, target, t })

  const labelStatus = (item: PelagoDelegationRecord): string => {
    const map: Record<PelagoDelegationRecord['status'], [string, string]> = {
      assigned: ['ztc.org.delegation.status.assigned', 'Assigned'],
      in_progress: ['ztc.org.delegation.status.inProgress', 'In Progress'],
      submitted: ['ztc.org.delegation.status.submitted', 'Reported'],
      accepted: ['ztc.org.delegation.status.accepted', 'Accepted'],
      rejected: ['ztc.org.delegation.status.rejected', 'Rework'],
      failed: ['ztc.org.delegation.status.failed', 'Failed (Bubbled)'],
      escalated: ['ztc.org.delegation.status.escalated', 'Escalated'],
      stalled: ['ztc.org.delegation.status.stalled', 'Stalled (Watchdog)'],
      canceled: ['ztc.org.delegation.status.canceled', 'Canceled']
    }
    const [key, fallback] = map[item.status]
    return t(key, fallback)
  }

  return (
    <Card size="sm">
      <CardHeader>
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Activity className="size-4 text-ztc-chart-2" />
            <div>
              <CardTitle>
                {t('ztc.org.delegation.title', 'Event-Driven Delegation Supervision (Zero-Token)')}
              </CardTitle>
              <CardDescription>
                {t(
                  'ztc.org.delegation.desc',
                  'Tracks every top-down directive. Silent completions are auto-harvested and failures bubble up to superiors immediately without polling bots.'
                )}
              </CardDescription>
            </div>
          </div>
          <Badge variant="secondary">{delegations.length}</Badge>
        </div>
      </CardHeader>
      <CardContent>
        <div className="scrollbar-sleek flex max-h-96 flex-col gap-2 overflow-y-auto">
          {delegations.length === 0 ? (
            <p className="py-3 text-center text-xs text-muted-foreground">
              {t(
                'ztc.org.delegation.empty',
                'No delegations yet. Click "Dispatch" on any bot above or let your Chief of Staff dispatch tasks via `orca bot dispatch`.'
              )}
            </p>
          ) : (
            delegations.map((item) => {
              const busy = busyId === item.delegationId
              const expanded = expandedId === item.delegationId
              const issuerName = item.issuerBotId
                ? (botNameById.get(item.issuerBotId) ?? item.issuerBotId)
                : t('ztc.org.ownerLabel', 'Owner')
              const assigneeName = botNameById.get(item.assigneeBotId) ?? item.assigneeBotId
              const canAccept = item.status === 'submitted'
              const canReject = item.status === 'submitted' || item.status === 'stalled'
              const canCancel =
                item.status === 'assigned' ||
                item.status === 'in_progress' ||
                item.status === 'stalled' ||
                item.status === 'rejected'
              const notifyLabel =
                item.notifyPolicy === 'fail_fast_cancel'
                  ? t('ztc.org.delegation.notifyPolicies.fail_fast_cancel', 'Fail-Fast Cancel')
                  : item.notifyPolicy === 'batch_all'
                    ? t('ztc.org.delegation.notifyPolicies.batch_all', 'Batch Barrier')
                    : t('ztc.org.delegation.notifyPolicies.each', 'Immediate')

              return (
                <div
                  key={item.delegationId}
                  className="flex flex-col gap-1.5 rounded-lg border border-border/70 bg-muted/15 p-2.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-mono text-2xs text-muted-foreground">
                        {item.delegationId}
                      </span>
                      <Badge variant={statusVariant(item.status)}>{labelStatus(item)}</Badge>
                      {item.autoCaptured ? (
                        <Badge variant="outline">
                          {t('ztc.org.delegation.autoCaptured', 'Auto-Captured')}
                        </Badge>
                      ) : null}
                      {item.revisionCount > 0 ? (
                        <Badge variant="secondary">
                          {t('ztc.org.delegation.revisionBadge', 'Rev {{count}}/{{max}}', {
                            count: item.revisionCount,
                            max: item.maxRevisions
                          })}
                        </Badge>
                      ) : null}
                      {item.batchId ? (
                        <Badge variant="outline">
                          {t('ztc.org.delegation.batchBadge', 'Batch {{id}} · {{policy}}', {
                            id: item.batchId,
                            policy: notifyLabel
                          })}
                        </Badge>
                      ) : null}
                      {item.assigneeSessionId || item.assigneeBotId ? (
                        <button
                          type="button"
                          onClick={() => void handleOpenSession(item, assigneeName)}
                          className="text-left text-xs font-medium text-foreground underline-offset-2 hover:underline focus-visible:rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          {item.title}
                        </button>
                      ) : (
                        <span className="text-xs font-medium text-foreground">{item.title}</span>
                      )}
                    </div>
                    <div className="flex items-center gap-1">
                      {item.assigneeSessionId || item.assigneeBotId ? (
                        <Button
                          size="xs"
                          variant="ghost"
                          onClick={() => void handleOpenSession(item, assigneeName)}
                        >
                          <ExternalLink className="size-3" aria-hidden />
                          <span>
                            {item.assigneeSessionId
                              ? t('pelago.org.delegation.openSession', 'Open Session')
                              : t('pelago.org.delegation.openChat', 'Open Chat')}
                          </span>
                        </Button>
                      ) : null}
                      <Button
                        size="xs"
                        variant="ghost"
                        onClick={() => setExpandedId(expanded ? null : item.delegationId)}
                      >
                        {expanded ? (
                          <ChevronUp className="size-3" />
                        ) : (
                          <ChevronDown className="size-3" />
                        )}
                        <span>{t('ztc.org.delegation.detailsToggle', 'Details')}</span>
                      </Button>
                      {canAccept ? (
                        <Button
                          size="xs"
                          variant="outline"
                          disabled={busy}
                          onClick={() => void handleAction(item.delegationId, 'accept')}
                        >
                          <CheckCircle2 className="size-3" />
                          <span>{t('ztc.org.delegation.accept', 'Accept')}</span>
                        </Button>
                      ) : null}
                      {canReject ? (
                        <Popover
                          open={reworkOpenId === item.delegationId}
                          onOpenChange={(open) => {
                            setReworkOpenId(open ? item.delegationId : null)
                            if (!open) {
                              setReworkFeedback('')
                            }
                          }}
                        >
                          <PopoverTrigger asChild>
                            <Button size="xs" variant="outline" disabled={busy}>
                              <RotateCcw className="size-3" />
                              <span>{t('ztc.org.delegation.rework', 'Request Rework')}</span>
                            </Button>
                          </PopoverTrigger>
                          <PopoverContent align="end" className="w-80">
                            <div className="flex flex-col gap-2 p-3">
                              <div className="text-xs font-semibold text-foreground">
                                {t(
                                  'ztc.org.delegation.reworkTitle',
                                  'Request Rework ({{next}}/{{max}})',
                                  { next: item.revisionCount + 1, max: item.maxRevisions }
                                )}
                              </div>
                              <Textarea
                                rows={3}
                                value={reworkFeedback}
                                onChange={(e) => setReworkFeedback(e.target.value)}
                                placeholder={t(
                                  'ztc.org.delegation.reworkPlaceholder',
                                  'Explain what needs revision or what acceptance check failed…'
                                )}
                              />
                              <div className="flex justify-end gap-1.5">
                                <Button
                                  size="xs"
                                  variant="ghost"
                                  onClick={() => setReworkOpenId(null)}
                                >
                                  {t('ztc.cards.cancel', 'Cancel')}
                                </Button>
                                <Button
                                  size="xs"
                                  disabled={busy || !reworkFeedback.trim()}
                                  onClick={() =>
                                    void handleAction(
                                      item.delegationId,
                                      'reject',
                                      reworkFeedback.trim()
                                    )
                                  }
                                >
                                  {t('ztc.org.delegation.reworkSubmit', 'Send Rework')}
                                </Button>
                              </div>
                            </div>
                          </PopoverContent>
                        </Popover>
                      ) : null}
                      {canCancel ? (
                        <Button
                          size="xs"
                          variant="ghost"
                          disabled={busy}
                          onClick={() => void handleAction(item.delegationId, 'cancel')}
                        >
                          <XCircle className="size-3" />
                          <span>{t('ztc.org.delegation.cancel', 'Cancel')}</span>
                        </Button>
                      ) : null}
                    </div>
                  </div>
                  <div className="text-2xs text-muted-foreground">
                    {issuerName} → {assigneeName}
                    {item.grantScopes.length > 0
                      ? ` · ${t('ztc.org.delegation.grantsLabel', 'Scoped Grants')}: ${item.grantScopes.map((s) => labelGrant(s, t)).join(', ')}`
                      : ''}
                  </div>
                  {item.summary ? (
                    <p
                      className={
                        expanded
                          ? 'text-xs text-foreground/90 whitespace-pre-wrap'
                          : 'line-clamp-2 text-xs text-foreground/90'
                      }
                    >
                      {item.summary}
                    </p>
                  ) : null}
                  {item.lastError ? (
                    <p
                      className={
                        expanded
                          ? 'text-xs text-destructive whitespace-pre-wrap'
                          : 'line-clamp-2 text-xs text-destructive'
                      }
                    >
                      {item.lastError}
                    </p>
                  ) : null}
                  {expanded ? (
                    <div className="mt-1 flex flex-col gap-1.5 border-t border-border/60 pt-2 text-2xs">
                      <div>
                        <span className="font-medium text-muted-foreground">
                          {t('ztc.org.delegation.bodyLabel', 'Directive: ')}
                        </span>
                        <span className="whitespace-pre-wrap text-foreground">{item.body}</span>
                      </div>
                      {item.acceptanceCriteria ? (
                        <div>
                          <span className="font-medium text-muted-foreground">
                            {t('ztc.org.delegation.criteriaLabel', 'Criteria: ')}
                          </span>
                          <span className="text-foreground">{item.acceptanceCriteria}</span>
                        </div>
                      ) : null}
                      {item.feedback ? (
                        <div>
                          <span className="font-medium text-muted-foreground">
                            {t('ztc.org.delegation.feedbackLabel', 'Feedback: ')}
                          </span>
                          <span className="text-foreground">{item.feedback}</span>
                        </div>
                      ) : null}
                      {item.resultJson ? (
                        <pre className="scrollbar-sleek max-h-36 overflow-auto rounded-md bg-background/80 p-2 font-mono text-3xs text-foreground">
                          {item.resultJson}
                        </pre>
                      ) : null}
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
