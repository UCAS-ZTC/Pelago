// The owner's answers to one proposed workflow: confirm, try once, ask for changes, drop it.
import { useCallback, useRef, useState, useSyncExternalStore } from 'react'
import { toast } from 'sonner'
import type { PelagoPipelinesRpcTarget } from '@/components/pelago-pipelines/pelago-pipelines-client'
import { useTranslate } from '@/i18n/use-translate'
import { runWithFinally } from '@/lib/run-with-finally'
import type { Bot } from '../../../../shared/bot-types'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type {
  PelagoWorkflowDraft,
  PelagoWorkflowUiConfirmSource
} from '../../../../shared/ztc-bots/pelago-workflow-plan'
import {
  confirmWorkflowDraft,
  discardWorkflowDraft,
  tryWorkflowDraft,
  undoConfirmWorkflowDraft
} from './pelago-workflow-drafts-client'
import { refreshWorkflowDrafts } from './pelago-workflow-drafts-store'
import {
  changeWorkflowMessage,
  tellEmployee,
  workflowContact
} from './pelago-workflow-employee-message'

export type WorkflowDraftOutcome = 'enabled' | 'saved' | 'discarded'
export type WorkflowDraftBusy = 'confirm' | 'trial' | 'change' | 'discard'
export const WORKFLOW_CONFIRM_UNDO_MS = 10_000

export type WorkflowDraftAnswerRecord = {
  hostId: ExecutionHostId
  pipelineId: string
  revision: number
  name: string
  outcome: WorkflowDraftOutcome
  confirmedAt?: number
  undoDeadlineAt?: number
}

// What was answered in this window, so that a chat row drawn again can still say it and offer 10s undo.
const outcomes = new Map<string, WorkflowDraftAnswerRecord>()
const changesAsked = new Set<string>()
const listeners = new Set<() => void>()
const expiryTimers = new Map<string, ReturnType<typeof setTimeout>>()
const EMPTY_RECORDS: readonly WorkflowDraftAnswerRecord[] = []
let recentConfirmedSnapshot: readonly WorkflowDraftAnswerRecord[] = EMPTY_RECORDS

const notifyOutcomes = (): void => {
  const now = Date.now()
  const active: WorkflowDraftAnswerRecord[] = []
  for (const entry of outcomes.values()) {
    if (
      (entry.outcome === 'enabled' || entry.outcome === 'saved') &&
      entry.undoDeadlineAt !== undefined &&
      entry.undoDeadlineAt > now
    ) {
      active.push(entry)
    }
  }
  recentConfirmedSnapshot = active.length === 0 ? EMPTY_RECORDS : active
  for (const listener of listeners) {
    listener()
  }
}

function scheduleUndoExpiryRefresh(key: string, undoDeadlineAt: number | undefined): void {
  const prev = expiryTimers.get(key)
  if (prev !== undefined) {
    clearTimeout(prev)
    expiryTimers.delete(key)
  }
  if (undoDeadlineAt === undefined) {
    return
  }
  const waitMs = Math.max(0, undoDeadlineAt - Date.now()) + 20
  expiryTimers.set(
    key,
    setTimeout(() => {
      expiryTimers.delete(key)
      notifyOutcomes()
    }, waitMs)
  )
}

