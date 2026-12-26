// Combat Memory Auto-Distillation trigger & 1-click pending shared/department memory suggestion queue in Shared Brain.
import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, Loader2, Sparkles, X } from 'lucide-react'
import { toast } from 'sonner'
import {
  decidePelagoProposal,
  savePelagoGovernanceSettings,
  usePelagoOrgState,
  type PelagoOrgRpcTarget
} from '@/components/pelago-org/pelago-org-client'
import {
  extractExecutionProposalPreview,
  formatGovernanceRecordDisplay
} from '@/components/pelago-org/pelago-governance-format'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { ownBotHost } from '@/lib/bot-hosts'
import { runWithFinally } from '@/lib/run-with-finally'
import { isScreenAskConflictRpcError } from '@/runtime/rpc/calls/runtime-rpc-result'
import { computeScreenAskIdForProposal } from '../../../../../../shared/approvals/screen-ask-id'
import { normalizeExecutionHostId } from '../../../../../../shared/execution-host/execution-host'
import type { PelagoGovernanceProposalRecord } from '../../../../../../shared/ztc-bots/pelago-governance-contract'
import type { PelagoCombatMemoryStatusResponse } from '../../../../../../shared/ztc-bots/pelago-operating-digest-schedule'
import { PelagoCombatMemoryAutoStrip } from './PelagoCombatMemoryAutoStrip'
import {
  consolidateZtcSharedMemory,
  fetchCombatMemoryStatus,
  type ZtcSharedRuntimeTarget
} from './ztc-shared-bot-client'

function isMemorySuggestionProposal(proposal: PelagoGovernanceProposalRecord): boolean {
  return proposal.action === 'shared_memory.edit' || proposal.action === 'department.memory.set'
}

