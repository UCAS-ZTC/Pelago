// Sends the owner's answer to a pending approval, and keeps what a list of approvals shows meanwhile.
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import { runWithFinally } from '@/lib/run-with-finally'
import { isScreenAskConflictRpcError } from '@/runtime/rpc/calls/runtime-rpc-result'
import { computeScreenAskIdForProposal } from '../../../../shared/approvals/screen-ask-id'
import type { PelagoGovernanceProposalRecord } from '../../../../shared/ztc-bots/pelago-governance-contract'
import { memoryNotesOfProposal } from '../../../../shared/ztc-bots/pelago-memory-notes'
import { companyToolAsk } from './pelago-company-tool-ask'
import { workflowGateAsk } from './pelago-workflow-gate-ask'
import {
  decidePelagoProposal,
  type PelagoApprovalScope,
  type PelagoOrgRpcTarget
} from './pelago-org-client'

type Decision = 'approved' | 'rejected'

export type PelagoProposalDecisions = {
  busyDecision: (proposalId: string) => Decision | null
  note: (proposalId: string) => string
  setNote: (proposalId: string, note: string) => void
  decide: (
    proposal: PelagoGovernanceProposalRecord,
    decision: Decision,
    scope?: PelagoApprovalScope,
    keep?: number[]
  ) => Promise<void>
}

export function usePelagoProposalDecisions(
  target: PelagoOrgRpcTarget,
  onChanged: () => Promise<void>
): PelagoProposalDecisions {
  const t = useTranslate()
  const [busyDecisionById, setBusyDecisionById] = useState<ReadonlyMap<string, Decision>>(
    () => new Map()
  )
  const busyIdsRef = useRef<Set<string>>(new Set())
  const mountedRef = useRef(true)
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])
  const [proposalNotes, setProposalNotes] = useState<Record<string, string>>({})

  const decide: PelagoProposalDecisions['decide'] = async (proposal, decision, scope, keep) => {
    const { proposalId } = proposal
    if (busyIdsRef.current.has(proposalId)) {
      return
    }
    busyIdsRef.current.add(proposalId)
    setBusyDecisionById((prev) => new Map(prev).set(proposalId, decision))
    await runWithFinally(
      async () => {
        try {
          const note = proposalNotes[proposalId]?.trim()
          await decidePelagoProposal(
            {
              proposalId,
              decision,
              ...(scope ? { scope } : {}),
              ...(keep ? { keep } : {}),
              expectedScreenAskId: computeScreenAskIdForProposal(proposal),
              ...(note ? { note } : {})
            },
            target
          )
          if (mountedRef.current) {
            setProposalNotes((prev) => {
              const copy = { ...prev }
              delete copy[proposalId]
              return copy
            })
          }
          const notes = memoryNotesOfProposal(proposal)
          const gate = workflowGateAsk(proposal, t) ?? companyToolAsk(proposal, t)
          toast.success(
            gate
              ? decision === 'rejected'
                ? gate.rejectedToast
                : gate.approvedToast
              : decision === 'rejected'
                ? t('ztc.org.proposals.rejectedToast', 'Approval request rejected.')
                : notes.length > 0
                  ? t('ztc.org.memoryNotes.savedToast', 'Saved to memory: {{count}}.', {
                      count: keep?.length ?? notes.length
                    })
                  : scope === 'for_good' || scope === 'address'
                    ? t(
                        'pelago.standing.approvedToast',
                        'Approved. You will not be asked about this kind of thing again.'
                      )
                  : scope === 'matter'
                    ? t('ztc.org.matter.approvedToast', 'Approved for the whole matter.')
                    : t('ztc.org.proposals.approvedToast', 'Approved. It is being carried out.')
          )
          await Promise.resolve(onChanged()).catch(() => undefined)
        } catch (err) {
          if (isScreenAskConflictRpcError(err)) {
            await Promise.resolve(onChanged()).catch(() => undefined)
            toast.error(
              t(
                'ztc.org.proposals.staleConflictToast',
                'Approval prompt changed or expired (409 conflict) — refreshed list to prevent approving the wrong command.'
              )
            )
            return
          }
          toast.error(
            err instanceof Error ? err.message : t('ztc.org.actionFailed', 'Action failed.')
          )
        }
      },
      () => {
        busyIdsRef.current.delete(proposalId)
        if (mountedRef.current) {
          setBusyDecisionById((prev) => {
            if (!prev.has(proposalId)) {
              return prev
            }
            const next = new Map(prev)
            next.delete(proposalId)
            return next
          })
        }
      }
    )
  }

  return {
    busyDecision: (proposalId) => busyDecisionById.get(proposalId) ?? null,
    note: (proposalId) => proposalNotes[proposalId] ?? '',
    setNote: (proposalId, note) => setProposalNotes((prev) => ({ ...prev, [proposalId]: note })),
    decide
  }
}
