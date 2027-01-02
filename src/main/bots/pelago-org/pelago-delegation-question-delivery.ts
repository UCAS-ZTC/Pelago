// Delivery, wake withdrawal, and automatic failover upward for delegation questions.
import type { Bot } from '../../../shared/bot-types'
import type { PelagoDelegationQuestionRecord } from '../../../shared/ztc-bots/pelago-delegation-question-contract'
import { PELAGO_MAX_DELEGATION_DEPTH } from '../../../shared/ztc-bots/pelago-org-schema'
import { ancestorBotsOf } from '../../../shared/ztc-bots/pelago-org-tree'
import {
  buildDelegationQuestionPrompt,
  buildQuestionWakeMessageId
} from './pelago-delegation-question-prompts'
import {
  advanceQuestionOneHop,
  isQuestionTargetChatReachable
} from './pelago-delegation-question-routing'
import type { PelagoSupervisorDeps } from './pelago-delegation-supervisor-types'

export async function withdrawQuestionWakesForHops(
  deps: PelagoSupervisorDeps,
  question: PelagoDelegationQuestionRecord,
  bots: readonly Bot[]
): Promise<void> {
  if (!deps.withdrawQueuedDelegationWakes) {
    return
  }
  const seen = new Set<string>()
  const targets: { botId: string; sessionId: string | null }[] = []
  if (question.currentTargetBotId) {
    targets.push({ botId: question.currentTargetBotId, sessionId: question.currentTargetSessionId })
  }
  for (const hop of question.hopChain) {
    if (hop.botId) {
      targets.push({ botId: hop.botId, sessionId: hop.sessionId })
    }
  }
  for (const t of targets) {
    const key = `${t.botId}:${t.sessionId ?? ''}`
    if (seen.has(key)) {
      continue
    }
    seen.add(key)
    const bot = bots.find((entry) => entry.id === t.botId)
    if (bot) {
      await deps
        .withdrawQueuedDelegationWakes(bot, t.sessionId, question.questionId)
        .catch(() => undefined)
    }
  }
}

export async function sendQuestionMessage(
  deps: PelagoSupervisorDeps,
  bot: Bot,
  sessionId: string | null,
  prompt: string,
  routing: {
    taskKind?: 'report_upward' | 'delegation_code' | 'delegation_general'
    messageId?: string
    delivery?: 'queue' | 'now'
    readExternalContent?: boolean
    source?: string
  }
): Promise<{ sessionId: string | null; delivered: boolean }> {
  if (deps.deliverWorkMessage) {
    return deps.deliverWorkMessage(bot, sessionId, prompt, routing)
  }
  const res = await deps.sendToBotSession(bot, sessionId, prompt, routing)
  return { sessionId: typeof res === 'string' ? res : sessionId, delivered: true }
}

export async function deliverQuestionToCurrentTargetOrEscalate(
  deps: PelagoSupervisorDeps,
  question: PelagoDelegationQuestionRecord,
  now: number,
  options?: { escalationNote?: string | null }
): Promise<PelagoDelegationQuestionRecord> {
  const store = deps.store()
  const bots = deps.listBots()
  const departments = deps.listDepartments ? await deps.listDepartments() : undefined
  let current = question
  let note = options?.escalationNote ?? null

  for (let hop = 0; hop <= PELAGO_MAX_DELEGATION_DEPTH + 3; hop += 1) {
    if (!current.currentTargetBotId) {
      if (current.ownerNotifiedAt === null) {
        current =
          (await store.updateDelegationQuestion(
            current.questionId,
            { ownerNotifiedAt: now },
            now,
            ['open']
          )) ?? current
        await deps.notifyOwnerQuestion?.(current).catch(() => undefined)
        await deps.emitEvent({
          type: 'delegation.question_asked',
          source: current.askerBotId ? `bot:${current.askerBotId}` : 'owner',
          subject: current.delegationId ?? current.questionId,
          actorBotId: current.askerBotId ?? undefined,
          payload: {
            questionId: current.questionId,
            delegationId: current.delegationId,
            pipelineRunId: current.pipelineRunId,
            targetBotId: null,
            waitingForOwner: true
          },
          result: { ok: true, status: 'open', waitingForOwner: true }
        })
      }
      deps.notifyChanged()
      return current
    }

    const targetBot = bots.find((entry) => entry.id === current.currentTargetBotId) ?? null
    const askerName =
      (current.askerBotId ? bots.find((entry) => entry.id === current.askerBotId)?.name : null) ??
      current.askerBotId ??
      'Employee'
    let delivered = false
    if (isQuestionTargetChatReachable(deps, targetBot, current.currentTargetSessionId) && targetBot) {
      const hasSuperior = Boolean(
        ancestorBotsOf(bots, targetBot.id, departments).some((b) => !b.paused)
      )
      const keptNotes = await deps
        .notesForAnswer?.({
          bot: targetBot,
          sessionId: current.currentTargetSessionId,
          question: current.questionText
        })
        .catch(() => null)
      const prompt = buildDelegationQuestionPrompt({
        question: current,
        askerName,
        targetAgent: targetBot.agent,
        targetSessionId: current.currentTargetSessionId,
        hasSuperior,
        escalationNote: note,
        keptNotes
      })
      const messageId = buildQuestionWakeMessageId(current.questionId, targetBot.id, now)
      try {
        const sent = await sendQuestionMessage(
          deps,
          targetBot,
          current.currentTargetSessionId,
          prompt,
          {
            taskKind: 'report_upward',
            messageId,
            ...(current.readExternalContent ? { readExternalContent: true } : {})
          }
        )
        delivered = sent.delivered
      } catch {
        delivered = false
      }
    }
    if (delivered) {
      deps.armWatchdog?.()
      deps.notifyChanged()
      await deps.emitEvent({
        type: 'delegation.question_asked',
        source: current.askerBotId ? `bot:${current.askerBotId}` : 'owner',
        subject: current.delegationId ?? current.questionId,
        actorBotId: current.askerBotId ?? undefined,
        payload: {
          questionId: current.questionId,
          delegationId: current.delegationId,
          pipelineRunId: current.pipelineRunId,
          targetBotId: current.currentTargetBotId
        },
        result: { ok: true, status: 'open', targetBotId: current.currentTargetBotId }
      })
      return current
    }

    const next = await advanceQuestionOneHop(deps, current, now, {
      reason: targetBot ? 'chat_missing' : 'target_deleted',
      note: `${targetBot?.name ?? current.currentTargetBotId} could not be reached.`
    })
    if (!next) {
      return current
    }
    current = next
    note = `${targetBot?.name ?? 'Previous manager'} could not be reached.`
  }
  return current
}
