// Event-driven one-shot post-turn model restorer for `pelago.models.botSwitch({ scope: 'next-turn' })`.
import { randomUUID } from 'node:crypto'
import type { Bot, BotAgent } from '../../../shared/bot-types'
import type { BotLaunch } from '../../../shared/bots/bot-launch'
import { chatIsIdle } from '../../external-conversations/external-conversation-chat'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { requireStructuredHost } from '../bot-structured-host'
import { switchBotSessionProviderInPlace } from '../pelago-bot-provider-switch'
import { isAgentAllowedByPolicy } from './pelago-model-candidate-ranking'
import { loadEffectiveModelPolicyForBot } from './pelago-model-router-runtime'

const MAX_WAIT_MS = 15 * 60 * 1_000

const activeRestores = new Map<string, () => void>()

export function cancelPendingNextTurnRestore(sessionId: string): void {
  const stop = activeRestores.get(sessionId)
  activeRestores.delete(sessionId)
  stop?.()
}

/**
 * Watches `sessionId` via `subscribeTurnCompletions` and restores `previous` once the NEXT turn
 * completes on `switchedAgent`. If the switch was staged while a turn was already running (or on
 * the same provider mid-turn), skips the calling turn's completion first.
 */
export function scheduleNextTurnModelRestore(
  runtime: OrcaRuntimeService,
  bot: Bot,
  sessionId: string,
  previous: { agent: BotAgent; launch?: BotLaunch },
  switchedAgent: BotAgent,
  options?: { expectedModel?: string; applied?: 'immediate' | 'pending' | 'unchanged' }
): void {
  cancelPendingNextTurnRestore(sessionId)
  let disposed = false
  let unsubscribe = (): void => {}
  let timer: ReturnType<typeof setTimeout> | undefined

  const cleanup = (): void => {
    if (disposed) {
      return
    }
    disposed = true
    if (timer !== undefined) {
      clearTimeout(timer)
      timer = undefined
    }
    unsubscribe()
    if (activeRestores.get(sessionId) === cleanup) {
      activeRestores.delete(sessionId)
    }
  }
  activeRestores.set(sessionId, cleanup)

  void (async () => {
    const host = await requireStructuredHost(runtime).catch(() => null)
    if (!host || disposed) {
      cleanup()
      return
    }
    const startRecord = host.deps.store.getRecord(sessionId)
    // Skip the in-flight calling turn if a turn was running when `--scope next-turn` executed.
    let skipCallingTurn =
      options?.applied === 'pending' ||
      Boolean(startRecord?.pendingProviderSwitch) ||
      !chatIsIdle(host, sessionId)

    timer = setTimeout(cleanup, MAX_WAIT_MS)
    unsubscribe = host.subscribeTurnCompletions({
      id: `pelago-next-turn:${randomUUID()}`,
      emit: (event) => {
        if (disposed) {
          return
        }
        if (event.type === 'end') {
          cleanup()
          return
        }
        if (event.type !== 'completion' || event.completion.sessionId !== sessionId) {
          return
        }
        if (skipCallingTurn) {
          skipCallingTurn = false
          return
        }
        const liveRecord = host.deps.store.getRecord(sessionId)
        if (!liveRecord || liveRecord.provider !== switchedAgent) {
          cleanup()
          return
        }
        if (
          options?.expectedModel !== undefined &&
          liveRecord.options?.model !== undefined &&
          liveRecord.options.model !== options.expectedModel
        ) {
          cleanup()
          return
        }
        cleanup()
        void (async () => {
          const liveBot = runtime.bots.list().find((b) => b.id === bot.id) ?? bot
          const { effective } = await loadEffectiveModelPolicyForBot(runtime, liveBot)
          const preservePermissionMode = isAgentAllowedByPolicy(effective, previous.agent)
          await switchBotSessionProviderInPlace(runtime, liveBot, sessionId, {
            targetAgent: previous.agent,
            launch: previous.launch,
            routingSource: 'policy',
            routingReason: 'Restored after next-turn model switch',
            preservePermissionMode,
            resumePooledHandle: true,
            replaceOptions: true
          }).catch(() => undefined)
        })()
      }
    })
  })().catch(() => cleanup())
}
