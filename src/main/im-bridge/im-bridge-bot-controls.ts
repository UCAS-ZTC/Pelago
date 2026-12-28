// Runtime bot control actions invoked by IM slash commands (`/stop`, `/model`, working checks).
import { modelSyncWarningText } from '../../shared/bots/bot-model-sync'
import { structuredAgentSessionPayloadFingerprint } from '../../shared/agent-session/lifecycle/operations/structured-agent-session-mutation'
import { chatPaneKey } from '../../shared/agent-session/view/structured-agent-session-projection'
import type { Bot } from '../../shared/bot-types'
import { syncBotAfterOwnerModelUpdate } from '../bots/pelago-bot-provider-switch'
import { getHostModelFabricService } from '../model-fabric/model-fabric-runtime-service'
import { getStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { isPelagoDirectReady } from '../pelago-direct/pelago-direct-model-catalog'
import { mintAgentSessionOperationId } from '../runtime/orchestration/mailbox/structured-pointer/structured-pointer-operation-id'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { sanitizeImInlineText, type ParsedImModelSpec } from './im-bridge-command-format'

export function isImBotSessionWorking(runtime: OrcaRuntimeService, sessionId: string): boolean {
  const rows = runtime.getAgentStatusSnapshotFn?.() ?? []
  const paneKey = chatPaneKey(sessionId)
  return rows.some(
    (row) => row.paneKey === paneKey && (row.state === 'working' || row.state === 'waiting')
  )
}

export async function cancelImBotActiveTurn(
  bot: Bot
): Promise<{ stopped: boolean; message: string }> {
  const safeName = sanitizeImInlineText(bot.name, 64)
  if (!bot.chatSessionId) {
    return { stopped: false, message: `${safeName} has no active chat session.` }
  }
  const host = getStructuredAgentSessionHost()
  const conv = host?.deps.store.getConversation(bot.chatSessionId)
  if (!host || !conv) {
    return { stopped: false, message: `${safeName} is currently idle.` }
  }
  const result = await host.cancel(
    { callerKey: 'pelago-im-owner:stop' },
    {
      envelope: {
        sessionId: bot.chatSessionId,
        clientOperationId: mintAgentSessionOperationId(Date.now()),
        expectedRuntimeFence: conv.currentFence,
        payloadFingerprint: structuredAgentSessionPayloadFingerprint({
          method: 'agentSession.cancel',
          sessionId: bot.chatSessionId,
          fields: {}
        })
      }
    }
  )
  if (!result.ok) {
    return { stopped: false, message: `Could not stop ${safeName}: ${result.refusal.message}` }
  }
  return { stopped: true, message: `Cancelled active turn on ${safeName}.` }
}

export async function switchImBotModel(
  runtime: OrcaRuntimeService,
  bot: Bot,
  spec: ParsedImModelSpec
): Promise<string> {
  const safeName = sanitizeImInlineText(bot.name, 64)
  if (!spec.agent && bot.agent === 'pelago-direct') {
    return `**${safeName}** runs on \`pelago-direct\`. Specify \`<provider>/<model>\` (e.g. \`deepseek/deepseek-chat\`) or an agent name (e.g. \`claude\`).`
  }
  if (spec.modelFabric) {
    const provider = await getHostModelFabricService()
      .store.getProvider(spec.modelFabric.providerId)
      .catch(() => null)
    if (!provider) {
      return `Model Routing Center provider \`${sanitizeImInlineText(spec.modelFabric.providerId, 64)}\` not found. Configure it in Pelago Desktop first.`
    }
    if (!provider.enabled) {
      return `Model Routing Center provider \`${sanitizeImInlineText(provider.label, 64)}\` is currently disabled.`
    }
  } else if (spec.agent === 'pelago-direct') {
    const ready = await isPelagoDirectReady().catch(() => false)
    if (!ready) {
      return 'Pelago Direct has no ready Model Routing Center provider yet. Add a provider and API key in Pelago Desktop first.'
    }
  }
  let previous: Bot | undefined
  const updated = await runtime.bots.update(bot.id, (current) => {
    previous = current
    if (spec.modelFabric) {
      return { agent: spec.agent ?? 'pelago-direct', modelFabric: spec.modelFabric }
    }
    if (spec.agent) {
      const targetLaunch = spec.model
        ? { ...current.launchByAgent?.[spec.agent], model: spec.model }
        : undefined
      const keepFabric = spec.agent === 'pelago-direct' && current.agent === 'pelago-direct'
      return {
        agent: spec.agent,
        ...(targetLaunch ? { launch: targetLaunch } : {}),
        ...(keepFabric ? {} : { modelFabric: null })
      }
    }
    return { launch: { ...current.launch, model: spec.model }, modelFabric: null }
  })
  const sync = await syncBotAfterOwnerModelUpdate(runtime, previous, updated, {
    agent: Boolean(spec.agent),
    launch: Boolean(spec.model),
    modelFabric: spec.modelFabric !== undefined || Boolean(spec.agent)
  })
  if (sync?.warning) {
    return `**${safeName}** — ${modelSyncWarningText(sync.warning)}`
  }
  const label = updated.modelFabric
    ? `${updated.agent} (${updated.modelFabric.providerId}/${updated.modelFabric.modelId})`
    : updated.launch?.model
      ? `${updated.agent}/${updated.launch.model}`
      : updated.agent
  return `Switched **${safeName}** to \`${sanitizeImInlineText(label, 128)}\`.`
}
