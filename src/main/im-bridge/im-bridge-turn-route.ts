// Direct-chat bilingual tiered routing adapter for IM Bridge owner messages.
import type { Bot } from '../../shared/bot-types'
import { requireStructuredHost } from '../bots/bot-structured-host'
import {
  PelagoPolicyRouteBlockedError,
  resolveTaskRouteForBot
} from '../bots/pelago-model-routing/pelago-auto-routing'
import { rememberColdSendTurnRouting } from '../native-chat/agent-session-wire/journal-ingress/pelago-turn-routing-cache'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'

export async function resolveRuntimeImDirectTurnRoute(
  rt: OrcaRuntimeService,
  input: {
    bot: Bot
    sessionId: string
    textHint: string
    hasImages: boolean
    runtimeFence: number
  }
): Promise<{ turnModelId?: string } | null> {
  const host = await requireStructuredHost(rt)
  const record = host.deps.store.getRecord(input.sessionId)
  const activeAgent = (record?.provider as typeof input.bot.agent | undefined) ?? input.bot.agent
  const activeProviderId =
    record?.modelFabric === null
      ? null
      : (record?.modelFabric?.providerId ?? input.bot.modelFabric?.providerId ?? null)
  let routed: Awaited<ReturnType<typeof resolveTaskRouteForBot>> = null
  try {
    routed = await resolveTaskRouteForBot(rt, input.bot, {
      role: 'main',
      taskKind: 'direct_chat',
      actsForOwner: true,
      allowSlashTier: true,
      requiresTools: true,
      activeAgent,
      activeProviderId,
      ...(record?.modelFabric ? { activeModel: record.modelFabric.modelId } : {}),
      textHint: input.textHint,
      hasImages: input.hasImages
    })
  } catch (err) {
    if (err instanceof PelagoPolicyRouteBlockedError) {
      throw err
    }
    return null
  }
  if (!routed?.applied) {
    return null
  }
  if (!host.agentRunning(input.sessionId)) {
    rememberColdSendTurnRouting(input.sessionId, activeAgent, routed.routingHint, input.runtimeFence)
  }
  return routed.turnModelId ? { turnModelId: routed.turnModelId } : null
}
