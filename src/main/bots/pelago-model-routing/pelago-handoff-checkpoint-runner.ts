// Boot-time registration of Tier 3 semantic handoff checkpoint resolver and isolated tool-free CLI runner.
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { isCustomAgentId } from '../../../shared/source-control/ai/generation/commit-message-agent-spec'
import { LOCAL_COMMIT_MESSAGE_HOST_KEY } from '../../../shared/source-control/ai/generation/commit-message-host-key'
import { registerPelagoHandoffCheckpointResolver } from '../../native-chat/agent-session-wire/operations/pelago-handoff-checkpoint-hook'
import {
  registerPelagoFreshStartJudge,
  registerPelagoHistoryFolder
} from '../../native-chat/agent-session-wire/operations/pelago-handoff-folded-history'
import { foldedPast } from '../../pelago-direct/chat-folding/chat-fold-handoff'
import { isWorthAFreshStart, readFreshStart } from '../../pelago-direct/chat-folding/chat-fresh-start'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { runGenerationRequest } from '../../text-generation/agent-generation-request'
import { resolveCommitMessageSettings } from '../../text-generation/commit-message-text-generation'
import { prepareLocalCommitMessageAgentEnv } from '../../text-generation/execution/commit-message-agent-environment'
import { spawnSourceControlAgent } from '../../text-generation/execution/source-control-agent-launch'
import { cancelLocalGeneration } from '../../text-generation/execution/source-control-generation-lanes'
import { callsPelagoTools } from '../ztc-shared/pelago-calls-tools'
import { resolveBotForZtcEventSession } from '../ztc-events/ztc-event-producers'
import {
  registerHandoffCheckpointRunner,
  resolveSmartHandoffCheckpoint
} from './pelago-handoff-checkpoint'
import {
  compareRoutableTiers,
  isFailClosedLocked
} from '../../../shared/ztc-bots/pelago-model-policy-resolution'
import { PELAGO_ROUTABLE_TIERS } from '../../../shared/ztc-bots/pelago-model-registry-schema'
import { checkBotLayeredBudgetLockReason } from './pelago-layered-budget'
import { readCompanyModelPolicy } from './pelago-model-registry-store'
import { loadEffectiveModelPolicyForBot } from './pelago-model-router-runtime'
import { hasOpenWorkInChat } from './pelago-fresh-start'
import { tryRunHandoffCheckpointViaModelFabric } from './pelago-model-subrun-http'

export function registerDefaultHandoffCheckpointHooks(runtime: OrcaRuntimeService): void {
  registerPelagoHistoryFolder(async ({ record, reads, currentItemId }) =>
    resolveBotForZtcEventSession(runtime, record.sessionId, undefined)
      ? foldedPast({
          reads,
          currentItemId,
          hasPelagoTools: callsPelagoTools(record.provider, record.sessionId),
          now: Date.now()
        })
      : null
  )
  registerPelagoFreshStartJudge(async ({ record, reads, currentItemId }) => {
    const bot = resolveBotForZtcEventSession(runtime, record.sessionId, undefined)
    if (!bot || bot.paused || process.env.PELAGO_CHAT_FOLDING === 'off') {
      return false
    }
    const reading = await readFreshStart({
      reads,
      currentItemId,
      threadBeganAfter: record.leftProviderThreads ? record.providerSwitchedAt : undefined,
      now: Date.now()
    })
    return isWorthAFreshStart(reading) && !(await hasOpenWorkInChat(runtime, bot.id, record.sessionId))
  })
  registerPelagoHandoffCheckpointResolver(async (args) => {
    const bot = resolveBotForZtcEventSession(runtime, args.sessionId, undefined)
    const smartCheckpoint = bot
      ? (await loadEffectiveModelPolicyForBot(runtime, bot).catch(() => null))?.effective
          .smartCheckpoint
      : (await readCompanyModelPolicy().catch(() => null))?.smartCheckpoint
    if (smartCheckpoint === false) {
      return null
    }
    const hit = await resolveSmartHandoffCheckpoint({
      ...args,
      ...(bot ? { botId: bot.id } : {}),
      smartCheckpoint
    })
    return hit ? { formattedText: hit.formattedText } : null
  })
  registerHandoffCheckpointRunner(async (prompt, signal, meta) => {
    if (signal.aborted) {
      return null
    }
    const targetBot = meta?.botId
      ? (runtime.bots.list().find((entry) => entry.id === meta.botId) ?? null)
      : null
    // `null` means no policy file exists (the default install); an unreadable one is fail-closed locked.
    const companyPolicy = await readCompanyModelPolicy()
    if (isFailClosedLocked(companyPolicy)) {
      return null
    }
    const lockReason = await checkBotLayeredBudgetLockReason({
      bot: targetBot,
      allBots: runtime.bots.list(),
      listDepartments: () => runtime.pelagoOrg.listDepartments()
    }).catch(() => 'Budget status unavailable')
    if (lockReason) {
      // Fail closed to zero-token Tier 1/2 excerpt instead of spawning an unbudgeted CLI subprocess.
      return null
    }
    const maxTier = targetBot
      ? (await loadEffectiveModelPolicyForBot(runtime, targetBot)).effective.maxTier
      : undefined
    const directHit = await tryRunHandoffCheckpointViaModelFabric(prompt, signal, {
      ...meta,
      ...(maxTier
        ? {
            allowedTiers: PELAGO_ROUTABLE_TIERS.filter(
              (tier) => compareRoutableTiers(tier, maxTier) <= 0
            )
          }
        : {})
    })
    if (directHit || signal.aborted) {
      return directHit
    }
    if (!companyPolicy) {
      // Never spawn an external CLI on an install whose owner has not configured model policy.
      return null
    }
    const settings = runtime.requireStore?.().getSettings()
    if (!settings) {
      return null
    }
    const resolved = resolveCommitMessageSettings(
      settings,
      LOCAL_COMMIT_MESSAGE_HOST_KEY,
      'dictationCleanup'
    )
    if (!resolved.ok || isCustomAgentId(resolved.params.agentId)) {
      return null
    }
    const prepared = await prepareLocalCommitMessageAgentEnv(resolved.params.agentId, undefined)
    if (!prepared.ok || signal.aborted) {
      return null
    }
    const cwd = join(tmpdir(), 'pelago-handoff-checkpoint')
    const laneId = `pelago-ckpt-${randomUUID()}`
    const onAbort = (): void => {
      cancelLocalGeneration('dictation-cleanup', cwd, laneId)
    }
    signal.addEventListener('abort', onAbort, { once: true })
    try {
      await mkdir(cwd, { recursive: true })
      const result = await runGenerationRequest({
        params: resolved.params,
        prompt,
        target: { kind: 'local', cwd, laneId, ...(prepared.env ? { env: prepared.env } : {}) },
        operation: 'dictation-cleanup',
        spawnAgent: spawnSourceControlAgent,
        shouldExecute: () => !signal.aborted
      })
      if (!result.success || !result.rawOutput.trim()) {
        return null
      }
      const modelUsed = resolved.params.model
        ? `${resolved.params.agentId}/${resolved.params.model}`
        : resolved.params.agentId
      return { text: result.rawOutput, modelUsed }
    } catch {
      return null
    } finally {
      signal.removeEventListener('abort', onAbort)
    }
  })
}
