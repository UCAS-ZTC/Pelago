// Lossless in-place provider/model switching for a bot's Home Chat and BotGroup member sessions.
import { newChatPermissionMode } from '../../shared/agent-launch/permissions/agent-chat-permission-mode'
import { structuredAgentSessionPayloadFingerprint } from '../../shared/agent-session/lifecycle/operations/structured-agent-session-mutation'
import type {
  AgentSessionSwitchProviderResult,
  PelagoRoutingSource,
  PelagoRoutingTier
} from '../../shared/agent-session/lifecycle/provider-switch/agent-session-provider-switch'
import { normalizePelagoRoutingReason } from '../../shared/agent-session/lifecycle/provider-switch/pelago-provider-handle-pool'
import type { Bot, BotAgent } from '../../shared/bot-types'
import { botOnSetup } from '../../shared/bots/bot-agent-setup'
import type { BotLaunch } from '../../shared/bots/bot-launch'
import type { BotModelSyncWarning } from '../../shared/bots/bot-model-sync'
import { redactSecretLike } from '../../shared/crash-reporting/crash-report-redaction'
import { isManagedModelFabricAgent } from '../../shared/model-fabric/model-fabric-harness-capabilities'
import { ztcBotSharedSkillsEnabled } from '../../shared/ztc-bots/ztc-shared-bot-contract'
import { supportedStructuredSeedOptions } from '../runtime/agent-session/installation/structured-agent-runtime-metadata'
import { mintAgentSessionOperationId } from '../runtime/orchestration/mailbox/structured-pointer/structured-pointer-operation-id'
import { hasAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { readZtcSharedDefaults } from './ztc-shared/ztc-shared-defaults-and-skills'
import { botHomeFolder } from './bot-home'
import { linkBotOwnSkills } from './bot-own-skills'
import { syncModelSessions, type SyncOptions } from './pelago-bot-model-sync'
import { showBotSessionTab } from './bot-session-tab-show'
import { botStartOptions } from './bot-start-options'
import { requireStructuredHost } from './bot-structured-host'
import { scheduleCodexManagedCatalogPrewarm } from '../codex/structured/launch/codex-managed-model-catalog-prewarm'
import { syncZtcSharedSkillsForBot } from './ztc-shared/ztc-shared-defaults-and-skills'

const MAX_STALE_FENCE_ATTEMPTS = 3

export type SwitchBotSessionOptions = {
  targetAgent: BotAgent
  launch?: BotLaunch
  background?: boolean
  routingSource?: PelagoRoutingSource
  routingReason?: string
  tier?: PelagoRoutingTier
  preservePermissionMode?: boolean
  resumePooledHandle?: boolean
  replaceOptions?: boolean
  forceRestart?: boolean
  preserveModelFabric?: boolean
  /** Explicit override (`null` = opt out to native, `'preserve'` = retain `record.modelFabric`, absent = clear to inherit). */
  modelFabric?: { providerId: string; modelId: string } | null | 'preserve'
  outgoingModelFabricActive?: boolean
  callerKey?: string
}

export type BotSessionSyncSummary = {
  home?: AgentSessionSwitchProviderResult['applied'] | 'skipped' | 'failed'
  groupSessionsSwitched: number
  groupSessionsFailed: number
  groupLookupFailed?: boolean
  warning?: BotModelSyncWarning
  ownerWarning?: BotModelSyncWarning
}

function resolveSeedOptions(
  runtime: OrcaRuntimeService,
  bot: Bot,
  targetAgent: BotAgent,
  launchOverride: BotLaunch | undefined,
  background: boolean,
  preserveModelFabric = false,
  explicitModelFabric?: SwitchBotSessionOptions['modelFabric']
): Record<string, string> {
  const effectiveLaunch =
    launchOverride ?? (targetAgent === bot.agent ? bot.launch : bot.launchByAgent?.[targetAgent])
  const baseSynthetic = botOnSetup(
    bot,
    effectiveLaunch ? { agent: targetAgent, launch: effectiveLaunch } : { agent: targetAgent }
  )
  const effectiveFabric =
    explicitModelFabric && explicitModelFabric !== 'preserve'
      ? explicitModelFabric
      : preserveModelFabric && targetAgent === bot.agent ? bot.modelFabric : undefined
  const synthetic = effectiveFabric ? { ...baseSynthetic, modelFabric: effectiveFabric } : baseSynthetic
  const saved = botStartOptions(() => runtime.requireStore().getSettings(), synthetic, background)
  return supportedStructuredSeedOptions(targetAgent, saved)
}

/** Switches an existing structured session in place with bounded retry on stale runtime fences. */
export async function switchBotSessionProviderInPlace(
  runtime: OrcaRuntimeService,
  bot: Bot,
  sessionId: string,
  input: SwitchBotSessionOptions
): Promise<{ ok: true; result: AgentSessionSwitchProviderResult } | { ok: false; error: string }> {
  const host = await requireStructuredHost(runtime)
  const options = resolveSeedOptions(
    runtime, bot, input.targetAgent, input.launch, input.background === true,
    input.preserveModelFabric === true, input.modelFabric
  )
  const strictModeC = hasAppEnvironment()
    ? ((await readZtcSharedDefaults().catch(() => null))?.governancePolicy ?? 'approval') ===
      'approval'
    : false
  const preservePermission = input.preservePermissionMode ?? input.routingSource === 'user'
  const targetPermissionMode = strictModeC ? 'ask' : bot.permissionMode
  const explicitPermission =
    (strictModeC || preservePermission) && targetPermissionMode
      ? (newChatPermissionMode(input.targetAgent, targetPermissionMode) ?? undefined)
      : undefined
  const resumePooledHandle = input.resumePooledHandle ?? true
  const replaceOptions = input.replaceOptions ?? true
  const safeReason = input.routingReason
    ? normalizePelagoRoutingReason(redactSecretLike(input.routingReason))
    : undefined

  for (let attempt = 0; attempt < MAX_STALE_FENCE_ATTEMPTS; attempt += 1) {
    const record = host.deps.store.getRecord(sessionId)
    if (!record) {
      return { ok: false, error: 'session_not_found' }
    }
    const nextFabric = input.modelFabric === 'preserve' ? record.modelFabric : input.modelFabric
    const fabricField = nextFabric !== undefined ? { modelFabric: nextFabric } : {}
    const fields: Record<string, unknown> = {
      agent: input.targetAgent,
      ...(Object.keys(options).length > 0 ? { options } : {}),
      ...(explicitPermission ? { permissionMode: explicitPermission } : {}),
      resumePooledHandle,
      replaceOptions,
      ...fabricField,
      ...(input.forceRestart ? { forceRestart: true } : {}),
      ...(input.routingSource ? { routingSource: input.routingSource } : {}),
      ...(safeReason ? { routingReason: safeReason } : {}),
      ...(input.tier ? { tier: input.tier } : {})
    }
    const envelope = {
      sessionId,
      clientOperationId: mintAgentSessionOperationId(Date.now()),
      expectedRuntimeFence: record.lease.runtimeFence,
      payloadFingerprint: structuredAgentSessionPayloadFingerprint({
        method: 'agentSession.switchProvider',
        sessionId,
        fields
      })
    }
    const switched = await host.mutations.switchProvider(
      { callerKey: input.callerKey ?? `bot:${bot.id}` },
      {
        envelope,
        agent: input.targetAgent,
        ...(Object.keys(options).length > 0 ? { options } : {}),
        ...(explicitPermission ? { permissionMode: explicitPermission } : {}),
        resumePooledHandle,
        replaceOptions,
        ...fabricField,
        ...(input.outgoingModelFabricActive ? { outgoingModelFabricActive: true } : {}),
        ...(input.forceRestart ? { forceRestart: true } : {}),
        ...(input.routingSource ? { routingSource: input.routingSource } : {}),
        ...(safeReason ? { routingReason: safeReason } : {}),
        ...(input.tier ? { tier: input.tier } : {}),
        accountHome: () =>
          runtime.resolveStructuredAgentAccountHome(input.targetAgent, 'launch', {
            worktree: `id:${record.location.workspaceId}`,
            location: record.location,
            launchDirectory: record.launchDirectory
          })
      }
    )
    if (!switched.ok) {
      if (
        switched.refusal.code === 'agent_session_checkpoint_stale' &&
        attempt + 1 < MAX_STALE_FENCE_ATTEMPTS
      ) {
        continue
      }
      return { ok: false, error: switched.refusal.message }
    }
    if (
      switched.value.applied === 'immediate' &&
      host.deps.store.isSessionTabVisible?.(sessionId) === true
    ) {
      await showBotSessionTab(runtime, bot, sessionId, {
        agent: switched.value.agent as BotAgent
      }).catch(() => undefined)
    }
    return { ok: true, result: switched.value }
  }
  return { ok: false, error: 'agent_session_checkpoint_stale' }
}

function switchOne(runtime: OrcaRuntimeService) {
  return (bot: Bot, sessionId: string, background: boolean, options: SyncOptions) => {
    const source = options.routingSource ?? 'user'
    const preserveFabric =
      options.preserveHomeModelFabric && !options.forceRestart && isManagedModelFabricAgent(bot.agent)
    return switchBotSessionProviderInPlace(runtime, bot, sessionId, {
      targetAgent: bot.agent,
      launch: bot.launch,
      background,
      routingSource: source,
      routingReason: options.routingReason,
      preservePermissionMode: options.preservePermissionMode ?? source === 'user',
      replaceOptions: true,
      preserveModelFabric: true,
      ...(preserveFabric ? { modelFabric: 'preserve' as const } : {}),
      ...(options.outgoingModelFabricActive ? { outgoingModelFabricActive: true } : {}),
      ...(options.forceRestart ? { forceRestart: true } : {})
    })
  }
}

function readSelection(runtime: OrcaRuntimeService) {
  return async (sessionId: string): Promise<string | undefined> => {
    const host = await requireStructuredHost(runtime).catch(() => null)
    const record = host?.deps.store.getRecord(sessionId)
    return record
      ? JSON.stringify([
          record.provider,
          record.options,
          record.modelFabric,
          record.pendingProviderSwitch
        ])
      : undefined
  }
}

export function syncBotActiveSessionsAfterModelUpdate(
  runtime: OrcaRuntimeService,
  bot: Bot,
  options: SyncOptions = {}
): Promise<BotSessionSyncSummary> {
  return syncModelSessions(
    runtime, bot.id, { options }, switchOne(runtime), readSelection(runtime)
  )
}

export function retryBotModelSync(runtime: OrcaRuntimeService, botId: string, retryId: string) {
  return syncModelSessions(
    runtime, botId, { retryId }, switchOne(runtime), readSelection(runtime)
  )
}

/** Re-links skills and syncs Home Chat + BotGroup sessions after an owner `bots.update`. */
export async function syncBotAfterOwnerModelUpdate(
  runtime: OrcaRuntimeService,
  previous: Bot | undefined,
  updated: Bot,
  flags: { agent?: boolean; launch?: boolean; modelFabric?: boolean; inheritSharedSkills?: boolean }
): Promise<BotSessionSyncSummary | undefined> {
  if (flags.agent) {
    void linkBotOwnSkills(botHomeFolder(updated)).catch(() => {})
  }
  if (flags.inheritSharedSkills || flags.agent) {
    await syncZtcSharedSkillsForBot(
      botHomeFolder(updated),
      ztcBotSharedSkillsEnabled(updated)
    ).catch(() => {})
  }
  const modelFabricChanged =
    Boolean(flags.modelFabric) &&
    JSON.stringify(previous?.modelFabric ?? null) !== JSON.stringify(updated.modelFabric ?? null)
  const modelChanged =
    modelFabricChanged ||
    (previous !== undefined && previous.agent !== updated.agent) ||
    (Boolean(flags.launch) &&
      JSON.stringify(previous?.launch ?? null) !== JSON.stringify(updated.launch ?? null))
  if (!modelChanged) {
    return
  }
  if (updated.agent === 'codex' && updated.modelFabric?.providerId && updated.modelFabric?.modelId) {
    scheduleCodexManagedCatalogPrewarm({
      selections: [updated.modelFabric],
      settings: runtime.requireStore().getSettings()
    })
  }
  return syncBotActiveSessionsAfterModelUpdate(runtime, updated, {
    routingSource: 'user',
    preservePermissionMode: true,
    syncGroups: true,
    ...(!flags.modelFabric && !flags.agent ? { preserveHomeModelFabric: true } : {}),
    ...(previous?.modelFabric ? { outgoingModelFabricActive: true } : {}),
    ...(modelFabricChanged ? { forceRestart: true } : {})
  })
}
