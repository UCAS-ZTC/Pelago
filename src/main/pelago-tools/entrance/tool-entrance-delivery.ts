// Brings results of requests whose call was already answered into the employee's chat. Codex takes a message into its
// running turn and works on; Antigravity would have to drop the turn for it, so there it waits for the turn's end.
import { runKeyedSerializedOperation } from '../../../shared/concurrency/keyed-serialized-operations'
import { TOOL_RESULT_SOURCE } from '../../../shared/ztc-bots/pelago-tool-result-notice-text'
import { isRuntimeEmergencyStopped } from '../../automations/emergency-stop/automation-emergency-stop-gate'
import { isAutomaticSessionOrigin } from '../../automations/emergency-stop/automation-emergency-stop-session-origin'
import { requireStructuredHost } from '../../bots/bot-structured-host'
import { homeChatWakeMessageId } from '../../bots/pelago-org/pelago-delegation-wake-guard'
import { sendWorkMessageToBot } from '../../bots/pelago-org/pelago-work-message'
import type { StructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-host'
import { markTurnReadExternalContent } from '../../pelago-direct/pelago-direct-turn-external-reads'
import { chatIsIdle } from '../../external-conversations/external-conversation-chat'
import { defaultDirectToolRegistry } from '../../pelago-direct/pelago-direct-tool-registry'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { mintAgentSessionOperationId } from '../../runtime/orchestration/mailbox/structured-pointer/structured-pointer-operation-id'
import { isCommandRow, type BackgroundCommandFollow } from '../background/background-command-follow'
import { resultMessage } from './tool-entrance-words'
import type { ResultMessage } from './tool-result-turns'
import type { ToolTicketRow } from './tool-tickets'

const queues = new Map<string, Promise<void>>()

const readsOutside = (tool: string): boolean =>
  defaultDirectToolRegistry.get(tool)?.untrustedOutput !== false

/** A chat that shows a card of its own waits for a person first. */
function takesMessagesWhileWorking(host: StructuredAgentSessionHost, sessionId: string): boolean {
  const work = host.publishedWork(sessionId)
  return (
    host.deps.store.getRecord(sessionId)?.provider === 'codex' && !work?.actionablePrompts.length
  )
}

/** `delivered` is told about each row that needs no further try, with the message when it opens a turn. */
export function deliverToolResults(
  runtime: OrcaRuntimeService,
  sessionId: string,
  rows: () => readonly ToolTicketRow[],
  delivered: (row: ToolTicketRow, message: ResultMessage | null) => Promise<void>,
  options: { isAfterRestart?: boolean; turnHasEnded?: boolean; commands?: BackgroundCommandFollow } = {}
): Promise<void> {
  return runKeyedSerializedOperation(queues, sessionId, async () => {
    // Read inside the queue: what an earlier round delivered is gone from it.
    const all = rows()
    const pending = all.filter((row) => !isCommandRow(row))
    const commands = all.filter(isCommandRow)
    if (all.length === 0) {
      return
    }
    const host = await requireStructuredHost(runtime).catch(() => null)
    const isRunning = !options.turnHasEnded && host !== null && !chatIsIdle(host, sessionId)
    // A turn that runs may look at its commands itself; what it did not see is told after its end.
    if (!isRunning && commands.length > 0) {
      await options.commands?.tell(sessionId, commands, options.isAfterRestart === true, delivered)
    }
    if (isRunning && !takesMessagesWhileWorking(host, sessionId)) {
      return
    }
    if ((await isRuntimeEmergencyStopped(runtime)) && (await isAutomaticSessionOrigin(runtime, sessionId))) {
      return
    }
    for (const row of pending) {
      const bot = runtime.bots.list().find((entry) => entry.id === row.botId)
      if (!bot) {
        await delivered(row, null)
        continue
      }
      if (bot.paused) {
        continue
      }
      const isOutside = row.phase === 'settled' && readsOutside(row.tool)
      if (isRunning && isOutside) {
        markTurnReadExternalContent(sessionId)
      }
      const messageId = mintAgentSessionOperationId(Date.now())
      const sent = await sendWorkMessageToBot(
        runtime,
        bot,
        sessionId,
        resultMessage(row, options.isAfterRestart === true),
        {
          source: TOOL_RESULT_SOURCE,
          messageId,
          delivery: isRunning ? 'now' : 'queue',
          ...(isOutside ? { readExternalContent: true } : {})
        }
      )
      if (sent.delivered) {
        const clientMessageId =
          sent.sessionId === sessionId ? messageId : homeChatWakeMessageId(messageId)
        await delivered(
          row,
          isRunning
            ? null
            : { sessionId: sent.sessionId, clientMessageId, fingerprint: sent.fingerprint }
        )
      }
    }
  })
}