export function PelagoMemorySuggestionsBar({
  hostId,
  target,
  offline = false,
  onApplied
}: {
  hostId?: string
  target?: ZtcSharedRuntimeTarget
  offline?: boolean
  onApplied: () => Promise<void>
}): React.JSX.Element | null {
  const t = useTranslate()
  const orgHostId = normalizeExecutionHostId(hostId)
  const orgTarget: PelagoOrgRpcTarget = target ?? ownBotHost().target
  const isRemote = orgTarget.kind === 'environment'
  const targetKey = orgTarget.kind === 'environment' ? `env:${orgTarget.environmentId}` : 'local'
  const { state: orgState, refresh: refreshOrg } = usePelagoOrgState({
    hostId: orgHostId ?? undefined,
    target: orgTarget,
    enabled: !offline
  })
  const [consolidating, setConsolidating] = useState(false)
  const [savingAuto, setSavingAuto] = useState(false)
  const [memStatus, setMemStatus] = useState<PelagoCombatMemoryStatusResponse | null>(null)
  const [deciding, setDeciding] = useState<{ id: string; decision: 'approved' | 'rejected' } | null>(
    null
  )
  const mountedRef = useRef(true)
  const savingAutoRef = useRef(false)
  const targetKeyRef = useRef(targetKey)
  targetKeyRef.current = targetKey

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  useEffect(() => {
    if (offline || isRemote) {
      setMemStatus(null)
      return
    }
    setMemStatus(null)
    let cancelled = false
    void fetchCombatMemoryStatus(orgTarget)
      .then((res) => {
        if (!cancelled && mountedRef.current && targetKeyRef.current === targetKey) {
          setMemStatus(res)
        }
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [offline, isRemote, orgTarget, targetKey])

  // Prefer live orgState toggles over cached memStatus so successful saves never stick on a stale status fetch.
  const autoEnabled = orgState?.combatMemoryAutoEnabled ?? memStatus?.autoEnabled ?? true
  const daytimeCatchup = orgState?.combatMemoryDaytimeCatchup ?? memStatus?.daytimeCatchup ?? true

  const handleToggleAutoPref = async (patch: {
    combatMemoryAutoEnabled?: boolean
    combatMemoryDaytimeCatchup?: boolean
  }) => {
    if (savingAutoRef.current || offline || isRemote) {
      return
    }
    const startedKey = targetKeyRef.current
    savingAutoRef.current = true
    setSavingAuto(true)
    await runWithFinally(
      async () => {
        try {
          await savePelagoGovernanceSettings(patch, orgTarget)
          if (!mountedRef.current || targetKeyRef.current !== startedKey) {
            return
          }
          setMemStatus((prev) =>
            prev
              ? {
                  ...prev,
                  ...(patch.combatMemoryAutoEnabled !== undefined
                    ? { autoEnabled: patch.combatMemoryAutoEnabled }
                    : {}),
                  ...(patch.combatMemoryDaytimeCatchup !== undefined
                    ? { daytimeCatchup: patch.combatMemoryDaytimeCatchup }
                    : {})
                }
              : prev
          )
          await refreshOrg().catch(() => undefined)
          const fresh = await fetchCombatMemoryStatus(orgTarget).catch(() => null)
          if (mountedRef.current && targetKeyRef.current === startedKey && fresh) {
            setMemStatus(fresh)
          }
        } catch (err) {
          if (mountedRef.current && targetKeyRef.current === startedKey) {
            toast.error(err instanceof Error ? err.message : t('ztc.org.actionFailed', 'Action failed.'))
          }
        }
      },
      () => {
        savingAutoRef.current = false
        if (mountedRef.current) {
          setSavingAuto(false)
        }
      }
    )
  }

  const memoryProposals = useMemo(
    () => (orgState?.pendingProposals ?? []).filter(isMemorySuggestionProposal),
    [orgState?.pendingProposals]
  )

  const handleConsolidate = async () => {
    if (consolidating || offline || isRemote) {
      return
    }
    setConsolidating(true)
    await runWithFinally(
      async () => {
        try {
          const res = await consolidateZtcSharedMemory(undefined, target)
          await refreshOrg()
          void fetchCombatMemoryStatus(target).then((st) => { if (mountedRef.current) { setMemStatus(st) } }).catch(() => undefined)
          if (!mountedRef.current) {
            return
          }
          if (!res.ok) {
            const msg =
              res.skippedReason === 'budget_locked'
                ? t(
                    'ztc.shared.memory.consolidateBudgetLocked',
                    'Combat memory consolidation paused: budget cap reached.'
                  )
                : res.skippedReason === 'chief_paused'
                  ? t(
                      'ztc.shared.memory.consolidateChiefPaused',
                      'Combat memory consolidation paused: Chief-of-Staff is paused.'
                    )
                  : res.skippedReason === 'no_model'
                    ? t(
                        'ztc.shared.memory.consolidateNoModel',
                        'No eligible Model Routing Center model available for memory consolidation.'
                      )
                    : t(
                        'ztc.shared.memory.consolidateFailed',
                        'Could not distill combat memory right now.'
                      )
            toast.error(msg)
            return
          }
          if (res.createdProposals.length > 0) {
            toast.success(
              t(
                'ztc.shared.memory.consolidateCreated',
                'Distilled {{count}} new memory suggestion(s) into the pending queue.',
                { count: res.createdProposals.length }
              )
            )
          } else if (res.skippedReason === 'no_signals') {
            toast.info(
              t(
                'ztc.shared.memory.consolidateNoSignals',
                'No new verified IM, delegation, pipeline, or war-room signals found yet.'
              )
            )
          } else {
            toast.info(
              t(
                'ztc.shared.memory.consolidateUpToDate',
                'Memory is already up to date (all extracted facts were deduplicated).'
              )
            )
          }
        } catch (err) {
          toast.error(
            err instanceof Error
              ? err.message
              : t('ztc.shared.memory.consolidateFailed', 'Could not distill combat memory right now.')
          )
        }
      },
      () => {
        if (mountedRef.current) {
          setConsolidating(false)
        }
      }
    )
  }

  const handleDecide = async (
    proposal: PelagoGovernanceProposalRecord,
    decision: 'approved' | 'rejected'
  ) => {
    if (deciding !== null || offline) { return }
    setDeciding({ id: proposal.proposalId, decision })
    await runWithFinally(
      async () => {
        try {
          await decidePelagoProposal(
            {
              proposalId: proposal.proposalId,
              decision,
              expectedScreenAskId: computeScreenAskIdForProposal(proposal)
            },
            orgTarget
          )
          toast.success(
            decision === 'approved'
              ? t('ztc.shared.memory.suggestionApproved', 'Approved and saved to memory.')
              : t('ztc.shared.memory.suggestionRejected', 'Suggestion dismissed.')
          )
          await Promise.all([refreshOrg(), onApplied()]).catch(() => undefined)
        } catch (err) {
          if (isScreenAskConflictRpcError(err)) {
            await refreshOrg().catch(() => undefined)
            toast.error(
              t(
                'ztc.org.proposals.staleConflictToast',
                'Approval prompt changed or expired (409 conflict) — refreshed list to prevent approving the wrong command.'
              )
            )
            return
          }
          toast.error(err instanceof Error ? err.message : t('ztc.org.actionFailed', 'Action failed.'))
        }
      },
      () => { if (mountedRef.current) { setDeciding(null) } }
    )
  }

  if (isRemote && memoryProposals.length === 0) {
    return null
  }

  return (
    <div
      data-pelago-memory-suggestions-bar=""
      className="flex min-w-0 flex-col gap-2.5 rounded-xl border border-border bg-card/80 p-3 shadow-xs"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 flex-1 basis-60 items-start gap-2">
          <Sparkles className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5 text-xs font-semibold text-foreground">
              <span>
                {t('ztc.shared.memory.suggestionsTitle', 'Combat Memory Distillation & Suggestions')}
              </span>
              {memoryProposals.length > 0 ? (
                <Badge variant="default">
                  <span className="tabular-nums">{memoryProposals.length}</span>
                </Badge>
              ) : null}
            </div>
            <p className="text-2xs text-muted-foreground">
              {t(
                'ztc.shared.memory.suggestionsDesc',
                'Automatically distills verified Feishu/Telegram owner instructions, accepted delegations, completed pipelines, and war-room conclusions into reviewable company & department facts.'
              )}
            </p>
          </div>
        </div>
        {!isRemote ? (
          <Button
            type="button"
            size="xs"
            variant="outline"
            className="shrink-0"
            data-pelago-consolidate-memory=""
            disabled={offline || consolidating}
            onClick={() => void handleConsolidate()}
          >
            {consolidating ? (
              <Loader2 className="size-3 animate-spin motion-reduce:animate-none" aria-hidden />
            ) : (
              <Sparkles className="size-3" aria-hidden />
            )}
            <span>
              {consolidating
                ? t('ztc.shared.memory.consolidatingBtn', 'Distilling…')
                : t('ztc.shared.memory.consolidateBtn', 'Distill Combat Memory')}
            </span>
          </Button>
        ) : null}
      </div>

      {!isRemote ? (
        <PelagoCombatMemoryAutoStrip
          autoEnabled={autoEnabled}
          daytimeCatchup={daytimeCatchup}
          disabled={offline || savingAuto}
          memStatus={memStatus}
          onToggle={(patch) => void handleToggleAutoPref(patch)}
        />
      ) : null}

      {memoryProposals.length > 0 ? (
        <div className="scrollbar-sleek flex max-h-72 min-w-0 flex-col gap-1.5 overflow-y-auto border-t border-border/60 pt-2">
          {memoryProposals.map((proposal) => {
            const anyBusy = deciding !== null
            const approvingThis =
              deciding?.id === proposal.proposalId && deciding.decision === 'approved'
            const rejectingThis =
              deciding?.id === proposal.proposalId && deciding.decision === 'rejected'
            const display = formatGovernanceRecordDisplay(proposal, t)
            const preview = extractExecutionProposalPreview(proposal)
            return (
              <div
                key={proposal.proposalId}
                data-pelago-memory-suggestion-id={proposal.proposalId}
                className="flex shrink-0 min-w-0 flex-col gap-1.5 rounded-lg border border-border/70 bg-muted/20 px-2.5 py-2"
              >
                <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                    <Badge variant="secondary" className="max-w-full">
                      <span className="truncate">{display.actionLabel}</span>
                    </Badge>
                    <span className="truncate text-2xs font-medium text-muted-foreground">
                      {proposal.actorBotName}
                    </span>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <Button
                      type="button"
                      size="xs"
                      variant="default"
                      disabled={anyBusy || offline}
                      onClick={() => void handleDecide(proposal, 'approved')}
                    >
                      {approvingThis ? (
                        <Loader2
                          className="size-3 animate-spin motion-reduce:animate-none"
                          aria-hidden
                        />
                      ) : (
                        <Check className="size-3" aria-hidden />
                      )}
                      <span>{t('ztc.shared.memory.approveSuggestion', 'Approve & Save')}</span>
                    </Button>
                    <Button
                      type="button"
                      size="xs"
                      variant="ghost"
                      disabled={anyBusy || offline}
                      onClick={() => void handleDecide(proposal, 'rejected')}
                    >
                      {rejectingThis ? (
                        <Loader2
                          className="size-3 animate-spin motion-reduce:animate-none"
                          aria-hidden
                        />
                      ) : (
                        <X className="size-3" aria-hidden />
                      )}
                      <span>{t('ztc.shared.memory.dismissSuggestion', 'Dismiss')}</span>
                    </Button>
                  </div>
                </div>
                <div className="min-w-0 break-words text-xs text-foreground">
                  {preview ?? display.summary}
                </div>
                {proposal.reason ? (
                  <div className="min-w-0 break-words text-2xs text-muted-foreground">
                    {proposal.reason}
                  </div>
                ) : null}
              </div>
            )
          })}
        </div>
      ) : null}
    </div>
  )
}
