import React, { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { useTranslate } from '@/i18n/use-translate'
import { openBotAutomation } from '@/components/bots/bot-automation-open'
import { useBotForWorkspace } from '@/components/bots/bot-workspace'
import { useBotActivity } from '@/components/bots/use-bot-activity'
import { getRuntimeTargetHostId } from '@/runtime/rpc/targets/runtime-client-target'
import {
  acceptAutomationTrialForTarget,
  discardAutomationTrialForTarget,
  runAutomationTrialForTarget
} from '@/components/automations/hosts/automation-trial-merge-client'
import { AutomationTrialBanner } from '@/components/automations/runs/AutomationTrialBanner'
import {
  AUTOMATION_RESULT_NOTE_COPY as COPY,
  type AutomationResultNote
} from '../../../../../shared/bots/bot-automation-result-note'
import {
  automationRowMark,
  type AutomationRowMark
} from '../../../../../shared/automations/automation-chat-row'
import { NativeChatMarkdown } from '../markdown/NativeChatMarkdown'
import { NativeChatCodeBlock } from '../markdown/code/NativeChatCodeBlock'
import { PelagoDeliverableFileChip } from '@/components/pelago-org/PelagoDeliverableFileChip'
import {
  AutomationOutcomeBadge,
  automationOutcomeLabel
} from '@/components/automations/runs/AutomationOutcomeBadge'
import {
  formatAutomationCost,
  formatOwnLoginCostNotice,
  formatOwnLoginCostShort
} from '@/components/automations/runs/automation-usage-model'
import { useNativeChatVisualOwner } from '../media/visuals/native-chat-visual-owner'
import { useNativeChatDisclosure } from '../messages/disclosure/native-chat-disclosure-store'
import { useAutomationRunWording } from './automation-run-wording'
import { RUN_LINK_BUTTON } from './automation-run-link-button'
import { NativeChatAutomationRowFrame, ROW_NOTE } from './NativeChatAutomationRowFrame'

// The note carries no rules; past every schedule, so no schedule is worded.
const NO_RULES = { dtstart: Number.MAX_SAFE_INTEGER, rrule: '' }

/** Its automation's mark while the bot still has it; else what the note recorded. */
function useResultMark(note: AutomationResultNote): AutomationRowMark {
  const owner = useNativeChatVisualOwner()
  const bot = useBotForWorkspace(owner?.worktreeId ?? null)
  const row = useBotActivity(bot).automations.find(
    (entry) => entry.automation.id === note.automationId
  )
  if (row) {
    return automationRowMark(row.automation)
  }
  return note.trigger === 'schedule' ? 'schedule' : 'event'
}

/** A result up to about a screen stands there whole; a longer one starts cut, with Show more. */
const isLong = (result: string): boolean => result.length > 2_500 || result.split('\n').length > 40

/** An automation run's result in its bot's Chat. The person asked for it, so it is open from the start: a row
 *  that only says "finished" delivers nothing. */
export function NativeChatAutomationResultRow({
  note,
  cleared = false
}: {
  note: AutomationResultNote
  /** A later /clear left it unread for good. */
  cleared?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  useTranslation()
  const owner = useNativeChatVisualOwner()
  const { say } = useAutomationRunWording(NO_RULES)
  const { open, setOpen } = useNativeChatDisclosure(
    `automation-result:${note.runId}`,
    note.result.trim() !== ''
  )
  const finished = note.outcome === 'finished'
  const label = note.trigger === 'schedule' ? say('scheduled') : say('event')
  const status =
    finished && note.runOutcome
      ? automationOutcomeLabel(note.runOutcome, t)
      : finished
        ? say('finished')
        : say('couldNotFinish')
  const costText =
    typeof note.costUsd === 'number'
      ? formatAutomationCost(note.costUsd, t)
      : note.costUnavailableReason === 'engine_own_login'
        ? formatOwnLoginCostShort(t)
        : null
  const costTitle =
    note.costUnavailableReason === 'engine_own_login' ? formatOwnLoginCostNotice(t) : undefined
  const canOpenLocalFile = (owner?.target ?? { kind: 'local' }).kind === 'local'
  const [acceptingTrial, setAcceptingTrial] = useState(false)
  const [retryingTrial, setRetryingTrial] = useState(false)
  const [discardingTrial, setDiscardingTrial] = useState(false)
  const [acceptedTrial, setAcceptedTrial] = useState(false)
  const [discardedTrial, setDiscardedTrial] = useState(false)
  const target = owner?.target ?? { kind: 'local' as const }
  const trialFailed = !finished || note.result.trim() === ''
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
    } finally {
      setAcceptingTrial(false)
    }
  }
  const handleRetryTrial = async (): Promise<void> => {
    setRetryingTrial(true)
    try {
      await runAutomationTrialForTarget(target, note.automationId, note.trialKind)
      toast.success(t('automations.trial.restartedToast', 'Started another trial run.'))
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    } finally {
      setRetryingTrial(false)
    }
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
    } finally {
      setDiscardingTrial(false)
    }
  }
  return (
    <NativeChatAutomationRowFrame
      mark={useResultMark(note)}
      lead={note.trial === true ? t('automations.trial.badge', 'Trial') : label}
      name={note.automationName}
      status={status}
      failed={!finished}
      timestamp={note.at}
      open={open}
      onToggle={() => setOpen(!open)}
      clampDetails={isLong(note.result)}
    >
      <>
        {note.trial === true || note.runOutcome || costText ? (
          <div className="mb-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            {note.trial === true ? (
              <Badge variant="outline" data-testid="chat-automation-trial-badge">
                {t('automations.trial.badge', 'Trial')}
              </Badge>
            ) : null}
            {note.runOutcome ? <AutomationOutcomeBadge outcome={note.runOutcome} pill /> : null}
            {costText ? (
              <span className="tabular-nums" title={costTitle}>
                {costText}
              </span>
            ) : null}
          </div>
        ) : null}
        {note.earlierMissedCount && note.earlierMissedCount > 0 ? (
          <div
            data-testid="chat-automation-earlier-missed"
            className="mb-2 rounded-md border border-border/50 bg-muted/40 px-2.5 py-1.5 text-xs text-muted-foreground"
          >
            {t(
              'automations.missed.earlierAlsoMissed',
              'Also missed {{count}} earlier scheduled time while offline.',
              { count: note.earlierMissedCount }
            )}
          </div>
        ) : null}
        {note.runOutcome === 'needs_owner' && note.outcomeNeeds ? (
          <div
            data-chat-automation-needs-owner=""
            className="mb-2 rounded-md border border-border bg-muted/40 px-2.5 py-1.5 text-xs text-foreground"
          >
            <span className="font-medium text-status-warning-text">
              {t('automations.outcome.needsOwner', 'Needs you')}
            </span>
            {': '}
            <span>{note.outcomeNeeds}</span>
          </div>
        ) : null}
        <NativeChatMarkdown
          content={note.result}
          variant="document"
          renderCodeBlock={NativeChatCodeBlock}
          className="text-sm text-card-foreground"
        />
        {note.deliverables && note.deliverables.length > 0 ? (
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            {note.deliverables.map((item) => (
              <PelagoDeliverableFileChip
                key={`${item.path}:${item.name}`}
                filePath={item.path}
                canOpenLocalFile={canOpenLocalFile}
                variant="row"
              />
            ))}
          </div>
        ) : null}
        {note.trial === true ? (
          <div className="mt-2.5">
            <AutomationTrialBanner
              compact
              trialKind={note.trialKind ?? 'new'}
              status={trialFailed ? 'failed' : 'ready'}
              failureKind={
                note.stopped
                  ? 'stopped'
                  : !finished
                    ? 'failed'
                    : note.result.trim() === ''
                      ? 'empty_reply'
                      : undefined
              }
              failureReason={!finished ? note.result.trim() || undefined : undefined}
              isAccepting={acceptingTrial}
              isRetrying={retryingTrial}
              isDiscarding={discardingTrial}
              accepted={acceptedTrial}
              discarded={discardedTrial}
              onAccept={() => void handleAcceptTrial()}
              onRetry={() => void handleRetryTrial()}
              onDiscard={() => void handleDiscardTrial()}
              onEdit={() =>
                openBotAutomation(getRuntimeTargetHostId(target), note.automationId, null)
              }
            />
          </div>
        ) : null}
        <p className={`${ROW_NOTE} mt-2`}>
          {note.readWith !== undefined
            ? t('components.native-chat.automationResult.read', COPY.read, {
                name: note.botName
              })
            : cleared
              ? t('components.native-chat.automationResult.cleared', COPY.cleared, {
                  name: note.botName
                })
              : t('components.native-chat.automationResult.notRead', COPY.notRead, {
                  name: note.botName
                })}
        </p>
        <div className="mt-2">
          <button
            type="button"
            className={RUN_LINK_BUTTON}
            onClick={() =>
              openBotAutomation(
                getRuntimeTargetHostId(owner?.target ?? { kind: 'local' }),
                note.automationId,
                note.runId
              )
            }
          >
            {t('components.native-chat.automationResult.openRun', COPY.openRun)}
          </button>
        </div>
      </>
    </NativeChatAutomationRowFrame>
  )
}
