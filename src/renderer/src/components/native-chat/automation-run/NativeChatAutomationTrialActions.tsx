// What the owner can do with a finished trial, on its result in the chat. The task itself says whether the trial still
// waits for an answer: a yes in the chat, a newer trial or a deleted task leaves nothing to press.
import type React from 'react'
import { useState } from 'react'
import { toast } from 'sonner'
import {
  acceptAutomationTrialForTarget,
  discardAutomationTrialForTarget,
  runAutomationTrialForTarget
} from '@/components/automations/hosts/automation-trial-merge-client'
import { AutomationTrialBanner } from '@/components/automations/runs/AutomationTrialBanner'
import { openBotAutomation } from '@/components/bots/bot-automation-open'
import { useBotForWorkspace } from '@/components/bots/bot-workspace'
import { useBotActivityRead } from '@/components/bots/use-bot-activity'
import { useTranslate } from '@/i18n/use-translate'
import { getRuntimeTargetHostId } from '@/runtime/rpc/targets/runtime-client-target'
import type { BotAutomationFacts } from '../../../../../shared/bots/bot-automation-rows'
import type { AutomationResultNote } from '../../../../../shared/bots/bot-automation-result-note'
import { useNativeChatVisualOwner } from '../media/visuals/native-chat-visual-owner'

type TrialNote = Pick<AutomationResultNote, 'runId' | 'trialKind'>

/** waiting: this trial still waits for the owner; started: its task runs on time now; over: nothing left to decide. */
export function trialNoteState(
  note: TrialNote,
  automation: Pick<BotAutomationFacts, 'enabled' | 'trial'> | undefined
): 'waiting' | 'started' | 'over' {
  if (!automation) {
    return 'over'
  }
  if (automation.trial) {
    return automation.trial.lastTrialRunId === note.runId ? 'waiting' : 'over'
  }
  return note.trialKind !== 'edit' && automation.enabled ? 'started' : 'over'
}

export function NativeChatAutomationTrialActions({
  note
}: {
  note: AutomationResultNote
}): React.JSX.Element | null {
  const t = useTranslate()
  const owner = useNativeChatVisualOwner()
  const activity = useBotActivityRead(useBotForWorkspace(owner?.worktreeId ?? null))
  const [acceptingTrial, setAcceptingTrial] = useState(false)
  const [retryingTrial, setRetryingTrial] = useState(false)
  const [discardingTrial, setDiscardingTrial] = useState(false)
  const [acceptedTrial, setAcceptedTrial] = useState(false)
  const [discardedTrial, setDiscardedTrial] = useState(false)
  const target = owner?.target ?? { kind: 'local' as const }
  const handleAcceptTrial = async (): Promise<void> => {
    setAcceptingTrial(true)
    try {
      await acceptAutomationTrialForTarget(target, note.automationId)
      setAcceptedTrial(true)
      toast.success(
        note.trialKind === 'edit'
          ? t('automations.trial.acceptedEditToast', 'Switched to the new settings.')
          : t('automations.trial.acceptedNewToast', 'Started on schedule.')
      )
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    }
    setAcceptingTrial(false)
  }
  const handleRetryTrial = async (): Promise<void> => {
    setRetryingTrial(true)
    try {
      await runAutomationTrialForTarget(target, note.automationId, note.trialKind)
      toast.success(t('automations.trial.restartedToast', 'Started another trial run.'))
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    }
    setRetryingTrial(false)
  }
  const handleDiscardTrial = async (): Promise<void> => {
    setDiscardingTrial(true)
    try {
      await discardAutomationTrialForTarget(target, note.automationId)
      setDiscardedTrial(true)
      toast.success(
        note.trialKind === 'edit'
          ? t('automations.trial.discardedEditToast', 'Kept the current settings.')
          : t(
              'automations.trial.discardedNewToast',
              'Kept paused. You can enable it anytime.'
            )
      )
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    }
    setDiscardingTrial(false)
  }
  const automation = activity?.automations.find(
    (entry) => entry.automation.id === note.automationId
  )?.automation
  const state = trialNoteState(note, automation)
  const accepted = acceptedTrial || state === 'started'
  if (!activity || (state === 'over' && !accepted && !discardedTrial)) {
    return null
  }
  const trial = automation?.trial
  return (
    <div className="mt-2.5">
      <AutomationTrialBanner
        compact
        trialKind={note.trialKind ?? 'new'}
        status={trial?.status ?? 'ready'}
        failureKind={trial?.failureKind}
        failureReason={trial?.failureReason}
        isAccepting={acceptingTrial}
        isRetrying={retryingTrial}
        isDiscarding={discardingTrial}
        accepted={accepted}
        discarded={discardedTrial}
        onAccept={() => void handleAcceptTrial()}
        onRetry={() => void handleRetryTrial()}
        onDiscard={() => void handleDiscardTrial()}
        onEdit={() => openBotAutomation(getRuntimeTargetHostId(target), note.automationId, null)}
      />
    </div>
  )
}
