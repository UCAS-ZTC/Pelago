// Event-driven bot wake dispatcher tagging inbound wakes as non-owner connector origin.
import { randomUUID } from 'node:crypto'
import { resolveDynamicOrgBotTarget } from '../../../shared/ztc-bots/pelago-org-tree'
import type { ZtcEventEnvelope } from '../../../shared/ztc-events/ztc-event-types'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { runtimeBotChats, startBotSession } from '../bot-chat-session'

export async function wakeBotFromZtcEvent(
  runtime: OrcaRuntimeService,
  input: {
    botId: string
    prompt: string
    target: 'chat' | 'new_chat'
    event: ZtcEventEnvelope
  }
): Promise<string> {
  const departments = await runtime.pelagoOrg.listDepartments()
  const bot = resolveDynamicOrgBotTarget(
    runtime.bots.list(),
    input.botId,
    input.event.actorBotId,
    departments
  )
  if (!bot) {
    throw new Error(`Target bot not found: ${input.botId}`)
  }
  if (bot.paused) {
    throw new Error(`Target bot "${bot.name}" is paused.`)
  }
  // Stamp `origin: 'connector'` without an owner asker so `readBotActingTurnWithin` & `firstMessageActsFor`
  // classify event-driven wakes as `{ kind: 'unknown' }` (`turnActsForOwner === false`).
  if (input.target === 'new_chat') {
    const sessionId = await startBotSession(runtime, bot, {
      message: {
        text: input.prompt,
        clientMessageId: `ztc-evt-${randomUUID()}`,
        run: { origin: 'connector' }
      }
    })
    return `Started chat ${sessionId} for bot ${bot.name}`
  }
  const delivered = await runtimeBotChats(runtime).sendToChat(bot.id, input.prompt, 'connector')
  return `Sent to ${bot.name} chat (${delivered.sessionId})`
}
