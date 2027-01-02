// Tells a resting chat about commands it left in the background: all that is known then in one message, which opens the
// turn the work goes on in. Nobody is told about work that is over, stopped or taken up again another way.
import { PELAGO_ACTIVE_DELEGATION_STATUSES } from '../../../shared/ztc-bots/pelago-delegation-contract'
import { TOOL_RESULT_SOURCE } from '../../../shared/ztc-bots/pelago-tool-result-notice-text'
import { isRuntimeEmergencyStopped } from '../../automations/emergency-stop/automation-emergency-stop-gate'
import { isAutomaticSessionOrigin } from '../../automations/emergency-stop/automation-emergency-stop-session-origin'
import { homeChatWakeMessageId } from '../../bots/pelago-org/pelago-delegation-wake-guard'
import { resolveHostDigestLocale } from '../../bots/pelago-org/pelago-operating-digest-labels'
import { sendWorkMessageToBot } from '../../bots/pelago-org/pelago-work-message'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { mintAgentSessionOperationId } from '../../runtime/orchestration/mailbox/structured-pointer/structured-pointer-operation-id'
import type { ResultMessage } from '../entrance/tool-result-turns'
import type { ToolTicketRow } from '../entrance/tool-tickets'
import { backgroundCommandMessage, type BackgroundCommandNews } from './background-command-words'

/** `over`: nobody has to hear of it; `later`: not now; `refused`: the chat did not take the message. */
export type CommandsTold = ResultMessage | 'over' | 'later' | 'refused'

const ENDED_STEP: ReadonlySet<string> = new Set(['completed', 'failed', 'canceled'])

/** After a restart: a turn that was cut off is taken up again as such, with everything it had begun. */
function wasCutInTurn(sessionId: string): boolean {
  const turn = getStructuredAgentSessionHost()?.deps.store.getRecord(sessionId)?.lastTurn
  return turn !== undefined && !(turn.state === 'settled' && turn.outcome === 'success')
}

async function isWorkOver(
  runtime: OrcaRuntimeService,
  sessionId: string,
  rows: readonly ToolTicketRow[]
): Promise<boolean | 'unknown'> {
  const step = await runtime.pelagoPipelines.findLatestStepBySession(sessionId)
  if (step.kind === 'found' && ENDED_STEP.has(step.step.status)) {
    return true
  }
  // Loaded when needed: it reads the records of everything a chat can work on, and those modules know this one.
  const [{ readCutWorkState }, { isSharedEmployeeChat }] = await Promise.all([
    import('../../bots/bot-cut-work'),
    import('../../bots/pelago-org/pelago-matter-chat-stop')
  ])
  const task = isSharedEmployeeChat(runtime, sessionId) ? null : await runtime.pelagoOrg.findLatestDelegationForSession(sessionId)
  if (task?.kind === 'found' && !PELAGO_ACTIVE_DELEGATION_STATUSES.includes(task.record.status)) {
    // Handed in with its commands still running, also when the owner had added something. One begun later is new work.
    const endedAt = task.record.settledAt ?? task.record.updatedAt
    if (rows.every((row) => row.createdAt <= endedAt)) {
      return true
    }
  }
  const state = await readCutWorkState(runtime, { sessionId }, { countsCommands: false })
  return state === 'held' ? 'unknown' : state !== 'open'
}

export async function tellOfCommands(
  runtime: OrcaRuntimeService,
  sessionId: string,
  rows: readonly ToolTicketRow[],
  news: BackgroundCommandNews,
  options: { isOutside?: boolean } = {}
): Promise<CommandsTold> {
  const bot = runtime.bots.list().find((entry) => entry.id === rows[0]?.botId)
  if (!bot || (news === 'cut' && wasCutInTurn(sessionId))) {
    return 'over'
  }
  if (bot.paused || ((await isRuntimeEmergencyStopped(runtime)) && (await isAutomaticSessionOrigin(runtime, sessionId)))) {
    return 'later'
  }
  const isOver = await isWorkOver(runtime, sessionId, rows)
  if (isOver !== false) {
    return isOver === true ? 'over' : 'later'
  }
  const messageId = mintAgentSessionOperationId(Date.now())
  const sent = await sendWorkMessageToBot(
    runtime,
    bot,
    sessionId,
    backgroundCommandMessage(rows, news, resolveHostDigestLocale(runtime)),
    {
      source: TOOL_RESULT_SOURCE,
      messageId,
      delivery: 'queue',
      ...(options.isOutside ? { readExternalContent: true } : {})
    }
  )
  return sent.delivered
    ? {
        sessionId: sent.sessionId,
        clientMessageId: sent.sessionId === sessionId ? messageId : homeChatWakeMessageId(messageId),
        fingerprint: sent.fingerprint
      }
    : 'refused'
}
