import {
  AGENT_SESSION_ACCEPTED_SEND_RUNTIME_CAPABILITY,
  AGENT_SESSION_PENDING_SEND_RESULT_RUNTIME_CAPABILITY
} from '../../../../../../shared/agent-session/capabilities/agent-session-runtime-capabilities'
import { AGENT_SESSION_CURRENT_REQUESTS_CLIENT_CAPABILITY } from '../../../../../../shared/agent-session/requests/agent-session-current-requests-capability'
import { agentSessionSendSubmission } from '../../../../../../shared/agent-session/agent-session-wire'
import type { StructuredAgentSessionHost } from '../../../../../native-chat/agent-session-wire/host/structured-agent-session-host'
import { STRUCTURED_AGENT_SESSION_START_WAIT_MS } from '../../../../../native-chat/agent-session-wire/delivery/structured-agent-session-send-settlement'
import type { RpcContext } from '../../../core'
import {
  requireStructuredSessionHost,
  structuredCallerFor
} from '../creation/structured-agent-session-gate'
import { readsQueuedImageCards } from '../attachments/structured-agent-session-queued-image-capability'
import { recordMobileChatSend } from '../../../../../telemetry/mobile-client-telemetry'
import { rememberColdSendTurnRouting } from '../../../../../native-chat/agent-session-wire/journal-ingress/pelago-turn-routing-cache'
import {
  PelagoPolicyRouteBlockedError,
  resolveTaskRouteForBot
} from '../../../../../bots/pelago-model-routing/pelago-auto-routing'
import { resolveBotForZtcEventSession } from '../../../../../bots/ztc-events/ztc-event-producers'
import { typedByOf } from '../../../callers/rpc-caller-typed-by'

/** Older clients wait past acceptance until handoff/rejection because they cannot show later failure.
 * Command-queued replies avoid request timeout; clients predating pending replies still wait for provider response. */
export async function sendStructuredAgentSessionForClient(
  params: Parameters<StructuredAgentSessionHost['send']>[1],
  context: RpcContext
) {
  if (params.envelope.sessionId.startsWith('bot-group-')) {
    throw new Error('Send through the group conversation to preserve its audience and provenance.')
  }
  const host = requireStructuredSessionHost(context, params.envelope.sessionId)
  // Compute provenance BEFORE auto-routing so non-owner/paired/agent callers never receive owner tier authority.
  const typedBy = typedByOf(context)
  const actsForOwner =
    !typedBy || typedBy.by === 'host' || (typedBy.by === 'device' && typedBy.own === true)
  let routedOptions = params.options
  if (context.runtime.bots.enabled()) {
    const bot = resolveBotForZtcEventSession(context.runtime, params.envelope.sessionId, undefined)
    if (bot) {
      const record = host.deps.store.getRecord(params.envelope.sessionId)
      const activeAgent = (record?.provider as typeof bot.agent | undefined) ?? bot.agent
      const activeProviderId =
        record?.modelFabric === null
          ? null
          : (record?.modelFabric?.providerId ?? bot.modelFabric?.providerId ?? null)
      const blocks = params.body.blocks ?? []
      const textHint = blocks
        .filter((b): b is { type: 'text'; text: string } => b.type === 'text' && typeof b.text === 'string')
        .map((b) => b.text)
        .join('\n')
      const hasImages = blocks.some((b) => b.type === 'image-ref')
      const hasPdf = /\.pdf(?:\b|\s|$)/i.test(textHint)
      let routed: Awaited<ReturnType<typeof resolveTaskRouteForBot>> = null
      try {
        routed = await resolveTaskRouteForBot(context.runtime, bot, {
          taskKind: 'direct_chat',
          actsForOwner,
          allowSlashTier: actsForOwner && !routedOptions?.model,
          requiresTools: true,
          stickyDefault: true,
          sameAgentOnly: true,
          activeAgent,
          activeProviderId,
          textHint: actsForOwner && !routedOptions?.model ? textHint : undefined,
          hasImages: actsForOwner && !routedOptions?.model ? hasImages : false,
          hasPdf: actsForOwner && !routedOptions?.model ? hasPdf : false
        })
      } catch (err) {
        if (err instanceof PelagoPolicyRouteBlockedError) {
          throw err
        }
        routed = null
      }
      if (routed?.applied) {
        const fence = record?.lease?.runtimeFence ?? 0
        const isWorking = host.agentRunning(params.envelope.sessionId)
        if (!isWorking) {
          rememberColdSendTurnRouting(
            params.envelope.sessionId,
            activeAgent,
            routed.routingHint,
            fence
          )
        }
        if (routed.turnModelId && (!routedOptions?.model || routed.budgetHardLocked || !actsForOwner)) {
          routedOptions = { ...routedOptions, model: routed.turnModelId }
        }
      }
    }
  }
  // Person provenance lets undelivered text recover as an ordinary queued card.
  const result = await host.send(structuredCallerFor(context), {
    ...params,
    ...(routedOptions ? { options: routedOptions } : {}),
    body: { ...params.body, ...(typedBy ? { typedBy } : {}) },
    userSend: true,
    queuedImageCards: readsQueuedImageCards(context)
  })
  recordMobileChatSend(context.clientKind, host.sessionAgent(params.envelope.sessionId), result)
  const capabilities = context.clientCapabilities ?? []
  if (
    !result.ok ||
    // Queue receipts replay unchanged, including to older clients.
    agentSessionSendSubmission(result.value)?.dispatchState !== 'pending' ||
    context.clientKind === undefined ||
    capabilities.includes(AGENT_SESSION_ACCEPTED_SEND_RUNTIME_CAPABILITY) ||
    // Phones advertising current requests (0.0.57+) draw a later rejection in place.
    (context.clientKind === 'mobile' &&
      capabilities.includes(AGENT_SESSION_CURRENT_REQUESTS_CLIENT_CAPABILITY))
  ) {
    return result
  }
  // The start that used to run before the reply now runs after acceptance, so both waits cover it.
  const settled = await host.waitForSendSettlement(
    params.envelope.sessionId,
    result.value.clientMessageId,
    {
      until: capabilities.includes(AGENT_SESSION_PENDING_SEND_RESULT_RUNTIME_CAPABILITY)
        ? 'handed-over-or-behind-command'
        : 'answered',
      budgetMs: STRUCTURED_AGENT_SESSION_START_WAIT_MS,
      ...(context.signal ? { signal: context.signal } : {})
    }
  )
  return settled ? { ...result, ...settled } : result
}
