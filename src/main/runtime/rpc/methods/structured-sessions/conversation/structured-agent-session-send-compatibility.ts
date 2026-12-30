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
import { PELAGO_ROUTE_GROUP_PROVIDER_ID } from '../../../../../../shared/model-fabric/model-fabric-schemas'
import {
  PelagoPolicyRouteBlockedError,
  resolveTaskRouteForBot
} from '../../../../../bots/pelago-model-routing/pelago-auto-routing'
import { resolveBotForZtcEventSession } from '../../../../../bots/ztc-events/ztc-event-producers'
import { resolveAutomationNeedsOwnerOnOwnerReply } from '../../../../../automations/run-history/runtime-automation-limits-wiring'
import { noteOwnerSpokeInSession } from '../../../../../bots/bot-routine-run-state'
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
  // Keep client-signed `params.options` / `params.selection` intact for `envelope.payloadFingerprint` verification;
  // pass server-side policy routing overrides out-of-band via `serverRoutedOptions` / `serverRoutedSelection`.
  let serverRoutedOptions: Readonly<Record<string, string>> | undefined
  let serverRoutedSelection: Readonly<Record<string, string>> | undefined
  if (context.runtime.bots?.enabled?.()) {
    const bot = resolveBotForZtcEventSession(context.runtime, params.envelope.sessionId, undefined)
    if (bot) {
      const record = host.deps.store.getRecord(params.envelope.sessionId)
      const activeAgent = (record?.provider as typeof bot.agent | undefined) ?? bot.agent
      const activeProviderId =
        record?.modelFabric === null
          ? null
          : (record?.modelFabric?.providerId ?? bot.modelFabric?.providerId ?? null)
      const restingModels = new Set<string>()
      const addRestingFabric = (mf?: { providerId: string; modelId: string } | null) => {
        if (!mf) { return }
        if (mf.providerId && mf.modelId) {
          restingModels.add(`${mf.providerId}/${mf.modelId}`)
          if (mf.providerId === PELAGO_ROUTE_GROUP_PROVIDER_ID) {
            restingModels.add(`group/${mf.modelId}`)
          }
        }
        if (mf.modelId) { restingModels.add(mf.modelId) }
      }
      addRestingFabric(record?.modelFabric)
      addRestingFabric(bot.modelFabric)
      if (bot.launch?.model?.trim()) { restingModels.add(bot.launch.model.trim()) }
      const savedSessionOptionModel = record?.options?.model?.trim()
      const suppliedSelectionModel = params.selection?.model?.trim()
      const suppliedOptionModel = params.options?.model?.trim()
      const hasSavedExplicitOption = Boolean(
        savedSessionOptionModel && (restingModels.size === 0 || !restingModels.has(savedSessionOptionModel))
      )
      const isUntouchedFreshCliBot = restingModels.size === 0 && !savedSessionOptionModel
      // Desktop clients always send `params.selection` (often `{}` or echoing the session's resting model).
      // Treat a model as an explicit user override if set via legacy `options.model`, persisted via `setOption`,
      // or explicitly differing from a known resting default model.
      const hasExplicitModelOverride = Boolean(
        suppliedOptionModel ||
          hasSavedExplicitOption ||
          (suppliedSelectionModel && !isUntouchedFreshCliBot && !restingModels.has(suppliedSelectionModel))
      )
      const blocks = params.body.blocks ?? []
      const textHint = blocks
        .filter((b): b is { type: 'text'; text: string } => b.type === 'text' && typeof b.text === 'string')
        .map((b) => b.text)
        .join('\n')
      const hasSlashTierCmd = actsForOwner && /^\s*\/tier\b/i.test(textHint)
      const hasImages = blocks.some((b) => b.type === 'image-ref')
      let routed: Awaited<ReturnType<typeof resolveTaskRouteForBot>> = null
      try {
        routed = await resolveTaskRouteForBot(context.runtime, bot, {
          role: 'main',
          taskKind: 'direct_chat',
          actsForOwner,
          allowSlashTier: actsForOwner,
          requiresTools: true,
          activeAgent,
          activeProviderId,
          ...(record?.modelFabric ? { activeModel: record.modelFabric.modelId } : {}),
          textHint: hasSlashTierCmd ? textHint : undefined,
          hasImages: actsForOwner && !hasExplicitModelOverride ? hasImages : false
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
        if (
          routed.turnModelId &&
          (!hasExplicitModelOverride ||
            routed.routingHint.routingSource === 'user' ||
            routed.budgetHardLocked ||
            !actsForOwner)
        ) {
          // `captureStructuredExecutionOptions` ignores `options` whenever `selection !== undefined`,
          // so write the routed model into `serverRoutedSelection` when desktop clients supply `selection`.
          if (params.selection !== undefined) {
            serverRoutedSelection = { ...params.selection, model: routed.turnModelId }
          } else {
            serverRoutedOptions = { ...params.options, model: routed.turnModelId }
          }
        }
      }
    }
  }
  // Person provenance lets undelivered text recover as an ordinary queued card.
  const result = await host.send(structuredCallerFor(context), {
    ...params,
    serverRoutedOptions,
    serverRoutedSelection,
    body: { ...params.body, ...(typedBy ? { typedBy } : {}) },
    userSend: true,
    queuedImageCards: readsQueuedImageCards(context)
  })
  recordMobileChatSend(context.clientKind, host.sessionAgent(params.envelope.sessionId), result)
  if (result.ok && actsForOwner) {
    noteOwnerSpokeInSession(params.envelope.sessionId)
    void resolveAutomationNeedsOwnerOnOwnerReply(context.runtime, params.envelope.sessionId)
  }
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
