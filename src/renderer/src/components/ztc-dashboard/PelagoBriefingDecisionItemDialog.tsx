// Focused action dialog opened from a Briefing Home decision row so every original inline/detail action remains available.
import { useState } from 'react'
import { ArrowRight } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { useTranslate } from '@/i18n/use-translate'
import type { ZtcDashboardSection } from '@/store/slices/ui/ui-slice-contract-core'
import type { Bot } from '../../../../shared/bot-types'
import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import { PelagoApprovalRequestRow } from '../pelago-org/PelagoApprovalRequestRow'
import { PelagoDelegationQuestionForm } from '../pelago-org/PelagoDelegationQuestionForm'
import { PelagoDelegationResultDialog } from '../pelago-org/PelagoDelegationResultDialog'
import { workflowGateAsk } from '../pelago-org/pelago-workflow-gate-ask'
import type { PelagoApprovalScope, PelagoOrgRpcTarget } from '../pelago-org/pelago-org-client'
import type { PelagoDelegationAction } from '../pelago-org/use-pelago-delegation-actions'
import { PelagoWorkflowDraftDialog } from '../pelago-workflows/PelagoWorkflowDraftDialog'
import { PelagoBriefingBotItemDialog } from './PelagoBriefingBotItemDialog'
import { PelagoBriefingDecisionSecondaryDialogs } from './PelagoBriefingDecisionSecondaryDialogs'
import type { PelagoNeedsYouItem } from './pelago-needs-you-inbox-items'

