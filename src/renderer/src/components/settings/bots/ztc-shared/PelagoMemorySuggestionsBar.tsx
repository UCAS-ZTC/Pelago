// Combat Memory Auto-Distillation trigger & 1-click pending shared/department memory suggestion queue in Shared Brain.
import { useEffect, useRef, useState } from 'react'
import { Loader2, Sparkles } from 'lucide-react'
import { toast } from 'sonner'
import {
  savePelagoGovernanceSettings,
  usePelagoOrgState,
  type PelagoOrgRpcTarget
} from '@/components/pelago-org/pelago-org-client'
import { PelagoApprovalRequestRow } from '@/components/pelago-org/PelagoApprovalRequestRow'
import { orgBotNames, PelagoManagerApprovals } from '@/components/pelago-org/PelagoManagerApprovals'
import { usePelagoProposalDecisions } from '@/components/pelago-org/use-pelago-proposal-decision'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { ownBotHost } from '@/lib/bot-hosts'
import { runWithFinally } from '@/lib/run-with-finally'
import { normalizeExecutionHostId } from '../../../../../../shared/execution-host/execution-host'
import type { PelagoGovernanceProposalRecord } from '../../../../../../shared/ztc-bots/pelago-governance-contract'
import { memoryNotesOfProposal } from '../../../../../../shared/ztc-bots/pelago-memory-notes'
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

  const memoryProposals = (orgState?.pendingProposals ?? []).filter(isMemorySuggestionProposal)
  const withManager = (orgState?.managerApprovals ?? []).filter(isMemorySuggestionProposal)
  const refreshAll = async (): Promise<void> => {
    await Promise.all([refreshOrg(), onApplied()])
  }
  const decisions = usePelagoProposalDecisions(orgTarget, refreshAll)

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
                    'Not summarized: the spending limit is reached.'
                  )
                : res.skippedReason === 'chief_paused'
                  ? t(
                      'ztc.shared.memory.consolidateChiefPaused',
                      'Not summarized: the Chief of Staff is paused.'
                    )
                  : res.skippedReason === 'no_model'
                    ? t(
                        'ztc.shared.memory.consolidateNoModel',
                        'No eligible Model Routing Center model available for memory consolidation.'
                      )
                    : t(
                        'ztc.shared.memory.consolidateFailed',
                        'Could not summarize memories right now. Please try again later.'
                      )
            toast.error(msg)
            return
          }
          if (res.createdProposals.length > 0) {
            const count = res.createdProposals.reduce(
              (sum, sheet) => sum + memoryNotesOfProposal(sheet).length,
              0
            )
            toast.success(
              t(
                'ztc.shared.memory.consolidateCreated',
                'Found {{count}} things worth remembering. They are saved after approval.',
                { count }
              )
            )
          } else if (res.skippedReason === 'no_signals') {
            toast.info(
              t(
                'ztc.shared.memory.consolidateNoSignals',
                'Nothing new worth remembering yet.'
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
              : t('ztc.shared.memory.consolidateFailed', 'Could not summarize memories right now. Please try again later.')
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

  if (isRemote && memoryProposals.length === 0 && withManager.length === 0) {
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
                {t('ztc.shared.memory.suggestionsTitle', 'Suggested memories to confirm')}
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
                'Pelago looks for things worth remembering in your Feishu or Telegram instructions, accepted tasks, finished pipelines and war-room conclusions. Nothing is saved until you approve it; notes for one department can also be approved by its manager.'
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
                : t('ztc.shared.memory.consolidateBtn', 'Summarize now')}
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
        <div className="scrollbar-sleek flex max-h-96 min-w-0 flex-col gap-1.5 overflow-y-auto border-t border-border/60 pt-2">
          {memoryProposals.map((proposal) => (
            <PelagoApprovalRequestRow
              key={proposal.proposalId}
              item={proposal}
              taskTitle={null}
              canApproveMatter={false}
              busyDecision={decisions.busyDecision(proposal.proposalId)}
              note={decisions.note(proposal.proposalId)}
              onNoteChange={(note) => decisions.setNote(proposal.proposalId, note)}
              onDecide={(...answer) => void decisions.decide(proposal, ...answer)}
            />
          ))}
        </div>
      ) : null}
      <PelagoManagerApprovals
        target={orgTarget}
        approvals={withManager}
        botNameById={orgBotNames(orgState?.tree)}
        onChanged={refreshAll}
      />
    </div>
  )
}
