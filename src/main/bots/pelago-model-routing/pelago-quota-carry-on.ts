// The messages of a turn that ended because its account has no quota left, sent once more into the same chat after
// another model took over. Each keeps whom it is from, so the turn it opens may do exactly what the first one might.
import type { AgentJournalTypedBy } from '../../../shared/agent-session/journal/agent-journal-typed-by'
import type {
  AgentJournalMessageItem,
  AgentJournalRenderItem
} from '../../../shared/agent-session/journal/agent-session-journal-types'
import type { AgentMessageSource } from '../../../shared/agent-session/journal/agent-session-message-source'
import { readAgentJournalTurn } from '../../../shared/agent-session/lifecycle/records/agent-session-turn-record'
import { isFinalAutomationRunStatus } from '../../../shared/automations/history/automation-run'
import type { Bot, BotAgent } from '../../../shared/bot-types'
import { PELAGO_ACTIVE_DELEGATION_STATUSES } from '../../../shared/ztc-bots/pelago-delegation-contract'
import { pelagoWorkNotice } from '../../../shared/ztc-bots/pelago-work-notice'
import { isRuntimeEmergencyStopped } from '../../automations/emergency-stop/automation-emergency-stop-gate'
import { isAutomaticSessionOrigin } from '../../automations/emergency-stop/automation-emergency-stop-session-origin'
import { isSubagentProducerLinkage } from '../../native-chat/agent-session-wire/journal-ingress/pelago-assistant-message-attribution'
import {
  currentRecordedTurnOfSession,
  hasTurnReadExternalContent,
  markNextTurnReadExternalContent
} from '../../pelago-direct/pelago-direct-turn-external-reads'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { runtimeBotChats } from '../bot-chat-session'
import type { BotRunFields } from '../bot-run-message-body'
import type { BotRunSend } from '../bot-run-turn-watch'
import { isDeliveredTurnAccepted } from '../pelago-org/pelago-delegation-wake-guard'
import { isStoppedTaskChat } from '../pelago-org/pelago-stopped-task-chats'
import { mintFailoverRetryMessageId } from './pelago-failover-retry-id'
import {
  readDoneBefore,
  splitCarryOnNote,
  withCarryOnNote,
  type DoneBefore
} from './pelago-quota-done-before'

const MAX_MESSAGE_CHARS = 64_000
const MAX_MESSAGES = 8

export type CarriedMessage = {
  text: string
  run: BotRunFields
  from?: AgentMessageSource
  /** The owner typed it: what they name in it stays open to the employee. */
  typedBy?: AgentJournalTypedBy
}

export type QuotaCarryOn = {
  messages: CarriedMessage[]
  before: DoneBefore
  /** Nothing of it was begun by the owner in the chat: a task, a schedule, a workflow step, mail, an event. */
  isPelagosWork: boolean
  /** Where the first message came from, as the company's records know it. */
  origin: 'step' | 'task' | 'other'
}

/** Null for a message that cannot be sent again as what it was: a command, or words of somebody outside. */
function carriedMessage(body: AgentJournalMessageItem): CarriedMessage | null {
  const isOther =
    body.command ||
    body.sentAs ||
    body.skills?.length ||
    body.asker ||
    body.carriedAskers?.length ||
    body.carriedCards?.length ||
    body.connectorDelivery ||
    body.connectorClaim ||
    body.connectorConversation ||
    body.tookOver ||
    body.itemOwner ||
    (body.typedBy && body.typedBy.by !== 'host') ||
    (body.origin !== undefined && body.origin !== 'connector' && body.origin !== 'automation-run') ||
    (body.from && body.from.orchestration?.message !== 'mail-notice')
  if (isOther) {
    return null
  }
  const texts: string[] = []
  const images: { path: string }[] = []
  for (const block of body.blocks) {
    if (block.type === 'text') {
      texts.push(block.text)
    } else if (block.type === 'image-ref' && block.path) {
      images.push({ path: block.path })
    } else {
      return null
    }
  }
  // Not trimmed: a notice of mail names places in its text.
  const text = texts.join('\n')
  if (!text.trim() || text.length > MAX_MESSAGE_CHARS) {
    return null
  }
  return {
    text,
    run: {
      ...(body.memorySource ? { memorySource: body.memorySource } : {}),
      ...(body.triggeredBy ? { triggeredBy: body.triggeredBy } : {}),
      ...(body.automationRun ? { automationRun: body.automationRun } : {}),
      ...(body.origin === 'connector' ? { origin: body.origin } : {}),
      ...(images.length > 0 ? { images } : {})
    },
    ...(body.from ? { from: body.from } : {}),
    ...(body.typedBy ? { typedBy: body.typedBy } : {})
  }
}

const isPelagos = ({ run, from }: CarriedMessage): boolean =>
  from !== undefined || run.memorySource !== undefined || run.automationRun !== undefined || run.origin === 'connector'

function isNewestTurn(items: readonly AgentJournalRenderItem[], turnItemId: string): boolean {
  const turn = items.find((item) => item.itemId === turnItemId)
  return (
    turn !== undefined &&
    !items.some(
      (item) =>
        item.itemId !== turnItemId &&
        item.sequence > turn.sequence &&
        readAgentJournalTurn(item.body) !== null
    )
  )
}

const NOTHING_DONE: DoneBefore = { done: [], unclear: [] }

