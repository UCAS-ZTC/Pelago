// Brings results of requests whose call was already answered into the employee's chat. It never breaks into a running
// turn: neither engine takes a message without being steered by it, so it waits for the turn's end.
import { runKeyedSerializedOperation } from '../../../shared/concurrency/keyed-serialized-operations'
import { TOOL_RESULT_SOURCE } from '../../../shared/ztc-bots/pelago-tool-result-notice-text'
import { isRuntimeEmergencyStopped } from '../../automations/emergency-stop/automation-emergency-stop-gate'
import { isAutomaticSessionOrigin } from '../../automations/emergency-stop/automation-emergency-stop-session-origin'
import { requireStructuredHost } from '../../bots/bot-structured-host'
import { sendWorkMessageToBot } from '../../bots/pelago-org/pelago-work-message'
import { chatIsIdle } from '../../external-conversations/external-conversation-chat'
import { defaultDirectToolRegistry } from '../../pelago-direct/pelago-direct-tool-registry'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { mintAgentSessionOperationId } from '../../runtime/orchestration/mailbox/structured-pointer/structured-pointer-operation-id'
import { resultMessage } from './tool-entrance-words'
import type { ToolTicketRow } from './tool-tickets'

const queues = new Map<string, Promise<void>>()

const readsOutside = (tool: string): boolean =>
  defaultDirectToolRegistry.get(tool)?.untrustedOutput !== false

/** `delivered` is told about each row that needs no further try. */
export function deliverToolResults(
  runtime: OrcaRuntimeService,
  sessionId: string,
  rows: () => readonly ToolTicketRow[],
  delivered: (ticketId: string) => Promise<void>,
  options: { isAfterRestart?: boolean; turnHasEnded?: boolean } = {}
): Promise<void> {
  return runKeyedSerializedOperation(queues, sessionId, async () => {
    // Read inside the queue: what an earlier round delivered is gone from it.
    const pending = rows()
    if (pending.length === 0) {
      return
    }
    if (!options.turnHasEnded) {
      const host = await requireStructuredHost(runtime).catch(() => null)
      if (host && !chatIsIdle(host, sessionId)) {
        return
      }
    }
    if ((await isRuntimeEmergencyStopped(runtime)) && (await isAutomaticSessionOrigin(runtime, sessionId))) {
      return
    }
    for (const row of pending) {
      const bot = runtime.bots.list().find((entry) => entry.id === row.botId)
      if (!bot) {
        await delivered(row.ticketId)
        continue
      }
      if (bot.paused) {
        continue
      }
      const sent = await sendWorkMessageToBot(
        runtime,
        bot,
        sessionId,
        resultMessage(row, options.isAfterRestart === true),
        {
          source: TOOL_RESULT_SOURCE,
          messageId: mintAgentSessionOperationId(Date.now()),
          delivery: 'queue',
          ...(row.phase === 'settled' && readsOutside(row.tool) ? { readExternalContent: true } : {})
        }
      )
      if (sent.delivered) {
        await delivered(row.ticketId)
      }
    }
  })
}
