// Org/governance/automation action handlers & busy-id tracking for PelagoNeedsYouInbox.
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import { runWithFinally } from '@/lib/run-with-finally'
import { openWorktreeDiffInEngineeringMode } from '@/pelago-shell/pelago-engineering-review-jump'
import { isScreenAskConflictRpcError } from '@/runtime/rpc/calls/runtime-rpc-result'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { PelagoCodeDeliverySummary } from '../../../../shared/ztc-bots/pelago-code-delivery-contract'
import {
  answerPelagoDelegationQuestionRpc,
  decidePelagoProposal,
  resolveExternalCliAskRpc,
  type PelagoApprovalScope,
  type PelagoOrgRpcTarget,
  type PelagoOrgStateSnapshot
} from '../pelago-org/pelago-org-client'
import {
  pauseBotSchedulesTodayRpc,
  resolveAutomationNeedsOwnerRpc
} from '../pelago-org/pelago-automation-guard-client'
import { approvalDecidedWords } from '../pelago-org/pelago-approval-decided-words'
import { showDelegationQuestionAnswerToast } from '../pelago-org/pelago-delegation-progress-format'
import { companyToolAsk } from '../pelago-org/pelago-company-tool-ask'
import { workflowGateAsk } from '../pelago-org/pelago-workflow-gate-ask'

export function usePelagoNeedsYouOrgActions({
  hostId,
  orgState,
  target,
  onRefreshOrg
}: {
  hostId: ExecutionHostId
  orgState: Pick<PelagoOrgStateSnapshot, 'pendingProposals'> | null
  target: PelagoOrgRpcTarget
  onRefreshOrg: () => Promise<void>
}) {
  const t = useTranslate()
  const [busyIds, setBusyIds] = useState<ReadonlySet<string>>(() => new Set())
  const busyIdsRef = useRef<Set<string>>(new Set())
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const markBusy = (id: string, busy: boolean) => {
    if (busy) {
      busyIdsRef.current.add(id)
    } else {
      busyIdsRef.current.delete(id)
    }
    if (mountedRef.current) {
      setBusyIds(new Set(busyIdsRef.current))
    }
  }

  const reportApprovalError = async (err: unknown) => {
    await onRefreshOrg().catch(() => undefined)
    const raw = err instanceof Error ? err.message : ''
    toast.error(
      isScreenAskConflictRpcError(err)
        ? t(
            'ztc.org.proposals.staleConflictToast',
            'Approval prompt changed or expired (409 conflict) — refreshed list to prevent approving the wrong command.'
          )
        : raw || t('ztc.org.actionFailed', 'Action failed.')
    )
  }

  const runDecision = async (
    key: string,
    successToast: string,
    execute: () => Promise<unknown>
  ): Promise<boolean> => {
    if (busyIdsRef.current.has(key)) {
      return false
    }
    markBusy(key, true)
    let ok = false
    await runWithFinally(
      async () => {
        try {
          await execute()
          await onRefreshOrg()
          toast.success(successToast)
          ok = true
        } catch (err) {
          await reportApprovalError(err)
        }
      },
      () => markBusy(key, false)
    )
    return ok
  }

  const decideProposal = (
    proposalId: string,
    decision: 'approved' | 'rejected',
    expectedScreenAskId?: string,
    scope?: PelagoApprovalScope,
    extra?: { note?: string; keep?: number[] }
  ) => {
    const proposal = orgState?.pendingProposals.find((entry) => entry.proposalId === proposalId)
    const gate = proposal ? (workflowGateAsk(proposal, t) ?? companyToolAsk(proposal, t)) : null
    const trimmedNote = extra?.note?.trim()
    return runDecision(
      `approval:${proposalId}`,
      approvalDecidedWords({ decision, scope, gate }, t),
      () =>
        decidePelagoProposal(
          {
            proposalId,
            decision,
            expectedScreenAskId,
            ...(scope ? { scope } : {}),
            ...(trimmedNote ? { note: trimmedNote } : {}),
            ...(extra?.keep ? { keep: extra.keep } : {})
          },
          target
        )
    )
  }

  const resolveCliAsk = (askId: string, decision: 'allow' | 'deny', expectedScreenAskId: string) =>
    runDecision(
      `cli-ask:${askId}`,
      decision === 'allow'
        ? t('ztc.org.externalCli.allowedToast', 'CLI tool call allowed.')
        : t('ztc.org.externalCli.deniedToast', 'CLI tool call denied.'),
      () => resolveExternalCliAskRpc({ askId, decision, expectedScreenAskId }, target)
    )

  const resolveAutomationNeedsOwner = (automationId: string) =>
    runDecision(
      `automation-needs-owner:${automationId}`,
      t('automations.needsOwner.resumedToast', 'Resumed scheduled runs for this task.'),
      () => resolveAutomationNeedsOwnerRpc(automationId, target)
    )

  const pauseBotSchedulesToday = (botId: string, dayKey: string, sourceAutomationId: string) =>
    runDecision(
      `automation-pause-bot:${botId}`,
      t(
        'automations.needsOwner.botPausedTodayToast',
        'Paused this employee’s other scheduled tasks for today. One-shot reminders due today will move to the same time tomorrow.'
      ),
      () => pauseBotSchedulesTodayRpc({ botId, dayKey, sourceAutomationId, paused: true }, target)
    )

  const resumeBotSchedulesToday = (botId: string, dayKey: string) =>
    runDecision(
      `automation-pause-bot:${botId}`,
      t(
        'automations.needsOwner.botResumedTodayToast',
        'Resumed this employee\u2019s other scheduled tasks.'
      ),
      () => pauseBotSchedulesTodayRpc({ botId, dayKey, paused: false }, target)
    )

  const answerDelegationQuestion = async (questionId: string, text: string): Promise<boolean> => {
    const key = `delegation-question:${questionId}`
    if (busyIdsRef.current.has(key)) {
      return false
    }
    markBusy(key, true)
    let ok = false
    await runWithFinally(
      async () => {
        try {
          const res = await answerPelagoDelegationQuestionRpc({ questionId, text }, target)
          await onRefreshOrg()
          ok = !res.deliveryFailed
          showDelegationQuestionAnswerToast(res, t)
        } catch (err) {
          await reportApprovalError(err)
        }
      },
      () => markBusy(key, false)
    )
    return ok
  }

  const reviewCodeDelivery = async (
    itemId: string,
    codeDelivery: PelagoCodeDeliverySummary,
    assigneeBotId: string
  ) => {
    if (busyIdsRef.current.has(itemId)) {
      return
    }
    markBusy(itemId, true)
    await runWithFinally(
      async () => {
        const opened = await openWorktreeDiffInEngineeringMode({
          codeDelivery,
          hostId,
          bindBotId: assigneeBotId
        }).catch(() => false)
        if (!opened) {
          toast.error(
            t(
              'pelago.org.delegation.reviewInEngineeringFailed',
              'Could not open that code branch in Engineering Mode — the worktree may have been removed.'
            )
          )
        }
      },
      () => markBusy(itemId, false)
    )
  }

  return {
    busyIds,
    decideProposal,
    resolveCliAsk,
    resolveAutomationNeedsOwner,
    pauseBotSchedulesToday,
    resumeBotSchedulesToday,
    answerDelegationQuestion,
    reviewCodeDelivery
  }
}
