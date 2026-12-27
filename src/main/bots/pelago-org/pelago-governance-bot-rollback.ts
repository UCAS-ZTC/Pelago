// Audit rollback helper for `bot.configure` governance entries.
import { BotLaunchSchema, type BotLaunch } from '../../../shared/bots/bot-launch'
import { BOT_AGENTS, type BotAgent } from '../../../shared/bots/bot-record-schemas'
import { modelFabricSelectionsEqual } from '../../../shared/model-fabric/model-fabric-identifiers'
import { ModelFabricSelectionSchema } from '../../../shared/model-fabric/model-fabric-schemas'
import type { PelagoGovernanceAuditRecord } from '../../../shared/ztc-bots/pelago-governance-contract'
import { ztcBotSharedSkillsEnabled } from '../../../shared/ztc-bots/ztc-shared-bot-contract'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { InvalidArgumentError } from '../../runtime/rpc/core'
import { dropUnreadBotRequests } from '../../runtime/rpc/methods/orchestration/messaging/bot-request-outcome'
import { botHomeFolder } from '../bot-home'
import { linkBotOwnSkills } from '../bot-own-skills'
import { releaseHeldBotMail } from '../bot-paused-mail'
import { syncBotActiveSessionsAfterModelUpdate } from '../pelago-bot-provider-switch'
import { syncZtcSharedSkillsForBot } from '../ztc-shared/ztc-shared-defaults-and-skills'
import {
  removeBotHomeRegularFileSafe,
  writeBotHomeRegularFileSafe
} from './pelago-subordinate-fs-safe'

export async function rollbackBotConfigureAudit(
  runtime: OrcaRuntimeService,
  audit: PelagoGovernanceAuditRecord,
  before: Record<string, unknown>,
  after: Record<string, unknown>
): Promise<void> {
  const target = runtime.bots.list().find((entry) => entry.id === audit.targetId)
  if (!target) {
    throw new InvalidArgumentError(`Target bot no longer exists: ${audit.targetId}`)
  }
  const prevAgent =
    typeof before.agent === 'string' && (BOT_AGENTS as readonly string[]).includes(before.agent)
      ? (before.agent as BotAgent)
      : undefined
  const parsedPrevLaunch =
    before.launch === null
      ? null
      : before.launch !== undefined
        ? BotLaunchSchema.safeParse(before.launch)
        : undefined
  const prevLaunch =
    parsedPrevLaunch === null
      ? null
      : parsedPrevLaunch?.success
        ? parsedPrevLaunch.data
        : undefined
  const launchByAgentPatch: Partial<Record<BotAgent, BotLaunch | null>> | undefined =
    before.launchByAgent !== undefined
      ? (() => {
          const patch: Partial<Record<BotAgent, BotLaunch | null>> = {}
          for (const key of Object.keys(target.launchByAgent ?? {})) {
            patch[key as BotAgent] = null
          }
          if (before.launchByAgent && typeof before.launchByAgent === 'object') {
            for (const [k, v] of Object.entries(before.launchByAgent as Record<string, unknown>)) {
              if ((BOT_AGENTS as readonly string[]).includes(k)) {
                const parsed = BotLaunchSchema.safeParse(v)
                if (parsed.success) {
                  patch[k as BotAgent] = parsed.data
                }
              }
            }
          }
          return patch
        })()
      : undefined
  const parsedPrevFabric =
    before.modelFabric === null
      ? null
      : before.modelFabric !== undefined
        ? ModelFabricSelectionSchema.safeParse(before.modelFabric)
        : undefined
  const prevFabric =
    parsedPrevFabric === null
      ? null
      : parsedPrevFabric?.success
        ? parsedPrevFabric.data
        : undefined
  const prevInheritFlag = (
    key: 'inheritSharedSoul' | 'inheritSharedMemory' | 'inheritSharedSkills'
  ): boolean | undefined =>
    typeof before[key] === 'boolean' ? before[key] : after[key] === false ? true : undefined
  const prevInheritSharedSoul = prevInheritFlag('inheritSharedSoul')
  const prevInheritSharedMemory = prevInheritFlag('inheritSharedMemory')
  const prevInheritSharedSkills = prevInheritFlag('inheritSharedSkills')
  const prevDescription =
    before.description === null
      ? null
      : typeof before.description === 'string'
        ? before.description
        : undefined
  const restored = await runtime.bots.update(audit.targetId, {
    ...(prevAgent !== undefined ? { agent: prevAgent } : {}),
    ...(prevLaunch !== undefined ? { launch: prevLaunch } : {}),
    ...(prevFabric !== undefined ? { modelFabric: prevFabric } : {}),
    ...(launchByAgentPatch !== undefined ? { launchByAgent: launchByAgentPatch } : {}),
    ...(prevDescription !== undefined ? { description: prevDescription } : {}),
    ...(typeof before.paused === 'boolean' ? { paused: before.paused } : {}),
    ...(prevInheritSharedSoul !== undefined ? { inheritSharedSoul: prevInheritSharedSoul } : {}),
    ...(prevInheritSharedMemory !== undefined ? { inheritSharedMemory: prevInheritSharedMemory } : {}),
    ...(prevInheritSharedSkills !== undefined ? { inheritSharedSkills: prevInheritSharedSkills } : {})
  })
  if (prevAgent !== undefined && prevAgent !== target.agent) {
    void linkBotOwnSkills(botHomeFolder(restored)).catch(() => {})
  }
  if (
    (prevAgent !== undefined && prevAgent !== target.agent) ||
    prevInheritSharedSkills !== undefined
  ) {
    await syncZtcSharedSkillsForBot(
      botHomeFolder(restored),
      ztcBotSharedSkillsEnabled(restored)
    ).catch(() => {})
  }
  if (before.paused === true && !target.paused) {
    await dropUnreadBotRequests(runtime, restored.id, 'paused')
    await runtime.pelagoOrg.onBotUnavailable(restored.id, `${restored.name} was paused.`)
    runtime.pelagoPipelines?.onBotUnavailable?.(restored.id, `${restored.name} was paused.`)
  } else if (before.paused === false && target.paused && !restored.paused) {
    releaseHeldBotMail(runtime, restored)
  }
  const modelOrFabricChanged =
    restored.agent !== target.agent ||
    JSON.stringify(restored.launch ?? null) !== JSON.stringify(target.launch ?? null) ||
    !modelFabricSelectionsEqual(restored.modelFabric, target.modelFabric)
  if (modelOrFabricChanged) {
    const fabricChanged = !modelFabricSelectionsEqual(restored.modelFabric, target.modelFabric)
    await syncBotActiveSessionsAfterModelUpdate(runtime, restored, {
      routingSource: 'user',
      routingReason: `Rollback audit ${audit.auditId}`,
      preservePermissionMode: true,
      syncGroups: true,
      ...(target.modelFabric ? { outgoingModelFabricActive: true } : {}),
      ...(fabricChanged ? { forceRestart: true } : {})
    }).catch(() => undefined)
  }
  if (typeof before.soulText === 'string') {
    await writeBotHomeRegularFileSafe(botHomeFolder(target), ['SOUL.md'], before.soulText)
  } else if (before.soulText === null && (typeof after.soulText === 'string' || !('soulText' in after))) {
    await removeBotHomeRegularFileSafe(botHomeFolder(target), ['SOUL.md'])
  }
}
