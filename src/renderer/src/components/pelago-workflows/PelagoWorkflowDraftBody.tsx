// A proposed workflow with everything to judge it by and the answers below; the same in the chat, on the workflow
// page and in the dialog on Home.
import { useState } from 'react'
import { PelagoPipelineRunInputDialog } from '@/components/pelago-pipelines/PelagoPipelineRunInputDialog'
import type { PelagoPipelinesRpcTarget } from '@/components/pelago-pipelines/pelago-pipelines-client'
import { useTranslate } from '@/i18n/use-translate'
import type { Bot } from '../../../../shared/bot-types'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { extractPipelineInputVariables } from '../../../../shared/ztc-bots/pelago-pipeline-input-vars'
import type {
  PelagoWorkflowDraft,
  PelagoWorkflowUiConfirmSource
} from '../../../../shared/ztc-bots/pelago-workflow-plan'
import { PelagoWorkflowDraftAnswers } from './PelagoWorkflowDraftAnswers'
import { PelagoWorkflowPlanView } from './PelagoWorkflowPlanView'
import {
  PelagoWorkflowTrialSummary,
  runIsGoing,
  useWorkflowRunReading
} from './PelagoWorkflowTrialSummary'
import { usesOwnTools } from './pelago-workflow-own-tools'
import { changesOfDraft } from './pelago-workflow-plan-changes'
import { openWorkflowRun } from './pelago-workflow-run-open'
import { useReplacedWorkflow } from './use-workflow-draft'
import { useWorkflowDraftCard, type WorkflowDraftOutcome } from './use-workflow-draft-card'
import { useWorkflowHostFacts } from './use-workflow-host-facts'

export function PelagoWorkflowDraftBody({
  draft,
  hostId,
  target,
  bots,
  confirmSource,
  offline = false,
  sendHere,
  layout,
  onAnswered,
  onLeave
}: {
  draft: PelagoWorkflowDraft
  hostId: ExecutionHostId
  target: PelagoPipelinesRpcTarget
  bots: readonly Bot[]
  confirmSource?: PelagoWorkflowUiConfirmSource
  offline?: boolean
  /** Sends into the chat the card stands in. */
  sendHere?: (text: string) => Promise<boolean>
  /** Where the plan and the answers go; a dialog keeps the answers in sight while the plan scrolls. */
  layout: (parts: { plan: React.JSX.Element; answers: React.JSX.Element }) => React.JSX.Element
  onAnswered?: (outcome: WorkflowDraftOutcome) => void
  /** Before the reader is taken to the run. */
  onLeave?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  /** What the owner fills in before a run is asked before a trial, too. */
  const [filling, setFilling] = useState(false)
  const card = useWorkflowDraftCard({
    draft,
    hostId,
    target,
    bots,
    confirmSource,
    sendHere,
    onAnswered
  })
  const trial = useWorkflowRunReading({ runId: card.trialRunId, hostId, target, offline })
  const replaced = useReplacedWorkflow(draft, target)
  const hostFacts = useWorkflowHostFacts(target, !offline && usesOwnTools(draft.plan))
  const changes = replaced ? changesOfDraft(draft, replaced, { bots, t }) : null
  const needsAnswers =
    extractPipelineInputVariables(draft.definition.rootNode, draft.definition.defaultState).length >
    0
  return layout({
    plan: (
      <div className="flex min-w-0 flex-col gap-3">
        {draft.replacesVersion === null ? null : (
          <p className="rounded-lg bg-muted/50 px-3 py-2 text-xs leading-relaxed text-foreground">
            {t(
              'pelago.workflows.change.presentGoesOn',
              'This changes a workflow you already use. The present version goes on until you confirm.'
            )}
          </p>
        )}
        <PelagoWorkflowPlanView plan={draft.plan} bots={bots} changes={changes} />
        {card.trialRunId ? (
          <PelagoWorkflowTrialSummary
            reading={trial}
            runId={card.trialRunId}
            canOpenLocalFile={target.kind === 'local'}
            onOpenRun={(runId) => {
              onLeave?.()
              openWorkflowRun(runId)
            }}
          />
        ) : null}
      </div>
    ),
    answers: (
      <>
        <PelagoWorkflowDraftAnswers
          card={card}
          offline={offline}
          trialRunning={runIsGoing(trial, card.trialRunId)}
          asksEveryCall={hostFacts?.asksEveryCall ?? null}
          onTry={() => (needsAnswers ? setFilling(true) : void card.tryOnce({}))}
          inChat={sendHere !== undefined}
        />
        {filling ? (
          <PelagoPipelineRunInputDialog
            pipeline={draft.definition}
            hostId={hostId}
            target={target}
            isTrial
            offline={offline}
            busy={card.busy === 'trial'}
            onClose={() => setFilling(false)}
            onRun={(_pipeline, input) => card.tryOnce(input)}
          />
        ) : null}
      </>
    )
  })
}