/** A message the program refused before any turn. One that waits as a card, or as mail, goes again by itself. */
export function readRefusedCarryOn(body: AgentJournalMessageItem): QuotaCarryOn | null {
  const message = carriedMessage(body)
  return message && isPelagos(message) && !message.from ? carryOnOf([message], body, NOTHING_DONE) : null
}

function carryOnOf(
  messages: readonly CarriedMessage[],
  opener: AgentJournalMessageItem,
  now: DoneBefore
): QuotaCarryOn {
  const first = splitCarryOnNote(messages[0]!.text)
  const origin = pelagoWorkNotice(opener)?.mark.origin
  return {
    messages: [{ ...messages[0]!, text: first.text }, ...messages.slice(1)],
    before: {
      done: [...new Set([...first.before.done, ...now.done])],
      unclear: [...new Set([...first.before.unclear, ...now.unclear])]
    },
    isPelagosWork: messages.every(isPelagos),
    origin: origin === 'pipeline' ? 'step' : origin === 'delegation' ? 'task' : 'other'
  }
}

/** What is to be sent again; null when the turn cannot be repeated, or the chat already went on. */
export function readQuotaCarryOn(input: {
  turnItemId: string
  turnItems: readonly AgentJournalRenderItem[]
  openerMessages: readonly AgentJournalRenderItem[]
  allItems: readonly AgentJournalRenderItem[]
}): QuotaCarryOn | null {
  const openers = input.openerMessages.flatMap((item) =>
    item.body.kind === 'message' && item.body.role === 'user' && !isSubagentProducerLinkage(item)
      ? [item.body]
      : []
  )
  if (
    openers.length === 0 ||
    openers.length > MAX_MESSAGES ||
    !isNewestTurn(input.allItems, input.turnItemId)
  ) {
    return null
  }
  const messages = openers.flatMap((body) => carriedMessage(body) ?? [])
  return messages.length === openers.length
    ? carryOnOf(messages, openers[0]!, readDoneBefore(input.turnItems))
    : null
}

/** What the owner wrote in a chat goes again only while nothing was carried out of it: then it is theirs to say. */
export const mayGoAgain = (carry: QuotaCarryOn): boolean =>
  carry.isPelagosWork || (carry.before.done.length === 0 && carry.before.unclear.length === 0)

/** Whether the work is still wanted: nobody stopped or handed it in while the account was found to be empty. */
export async function isStillWanted(
  runtime: OrcaRuntimeService,
  bot: Bot,
  sessionId: string,
  carry: QuotaCarryOn
): Promise<boolean> {
  if (!carry.isPelagosWork) {
    return true
  }
  const current = runtime.bots.list().find((entry) => entry.id === bot.id)
  if (!current || current.paused || isStoppedTaskChat(sessionId)) {
    return false
  }
  if (carry.origin === 'step' && !runtime.pelagoPipelines?.getBoundBotIdForSession?.(sessionId)) {
    return false
  }
  if (carry.origin === 'task') {
    const task = await runtime.pelagoOrg.findLatestDelegationForSession(sessionId)
    // A message about another task (a report from below) is still wanted after the chat's own was handed in.
    const isOver =
      task.kind === 'found' &&
      carry.messages[0]!.text.includes(task.record.delegationId) &&
      ![...PELAGO_ACTIVE_DELEGATION_STATUSES, 'stalled'].includes(task.record.status)
    if (isOver || task.kind === 'unreadable') {
      return false
    }
  }
  const runId = carry.messages[0]?.run.automationRun?.runId
  const run = runId ? runtime.listAutomationRuns?.().find((entry) => entry.id === runId) : undefined
  if (run && isFinalAutomationRunStatus(run.status)) {
    return false
  }
  return !(
    (await isRuntimeEmergencyStopped(runtime)) && (await isAutomaticSessionOrigin(runtime, sessionId))
  )
}

/** Sends it into the same chat; null when the chat did not take it. */
export async function sendQuotaCarryOn(
  runtime: OrcaRuntimeService,
  bot: Bot,
  sessionId: string,
  carry: QuotaCarryOn,
  change: { from: string; nextAgent: BotAgent }
): Promise<BotRunSend | null> {
  const priorTurnId = hasTurnReadExternalContent(sessionId)
    ? currentRecordedTurnOfSession(sessionId)
    : undefined
  let opening: BotRunSend | null = null
  for (const message of carry.messages) {
    const clientMessageId = mintFailoverRetryMessageId(Date.now())
    const text = opening ? message.text : withCarryOnNote(message.text, change.from, carry.before)
    const sent = await runtimeBotChats(runtime).sendToSession(
      bot.id,
      sessionId,
      text,
      {
        ...message.run,
        messageId: clientMessageId,
        // What came while the first turn ran belongs into its one turn again; Antigravity would drop the turn for it.
        ...(opening && change.nextAgent !== 'antigravity' ? { delivery: 'now' as const } : {})
      },
      message.from,
      // Only while every word of it is the owner's.
      message.typedBy && text === message.text ? { typedBy: message.typedBy } : undefined
    )
    if (!isDeliveredTurnAccepted(sent.outcome)) {
      if (!opening) {
        return null
      }
      console.warn('[bots] a later message of a turn without quota was not taken again')
      continue
    }
    if (!opening) {
      opening = { sessionId, clientMessageId, fingerprint: sent.fingerprint }
      if (priorTurnId !== undefined) {
        // The work still rests on what the first turn read outside.
        markNextTurnReadExternalContent(sessionId, { priorTurnId })
      }
    }
  }
  return opening
}
