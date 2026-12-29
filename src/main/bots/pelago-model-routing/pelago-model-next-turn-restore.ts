// Event-driven one-shot post-turn model restorer for `pelago.models.botSwitch({ scope: 'next-turn' })`.
import { randomUUID } from 'node:crypto'
import type { Bot, BotAgent } from '../../../shared/bot-types'
import type { BotLaunch } from '../../../shared/bots/bot-launch'
import {
  modelFabricSelectionsEqual,
  type ModelFabricSelectionRef
} from '../../../shared/model-fabric/model-fabric-identifiers'
import { chatIsIdle } from '../../external-conversations/external-conversation-chat'
import {
  isBotRecordEligibleForModelFabric,
  type ModelFabricSessionRecordRef
} from '../../model-fabric/model-fabric-usage-costing'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { requireStructuredHost } from '../bot-structured-host'
import { switchBotSessionProviderInPlace } from '../pelago-bot-provider-switch'
import { isAgentAllowedByPolicy } from './pelago-model-candidate-ranking'
import { loadEffectiveModelPolicyForBot } from './pelago-model-router-runtime'

const MAX_WAIT_MS = 15 * 60 * 1_000

const activeRestores = new Map<string, () => void>()

export function computeSessionModelSwitchPlan(args: {
  bot: Bot
  prevRecord: ModelFabricSessionRecordRef | null | undefined
  targetAgent: BotAgent
  launch: BotLaunch | undefined
  decisionFabric: ModelFabricSelectionRef | null
}) {
  const { bot, prevRecord, targetAgent, launch, decisionFabric } = args
  const prevAgent = (prevRecord?.provider as Bot['agent'] | undefined) ?? bot.agent
  const prevModelFabric = prevRecord?.modelFabric
  const inheritedFabric = Boolean(
    prevRecord &&
    prevModelFabric === undefined &&
    isBotRecordEligibleForModelFabric(bot, prevRecord)
  )
  const effectivePrevFabric = inheritedFabric ? bot.modelFabric : prevModelFabric
  const prevOpts = prevRecord?.options
  const { model: prevRecModel, ...prevRestOpts } = prevOpts ?? {}
  const rawFallback = prevAgent === bot.agent ? bot.launch : bot.launchByAgent?.[prevAgent]
  const prevLaunch: BotLaunch | undefined =
    prevOpts && Object.keys(prevOpts).length > 0
      ? {
          ...(prevRecModel ? { model: prevRecModel } : {}),
          ...(Object.keys(prevRestOpts).length > 0 ? { options: prevRestOpts } : {})
        }
      : inheritedFabric && rawFallback
        ? rawFallback.options
          ? { options: rawFallback.options }
          : undefined
        : rawFallback
  const stayingOnInherited =
    inheritedFabric &&
    targetAgent === prevAgent &&
    modelFabricSelectionsEqual(bot.modelFabric, decisionFabric)
  const targetFabric = stayingOnInherited
    ? undefined
    : (decisionFabric ?? (prevModelFabric !== undefined || bot.modelFabric ? null : undefined))
  const effectiveNextFabric = stayingOnInherited ? bot.modelFabric : targetFabric
  const changedTarget =
    prevAgent !== targetAgent ||
    (!stayingOnInherited && prevLaunch?.model !== launch?.model) ||
    prevLaunch?.options?.effort !== launch?.options?.effort ||
    !modelFabricSelectionsEqual(effectivePrevFabric, effectiveNextFabric)
  return { prevAgent, prevModelFabric, prevLaunch, targetFabric, changedTarget }
}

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
  previous: { agent: BotAgent; launch?: BotLaunch; modelFabric?: ModelFabricSelectionRef | null },
  switchedAgent: BotAgent,
  options?: {
    expectedModel?: string
    expectedModelFabric?: ModelFabricSelectionRef | null
    applied?: 'immediate' | 'pending' | 'unchanged'
  }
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
        if (
          event.type !== 'completion' ||
          event.completion.sessionId !== sessionId ||
          event.completion.automationResult
        ) {
          return
        }
        if (skipCallingTurn) {
          skipCallingTurn = false
          return
        }
        const liveRecord = host.deps.store.getRecord(sessionId)
        if (
          !liveRecord ||
          liveRecord.provider !== switchedAgent ||
          liveRecord.pendingProviderSwitch
        ) {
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
        if (
          options &&
          'expectedModelFabric' in options &&
          !modelFabricSelectionsEqual(liveRecord.modelFabric, options.expectedModelFabric)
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
            replaceOptions: true,
            ...(previous.modelFabric !== undefined ? { modelFabric: previous.modelFabric } : {})
          }).catch(() => undefined)
        })()
      }
    })
  })().catch(() => cleanup())
}