function subscribeOutcomes(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

const readRecentConfirmed = (): readonly WorkflowDraftAnswerRecord[] => recentConfirmedSnapshot

const draftKey = (hostId: ExecutionHostId, pipelineId: string, revision: number): string =>
  `${hostId}\u0000${pipelineId}\u0000${revision}`

export function answeredRecordHere(
  hostId: ExecutionHostId,
  pipelineId: string,
  revision: number
): WorkflowDraftAnswerRecord | null {
  return outcomes.get(draftKey(hostId, pipelineId, revision)) ?? null
}

export function answeredHere(
  hostId: ExecutionHostId,
  pipelineId: string,
  revision: number
): WorkflowDraftOutcome | null {
  return answeredRecordHere(hostId, pipelineId, revision)?.outcome ?? null
}

export function useAnsweredWorkflowRecord(
  hostId: ExecutionHostId,
  pipelineId: string,
  revision: number
): WorkflowDraftAnswerRecord | null {
  const getSnapshot = useCallback(
    () => outcomes.get(draftKey(hostId, pipelineId, revision)) ?? null,
    [hostId, pipelineId, revision]
  )
  return useSyncExternalStore(subscribeOutcomes, getSnapshot, () => null)
}

export function useRecentConfirmedWorkflows(
  hostId: ExecutionHostId
): WorkflowDraftAnswerRecord[] {
  const all = useSyncExternalStore(subscribeOutcomes, readRecentConfirmed, () => EMPTY_RECORDS)
  return all.filter((entry) => entry.hostId === hostId)
}

export async function undoConfirmedWorkflowDraftHere(
  target: PelagoPipelinesRpcTarget,
  hostId: ExecutionHostId,
  pipelineId: string,
  revision: number
): Promise<boolean> {
  await undoConfirmWorkflowDraft(target, { pipelineId, revision })
  const key = draftKey(hostId, pipelineId, revision)
  scheduleUndoExpiryRefresh(key, undefined)
  outcomes.delete(key)
  notifyOutcomes()
  void refreshWorkflowDrafts(hostId)
  return true
}

export function forgetWorkflowAnswersForTests(): void {
  for (const timer of expiryTimers.values()) {
    clearTimeout(timer)
  }
  expiryTimers.clear()
  outcomes.clear()
  changesAsked.clear()
  notifyOutcomes()
}

export type WorkflowDraftCard = {
  draft: PelagoWorkflowDraft
  busy: WorkflowDraftBusy | null
  /** The newest trial of this revision, also right after it was started here. */
  trialRunId: string | null
  /** Who takes the wish for a change; null with nobody at work. */
  contact: Bot | null
  changeAsked: boolean
  confirm: () => Promise<void>
  /** True once the trial is under way. */
  tryOnce: (input: Record<string, unknown>) => Promise<boolean>
  discard: () => Promise<void>
  /** True once the employee has the words. */
  askForChange: (words: string) => Promise<boolean>
}

/** Its caller draws a card per revision (`key`), so nothing said about one is shown on the next. */
export function useWorkflowDraftCard({
  draft,
  hostId,
  target,
  bots,
  confirmSource,
  sendHere,
  onAnswered
}: {
  draft: PelagoWorkflowDraft
  hostId: ExecutionHostId
  target: PelagoPipelinesRpcTarget
  bots: readonly Bot[]
  /** Recorded in the governance audit log as the entry surface of this confirmation. */
  confirmSource?: PelagoWorkflowUiConfirmSource
  /** Sends into the chat the card stands in; elsewhere the words go to the employee's chat. */
  sendHere?: (text: string) => Promise<boolean>
  onAnswered?: (outcome: WorkflowDraftOutcome) => void
}): WorkflowDraftCard {
  const t = useTranslate()
  const { pipelineId, revision, name } = draft
  const key = draftKey(hostId, pipelineId, revision)
  const [busy, setBusy] = useState<WorkflowDraftBusy | null>(null)
  const [startedRun, setStartedRun] = useState<{ key: string; runId: string } | null>(null)
  const [changeAsked, setChangeAsked] = useState(() => changesAsked.has(key))
  const working = useRef(false)
  const contact = workflowContact(bots, draft.createdByBotId)

  const act = async (kind: WorkflowDraftBusy, work: () => Promise<void>): Promise<void> => {
    if (working.current) {
      return
    }
    working.current = true
    setBusy(kind)
    await runWithFinally(
      () =>
        work().catch((error: unknown) => {
          toast.error(
            error instanceof Error
              ? error.message
              : t('pelago.workflows.answerFailed', 'That did not work. Please try again.')
          )
          // The usual reason is that the plan changed meanwhile; the newest one is shown then.
          void refreshWorkflowDrafts(hostId)
        }),
      () => {
        working.current = false
        setBusy(null)
      }
    )
  }

  const settle = (
    outcome: WorkflowDraftOutcome,
    extra?: { confirmedAt?: number; undoDeadlineAt?: number }
  ): void => {
    outcomes.set(key, {
      hostId,
      pipelineId,
      revision,
      name,
      outcome,
      ...extra
    })
    scheduleUndoExpiryRefresh(key, extra?.undoDeadlineAt)
    notifyOutcomes()
    void refreshWorkflowDrafts(hostId)
    onAnswered?.(outcome)
  }

  return {
    draft,
    busy,
    trialRunId: startedRun?.key === key ? startedRun.runId : draft.trialRunId,
    contact,
    changeAsked,
    confirm: () =>
      act('confirm', async () => {
        const result = await confirmWorkflowDraft(target, {
          pipelineId,
          revision,
          ...(confirmSource ? { confirmSource } : {})
        })
        const now = result.confirmedAt ?? Date.now()
        const undoDeadlineAt = result.undoDeadlineAt ?? now + WORKFLOW_CONFIRM_UNDO_MS
        const scheduled = draft.plan.schedule !== null
        toast.success(
          scheduled
            ? t('pelago.workflows.enabledToast', '“{{name}}” is on.', { name })
            : t('pelago.workflows.savedToast', '“{{name}}” is saved. Start it whenever you like.', {
                name
              })
        )
        settle(scheduled ? 'enabled' : 'saved', { confirmedAt: now, undoDeadlineAt })
      }),
    tryOnce: async (input) => {
      let started = false
      await act('trial', async () => {
        const { runId } = await tryWorkflowDraft(target, { pipelineId, revision }, input)
        started = true
        setStartedRun({ key, runId })
        void refreshWorkflowDrafts(hostId)
      })
      return started
    },
    discard: () =>
      act('discard', async () => {
        await discardWorkflowDraft(target, { pipelineId, revision })
        settle('discarded')
      }),
    askForChange: async (words) => {
      if (!contact && !sendHere) {
        return false
      }
      let taken = false
      await act('change', async () => {
        const text = changeWorkflowMessage(
          { name, words, active: draft.replacesVersion !== null },
          t
        )
        if (sendHere) {
          taken = await sendHere(text)
          if (!taken) {
            throw new Error(
              t('pelago.workflows.change.notSent', 'The message was not sent. Please try again.')
            )
          }
        } else if (contact) {
          taken = await tellEmployee(contact, text, t)
        }
        if (taken) {
          changesAsked.add(key)
          setChangeAsked(true)
        }
      })
      return taken
    }
  }
}
