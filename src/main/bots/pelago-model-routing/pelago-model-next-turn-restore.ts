// One-shot post-turn model restorer for `pelago.models.botSwitch({ scope: 'next-turn' })`.
import type { Bot, BotAgent } from '../../../shared/bot-types'
import type { BotLaunch } from '../../../shared/bots/bot-launch'
import { chatIsIdle } from '../../external-conversations/external-conversation-chat'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { requireStructuredHost } from '../bot-structured-host'
import { switchBotSessionProviderInPlace } from '../pelago-bot-provider-switch'

const POLL_MS = 1_500
const MAX_WAIT_MS = 15 * 60 * 1_000

const activeRestores = new Map<string, number>()

export function cancelPendingNextTurnRestore(sessionId: string): void {
  activeRestores.delete(sessionId)
}

/**
 * Watches `sessionId` and restores `previous` agent/launch once the switched turn completes.
 * Cancels cleanly if superseded by another switch or after 15 minutes.
 */
export function scheduleNextTurnModelRestore(
  runtime: OrcaRuntimeService,
  bot: Bot,
  sessionId: string,
  previous: { agent: BotAgent; launch?: BotLaunch },
  switchedAgent: BotAgent
): void {
  const token = Date.now() + Math.random()
  activeRestores.set(sessionId, token)

  void (async () => {
    const host = await requireStructuredHost(runtime).catch(() => null)
    if (!host) {
      return
    }
    const deadline = Date.now() + MAX_WAIT_MS
    let sawSwitchedAgent = false
    let sawRunningOnSwitched = false
    while (Date.now() < deadline && activeRestores.get(sessionId) === token) {
      await new Promise((resolve) => setTimeout(resolve, POLL_MS))
      if (activeRestores.get(sessionId) !== token) {
        return
      }
      const record = host.deps.store.getRecord(sessionId)
      if (!record) {
        return
      }
      if (record.provider === switchedAgent) {
        sawSwitchedAgent = true
        if (!chatIsIdle(host, sessionId)) {
          sawRunningOnSwitched = true
          continue
        }
        if (sawRunningOnSwitched) {
          const liveBot = runtime.bots.list().find((b) => b.id === bot.id) ?? bot
          await switchBotSessionProviderInPlace(runtime, liveBot, sessionId, {
            targetAgent: previous.agent,
            launch: previous.launch,
            routingSource: 'policy',
            routingReason: 'Restored after next-turn model switch',
            preservePermissionMode: true,
            resumePooledHandle: true,
            replaceOptions: true
          }).catch(() => undefined)
          return
        }
      } else if (sawSwitchedAgent) {
        // User or bot switched to another harness in the meantime; do not override it.
        return
      }
    }
  })()
    .catch(() => undefined)
    .finally(() => {
      if (activeRestores.get(sessionId) === token) {
        activeRestores.delete(sessionId)
      }
    })
}
