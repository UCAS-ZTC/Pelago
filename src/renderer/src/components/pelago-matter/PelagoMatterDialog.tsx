// The dialog of one matter: reads it, and hands every action to the way that already exists for it.
import { useEffect, useMemo, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { openBotAutomation } from '@/components/bots/bot-automation-open'
import { PelagoEvidenceDrawer } from '@/components/pelago-evidence/PelagoEvidenceDrawer'
import { requestFocusPipelineRun } from '@/components/pelago-pipelines/pelago-pipeline-run-focus'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { useTranslate } from '@/i18n/use-translate'
import { useNow } from '@/lib/window-activity/use-now'
import type { ZtcDashboardSection } from '@/store/slices/ui/ui-slice-contract-core'
import { useAppStore } from '@/store/index'
import type { Bot } from '../../../../shared/bot-types'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { isDelegationOpen } from '../../../../shared/ztc-bots/pelago-delegation-in-progress'
import type { PelagoDelegationRecord } from '../../../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoMatterDetails, PelagoMatterPart } from '../../../../shared/ztc-bots/pelago-matter-contract'
import type { ZtcEvidenceRef } from '../../../../shared/ztc-bots/pelago-verified-artifact-contract'
import { PelagoDelegationResultDialog } from '../pelago-org/PelagoDelegationResultDialog'
import { openDelegationAssigneeSession } from '../pelago-org/pelago-delegation-session-open'
import { fetchPelagoDelegation } from '../pelago-org/pelago-delegation-read-client'
import type { PelagoOrgRpcTarget } from '../pelago-org/pelago-org-client'
import { resumeCutChats } from '../native-chat-recovery/offers/native-chat-resume-cut-chats'
import { requestPelagoOrgRailNavigation } from '../pelago-org/pelago-org-rail-navigation'
import { usePelagoDelegationActions } from '../pelago-org/use-pelago-delegation-actions'
import { PelagoBriefingDecisionItemDialog } from '../ztc-dashboard/PelagoBriefingDecisionItemDialog'
import { activatePelagoNeedsYouItem } from '../ztc-dashboard/pelago-needs-you-inbox-actions'
import { buildPelagoNeedsYouItems, type PelagoNeedsYouItem } from '../ztc-dashboard/pelago-needs-you-inbox-items'
import { refreshOwnerWaiting } from '../ztc-dashboard/pelago-owner-waiting-store'
import { usePelagoNeedsYouOrgActions } from '../ztc-dashboard/use-pelago-needs-you-org-actions'
import { instructPelagoMatter } from './pelago-matter-client'
import { closePelagoMatter, type OpenedMatter } from './pelago-matter-open'
import { PelagoMatterHead, PelagoMatterView } from './PelagoMatterView'
import { usePelagoMatter } from './use-pelago-matter'
import { usePelagoMatterStop } from './use-pelago-matter-stop'

const openPage = (section: ZtcDashboardSection): void => {
  closePelagoMatter()
  useAppStore.getState().openZtcDashboardPage(section)
}

const openWorkflow = (runId: string): void => {
  requestFocusPipelineRun(runId)
  openPage('pipelines')
}

function Loaded({
  matter,
  error,
  hostId,
  target,
  bots,
  refresh
}: {
  matter: PelagoMatterDetails
  error: string | null
  hostId: ExecutionHostId
  target: PelagoOrgRpcTarget
  bots: readonly Bot[]
  refresh: () => Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
  const now = useNow(60_000)
  const [focusedId, setFocusedId] = useState<string | null>(null)
  const [result, setResult] = useState<PelagoDelegationRecord | null>(null)
  const [evidence, setEvidence] = useState<{ evidence: ZtcEvidenceRef; title: string } | null>(null)
  const { ownerWaits, holder } = matter

  const changed = async (): Promise<void> => {
    await Promise.all([refresh(), refreshOwnerWaiting(hostId)])
  }
  const delegations = usePelagoDelegationActions(target, changed)
  const orgActions = usePelagoNeedsYouOrgActions({
    hostId,
    orgState: { pendingProposals: ownerWaits.sheets },
    target,
    onRefreshOrg: changed
  })
  const { isStopping, stop } = usePelagoMatterStop(target, delegations.act, changed)
  const botNameById = useMemo(() => new Map(bots.map((bot) => [bot.id, bot.name])), [bots])
  const items = useMemo(
    () =>
      buildPelagoNeedsYouItems({
        hostId,
        orgState: {
          pendingProposals: ownerWaits.sheets,
          pendingDelegationQuestions: ownerWaits.questions,
          automationNeedsOwner: ownerWaits.schedules
        },
        accessRequests: [],
        botNeedsYou: [],
        dashboardCards: [],
        waitingDelegations: ownerWaits.tasks,
        liveBotById: new Map(),
        botNameById,
        t,
        now
      }),
    [botNameById, hostId, now, ownerWaits, t]
  )
  const nameOf = (botId: string): string => botNameById.get(botId) ?? botId

  const openTask = async (delegationId: string): Promise<void> => {
    try {
      const task = await fetchPelagoDelegation(delegationId, target)
      if (task) {
        setResult(task)
        return
      }
    } catch (failure) {
      console.warn('[pelago-matter] a part could not be read:', failure)
    }
    toast.error(t('pelago.briefing.results.openFailed', 'Could not open this result. Try again.'))
  }
  const openChat = (botId: string, sessionId: string | null): void => {
    closePelagoMatter()
    void openDelegationAssigneeSession({
      delegation: { assigneeBotId: botId, assigneeSessionId: sessionId },
      assigneeName: nameOf(botId),
      target,
      t
    })
  }
  const openPart = (part: PelagoMatterPart): void => {
    if (part.kind === 'task' && !isDelegationOpen(part)) {
      void openTask(part.id)
    } else if (part.botId) {
      openChat(part.botId, part.sessionId)
    } else if (matter.kind === 'workflow') {
      openWorkflow(matter.ref.id)
    }
  }
  const openPlace = (item: PelagoNeedsYouItem): void => {
    closePelagoMatter()
    void activatePelagoNeedsYouItem({ item, hostId, bots, dashboardCards: [], onNavigateSection: openPage, t })
  }

  return (
    <>
      <PelagoMatterHead matter={matter} now={now} Title={DialogTitle} />
      <PelagoMatterView
        matter={matter}
        items={items}
        now={now}
        error={error}
        busyIds={delegations.busyIds}
        isStopping={isStopping}
        canOpenLocalFile={target.kind === 'local'}
        actions={{
          onOpenItem: (item) => setFocusedId(item.id),
          onTaskAction: (task, action, feedback) => delegations.act(delegations.newestOf(task), action, feedback),
          onOpenPart: openPart,
          onOpenResult: () => void openTask(matter.ref.id),
          onOpenWorkflow: openWorkflow,
          onOpenRun: () => {
            closePelagoMatter()
            openBotAutomation(hostId, matter.scheduleId!, matter.ref.id, 'runs')
          },
          onOpenChat: () => holder && openChat(holder.botId, holder.sessionId),
          onInspect: (found, title) => setEvidence({ evidence: found, title }),
          onInstruct: async (text) => {
            const sent = await instructPelagoMatter(matter.ref, text, target)
            void changed()
            return sent
          },
          onAnswer: orgActions.answerDelegationQuestion,
          onResume: () => resumeCutChats(target, matter.resumes ?? [], t),
          onStop: () => void stop(matter),
          onRetry: () => void refresh()
        }}
      />

      {/* What is settled meanwhile leaves the list, and its dialog with it. */}
      <PelagoBriefingDecisionItemDialog
        item={items.find((item) => item.id === focusedId) ?? null}
        hostId={hostId}
        target={target}
        bots={bots}
        botNameById={botNameById}
        busyIds={orgActions.busyIds}
        delegationBusyIds={delegations.busyIds}
        onClose={() => setFocusedId(null)}
        onOpenPlace={openPlace}
        onNavigateSection={openPage}
        onRefreshOrg={changed}
        onDecideProposal={orgActions.decideProposal}
        onResolveCliAsk={orgActions.resolveCliAsk}
        onAnswerQuestion={orgActions.answerDelegationQuestion}
        onDelegationAction={(task, action, feedback) => delegations.act(task, action, feedback)}
        onResolveAutomationNeedsOwner={orgActions.resolveAutomationNeedsOwner}
        onPauseBotSchedulesToday={orgActions.pauseBotSchedulesToday}
        onResumeBotSchedulesToday={orgActions.resumeBotSchedulesToday}
      />

      {result ? (
        <PelagoDelegationResultDialog
          key={result.delegationId}
          item={delegations.newestOf(result)}
          assigneeName={nameOf(result.assigneeBotId)}
          target={target}
          busy={delegations.busyIds.has(result.delegationId)}
          onAction={(action, feedback) => delegations.act(delegations.newestOf(result), action, feedback)}
          onCodeAccepted={() => void changed()}
          onOpenOrganization={() => {
            requestPelagoOrgRailNavigation({
              tab: 'approvals',
              focus: 'delegations',
              delegationId: result.delegationId
            })
            openPage('org')
          }}
          onClose={() => setResult(null)}
        />
      ) : null}

      <PelagoEvidenceDrawer
        evidence={evidence?.evidence ?? null}
        title={evidence?.title}
        hostId={hostId}
        target={target}
        onClose={() => setEvidence(null)}
      />
    </>
  )
}

export function PelagoMatterDialog({
  opened,
  target,
  bots
}: {
  opened: OpenedMatter
  target: PelagoOrgRpcTarget
  bots: readonly Bot[]
}): React.JSX.Element | null {
  const t = useTranslate()
  const { hostId, ref, otherwise } = opened
  const { matter, error, isNone, refresh } = usePelagoMatter(hostId, ref, target)

  useEffect(() => {
    if (isNone) {
      closePelagoMatter()
      otherwise?.()
      if (!otherwise) {
        toast.error(t('pelago.matter.loadFailed', 'This matter could not be read.'))
      }
    }
  }, [isNone, otherwise, t])

  if (isNone) {
    return null
  }
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : closePelagoMatter())}>
      <DialogContent
        size="list"
        showCloseButton
        aria-describedby={undefined}
        data-pelago-matter={matter?.ref.id ?? ref.id}
        onEscapeKeyDown={(event) => {
          // The field for more instructions closes by itself; what was typed must not take the page with it.
          if (event.target instanceof Element && event.target.closest('[data-pelago-matter-instructions]')) {
            event.preventDefault()
          }
        }}
        className="flex max-h-[calc(100dvh-3rem)] flex-col overflow-hidden sm:max-w-[640px]"
      >
        {matter ? (
          <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-4">
            <Loaded matter={matter} error={error} hostId={hostId} target={target} bots={bots} refresh={refresh} />
          </div>
        ) : (
          <div
            role={error ? 'alert' : 'status'}
            className="flex min-h-40 flex-col items-center justify-center gap-3 text-center text-sm text-muted-foreground"
          >
            <DialogTitle className="sr-only">{t('pelago.matter.heading', 'Matter details')}</DialogTitle>
            {error ? (
              <>
                <p className="text-foreground">{t('pelago.matter.loadFailed', 'This matter could not be read.')}</p>
                <Button type="button" size="xs" variant="outline" onClick={() => void refresh()}>
                  {t('ztc.commandCenter.retry', 'Retry')}
                </Button>
              </>
            ) : (
              <>
                <Loader2 className="size-5 animate-spin motion-reduce:animate-none" aria-hidden />
                <p className="text-xs">{t('pelago.matter.loading', 'Loading the matter\u2026')}</p>
              </>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
