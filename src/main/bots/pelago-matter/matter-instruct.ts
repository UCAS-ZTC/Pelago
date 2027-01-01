// More instructions from the owner for a matter under way. They are the owner's own words, sent the way the owner writes
// in that chat: read at once where the employee works on it, and otherwise with its next turn.
import type {
  PelagoMatterInstructResult,
  PelagoMatterRef
} from '../../../shared/ztc-bots/pelago-matter-contract'
import { englishTranslate } from '../../../shared/i18n/english-translate'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { getRuntimeDesktopSurface } from '../../runtime/construction/runtime-desktop-surface'
import type { AgentJournalTypedBy } from '../../../shared/agent-session/journal/agent-journal-typed-by'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { runtimeBotChats } from '../bot-chat-session'
import { isDeliveredTurnAccepted } from '../pelago-org/pelago-delegation-wake-guard'
import { isSharedEmployeeChat } from '../pelago-org/pelago-matter-chat-stop'
import { isStoppedTaskChat } from '../pelago-org/pelago-stopped-task-chats'
import { addedMessageId } from './matter-chat-order'
import { readMatterDetails } from './matter-details'

/** The owner looks at the field that long; a step that takes longer is told as such. */
const TAKEN_WITHIN_MS = 5_000

export async function addMatterInstructions(
  runtime: OrcaRuntimeService,
  ref: PelagoMatterRef,
  text: string,
  typedBy?: AgentJournalTypedBy
): Promise<PelagoMatterInstructResult> {
  const matter = await readMatterDetails(runtime, ref)
  const holder = matter?.holder
  if (!matter || !holder?.sessionId) {
    return { outcome: 'unreachable', name: '' }
  }
  const { name, sessionId } = holder
  if (matter.task?.status === 'submitted') {
    return { outcome: 'handed_in', name }
  }
  const bot = runtime.bots.list().find((entry) => entry.id === holder.botId)
  if (!bot) {
    return { outcome: 'unreachable', name }
  }
  if (bot.paused) {
    return { outcome: 'paused', name }
  }
  if (isStoppedTaskChat(sessionId) || ['done', 'failed', 'stopped'].includes(matter.state)) {
    return { outcome: 'ended', name }
  }
  if (!matter.canInstruct) {
    return { outcome: 'unreachable', name }
  }
  const say = getRuntimeDesktopSurface().translateNotification ?? englishTranslate
  const isAmongOtherWork = matter.kind !== 'chat' && isSharedEmployeeChat(runtime, sessionId)
  const words =
    isAmongOtherWork
      ? // In its main chat the employee has other work too.
        `${say('pelago.matter.about', 'About "{{title}}":', { title: matter.title })}\n${text}`
      : text
  const host = getStructuredAgentSessionHost()
  const isWorking = host?.publishedWork(sessionId)?.working === true
  const sent = await runtimeBotChats(runtime).sendToSession(bot.id, sessionId, words, {
    delivery: 'now',
    // With a title in front it is not the owner's words alone: an employee may have written that.
    ...(typedBy && !isAmongOtherWork ? { typedBy } : {}),
    ...(matter.ref.messageId ? { messageId: addedMessageId(matter.ref.messageId, Date.now()) } : {})
  })
  const { outcome } = sent
  if (!isDeliveredTurnAccepted(outcome)) {
    return { outcome: 'unreachable', name }
  }
  // A chat at work keeps every message first and hands it to its engine at the next chance; only then it is "now".
  const isTaken =
    outcome.kind !== 'queued' ||
    (await host
      ?.waitForSendSettlement(sessionId, outcome.clientMessageId, { until: 'handed-over', budgetMs: TAKEN_WITHIN_MS })
      .catch(() => undefined)) !== undefined
  if (matter.task) {
    await runtime.pelagoOrg.store().touchDelegationActivity(matter.task.delegationId)
  }
  return { outcome: !isTaken ? 'next' : isWorking ? 'now' : 'started', name }
}