export function PelagoBriefingDecisionItemDialog({
  item,
  settled = false,
  hostId,
  target,
  bots,
  botNameById,
  busyIds,
  delegationBusyIds,
  onClose,
  onOpenPlace,
  onNavigateSection,
  onRefreshOrg,
  onDecideProposal,
  onResolveCliAsk,
  onAnswerQuestion,
  onDelegationAction,
  onResolveAutomationNeedsOwner,
  onPauseBotSchedulesToday,
  onResumeBotSchedulesToday
}: {
  item: PelagoNeedsYouItem | null
  /** It no longer waits for the owner; shown as last read. */
  settled?: boolean
  hostId: ExecutionHostId
  target: PelagoOrgRpcTarget
  bots: readonly Bot[]
  botNameById: ReadonlyMap<string, string>
  busyIds: ReadonlySet<string>
  delegationBusyIds: ReadonlySet<string>
  onClose: () => void
  onOpenPlace: (item: PelagoNeedsYouItem) => void
  onNavigateSection: (section: ZtcDashboardSection) => void
  onRefreshOrg: () => Promise<void>
  onDecideProposal: (
    proposalId: string,
    decision: 'approved' | 'rejected',
    expectedScreenAskId?: string,
    scope?: PelagoApprovalScope,
    extra?: { note?: string; keep?: number[] }
  ) => Promise<boolean>
  onResolveCliAsk: (
    askId: string,
    decision: 'allow' | 'deny',
    expectedScreenAskId: string
  ) => Promise<boolean>
  onAnswerQuestion: (questionId: string, text: string) => Promise<boolean>
  onDelegationAction: (
    item: Extract<PelagoNeedsYouItem, { kind: 'delegation' }>['delegation'],
    action: PelagoDelegationAction,
    feedback?: string
  ) => Promise<boolean>
  onResolveAutomationNeedsOwner: (automationId: string) => Promise<boolean>
  onPauseBotSchedulesToday: (botId: string, dayKey: string, sourceAutomationId: string) => Promise<boolean>
  onResumeBotSchedulesToday: (botId: string, dayKey: string) => Promise<boolean>
}): React.JSX.Element | null {
  const t = useTranslate()
  const [approvalNote, setApprovalNote] = useState('')
  const [approvalBusyDecision, setApprovalBusyDecision] = useState<'approved' | 'rejected' | null>(null)
  const [prevItemId, setPrevItemId] = useState<string | null>(item?.id ?? null)

  if ((item?.id ?? null) !== prevItemId) {
    setPrevItemId(item?.id ?? null)
    setApprovalNote('')
    setApprovalBusyDecision(null)
  }

  if (!item) {
    return null
  }

  if (item.kind === 'bot-item') {
    return <PelagoBriefingBotItemDialog entry={item} settled={settled} onClose={onClose} />
  }

  if (item.kind === 'delegation') {
    return (
      <PelagoDelegationResultDialog
        key={item.id}
        item={item.delegation}
        assigneeName={botNameById.get(item.delegation.assigneeBotId) ?? item.delegation.assigneeBotId}
        target={target}
        busy={delegationBusyIds.has(item.delegation.delegationId)}
        onAction={(action, feedback) => onDelegationAction(item.delegation, action, feedback)}
        onCodeAccepted={() => void onRefreshOrg()}
        onOpenOrganization={() => {
          onClose()
          onOpenPlace(item)
        }}
        onClose={onClose}
      />
    )
  }

  if (item.kind === 'workflow-draft') {
    return (
      <PelagoWorkflowDraftDialog
        draft={item.draft}
        hostId={hostId}
        target={target}
        bots={bots}
        onClose={onClose}
      />
    )
  }

  if (item.kind === 'approval') {
    const busy = busyIds.has(item.id) || approvalBusyDecision !== null
    return (
      <Dialog open onOpenChange={(open) => (!open && !busy ? onClose() : undefined)}>
        <DialogContent
          size="list"
          busy={busy}
          data-pelago-briefing-approval-dialog={item.proposal.proposalId}
          className="flex max-h-[calc(100dvh-3rem)] flex-col overflow-hidden sm:max-w-2xl"
        >
          <DialogHeader className="shrink-0">
            <DialogTitle>
              {workflowGateAsk(item.proposal, t)
                ? t('pelago.briefing.decisions.workflowDialogTitle', 'Workflow needs your decision')
                : t('pelago.briefing.decisions.approvalDialogTitle', 'Review approval request')}
            </DialogTitle>
            {/* The request below says all of it; twice the same long reason only pushes the buttons away. */}
            <DialogDescription className="sr-only">
              {t('pelago.briefing.decisions.approvalDialogDesc', 'Read the request, then decide.')}
            </DialogDescription>
          </DialogHeader>
          <div className="scrollbar-sleek flex min-h-0 flex-1 flex-col overflow-y-auto">
            <PelagoApprovalRequestRow
              item={item.proposal}
              taskTitle={null}
              canApproveMatter={hostId === LOCAL_EXECUTION_HOST_ID}
              busyDecision={approvalBusyDecision}
              note={approvalNote}
              onNoteChange={setApprovalNote}
              onDecide={(decision, scope, keep) => {
                setApprovalBusyDecision(decision)
                void Promise.resolve(
                  onDecideProposal(item.proposal.proposalId, decision, item.screenAskId, scope, {
                    note: approvalNote,
                    keep
                  })
                )
                  .then((ok) => {
                    if (ok) {
                      onClose()
                    }
                  })
                  .finally(() => {
                    setApprovalBusyDecision(null)
                  })
              }}
            />
          </div>
          <DialogFooter
            className="shrink-0"
            start={
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => {
                  onClose()
                  onOpenPlace(item)
                }}
              >
                <span>{t('pelago.needsYou.openInOrganization', 'Show on the organization page')}</span>
                <ArrowRight className="size-3" aria-hidden />
              </Button>
            }
          >
            <Button type="button" size="sm" variant="outline" disabled={busy} onClick={onClose}>
              {t('auto.components.ui.sheet.1189e9fe0a', 'Close')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    )
  }

  if (item.kind === 'delegation-question') {
    const busy = busyIds.has(item.id)
    return (
      <Dialog open onOpenChange={(open) => (!open && !busy ? onClose() : undefined)}>
        <DialogContent
          size="confirm"
          busy={busy}
          data-pelago-briefing-question-dialog={item.question.questionId}
          className="sm:max-w-lg"
        >
          <DialogHeader>
            <DialogTitle>{item.title}</DialogTitle>
            <DialogDescription>{item.subtitle}</DialogDescription>
          </DialogHeader>
          <PelagoDelegationQuestionForm
            question={item.question}
            busy={busy}
            showDetails
            onAnswer={async (text) => {
              const ok = await onAnswerQuestion(item.question.questionId, text)
              if (ok) {
                onClose()
              }
              return ok
            }}
          />
          <DialogFooter
            start={
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => {
                  onClose()
                  onOpenPlace(item)
                }}
              >
                <span>{t('pelago.briefing.decisions.openChat', 'Open chat')}</span>
                <ArrowRight className="size-3" aria-hidden />
              </Button>
            }
          >
            <Button type="button" size="sm" variant="outline" disabled={busy} onClick={onClose}>
              {t('auto.components.ui.sheet.1189e9fe0a', 'Close')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    )
  }

  return (
    <PelagoBriefingDecisionSecondaryDialogs
      item={item}
      hostId={hostId}
      target={target}
      busyIds={busyIds}
      onClose={onClose}
      onOpenPlace={onOpenPlace}
      onNavigateSection={onNavigateSection}
      onRefreshOrg={onRefreshOrg}
      onResolveCliAsk={onResolveCliAsk}
      onResolveAutomationNeedsOwner={onResolveAutomationNeedsOwner}
      onPauseBotSchedulesToday={onPauseBotSchedulesToday}
      onResumeBotSchedulesToday={onResumeBotSchedulesToday}
    />
  )
}
