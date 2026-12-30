// Bot-to-Model-Fabric session wiring: loopback env overlay, enablement check, bot lookup, and merged org budget.
import type { AgentSessionRecord } from '../../shared/agent-session/lifecycle/agent-session-record'
import { normalizePelagoDefaultModelFabric } from '../../shared/agent-launch/catalog/pelago-external-agent-policy'
import type { ModelFabricSelectionRef } from '../../shared/model-fabric/model-fabric-identifiers'
import type { Bot } from '../../shared/bot-types'
import { setHostGlobalDefaultModelFabricReader } from '../pelago-direct/pelago-direct-model-catalog'
import type { PelagoDepartmentRecord } from '../../shared/ztc-bots/pelago-department-schema'
import type { PelagoVerifiedArtifact } from '../../shared/ztc-bots/pelago-verified-artifact-contract'
import {
  resolveEffectiveRecordModelFabric,
  setHostModelFabricBotResolver,
  setHostModelFabricBudgetLockChecker
} from '../model-fabric/model-fabric-runtime-service'
import { checkBotLayeredBudgetLockReason } from './pelago-model-routing/pelago-layered-budget'
import type { StructuredAgentSessionRuntimeDeps } from '../runtime/agent-session/installation/structured-agent-session-runtime-contract'
import {
  clampTier,
  compareRoutableTiers,
  CORRUPT_MODEL_POLICY_FAIL_CLOSED,
  lockModelPolicyFailClosed,
  resolveEffectiveModelPolicy
} from '../../shared/ztc-bots/pelago-model-policy-resolution'
import { PELAGO_ROUTABLE_TIERS } from '../../shared/ztc-bots/pelago-model-registry-schema'
import { readCompanyModelPolicy } from './pelago-model-routing/pelago-model-registry-store'
import { followModelChanges, resolveSessionEnvWithStandIn } from './pelago-model-routing/pelago-session-model-stand-in'
import { resolveEffectiveModelPolicyFromLoaded } from './pelago-model-routing/pelago-model-router-runtime'

export function createBotModelFabricSessionWiring(deps: {
  botById: (botId: string) => Bot | undefined
  listBots?: () => readonly Bot[]
  botOfRecord: (record: AgentSessionRecord) => Bot | null
  readSettings?: () => { pelagoDefaultModelFabric?: ModelFabricSelectionRef | null } | undefined
  listDepartments?: () => Promise<readonly PelagoDepartmentRecord[]>
  saveVerifiedArtifact?: (artifact: PelagoVerifiedArtifact) => Promise<PelagoVerifiedArtifact>
  loadVerifiedArtifact?: StructuredAgentSessionRuntimeDeps['loadVerifiedArtifact']
}): Required<
  Pick<
    StructuredAgentSessionRuntimeDeps,
    | 'resolveSessionModelFabricEnv'
    | 'isSessionModelFabricEnabled'
    | 'resolveSessionBot'
    | 'resolveEffectiveBotBudget'
    | 'resolveEffectiveBotAllowedTiers'
  >
> &
  Pick<
    StructuredAgentSessionRuntimeDeps,
    | 'saveVerifiedArtifact'
    | 'loadVerifiedArtifact'
    | 'readGlobalDefaultModelFabric'
    | 'listBots'
    | 'listDepartments'
  > {
  const readGlobalDefaultModelFabric = (): ModelFabricSelectionRef | null =>
    normalizePelagoDefaultModelFabric(deps.readSettings?.()?.pelagoDefaultModelFabric ?? null)
  setHostGlobalDefaultModelFabricReader(readGlobalDefaultModelFabric)
  setHostModelFabricBotResolver(deps.botById)
  followModelChanges(deps.botOfRecord)
  setHostModelFabricBudgetLockChecker(async (botId) =>
    checkBotLayeredBudgetLockReason({
      bot: botId ? (deps.botById(botId) ?? null) : null,
      allBots: deps.listBots?.(),
      listDepartments: deps.listDepartments
    })
  )
  const resolvePolicy = async (bot: Bot) => {
    let deptsUnavailable = false
    const [company, depts] = await Promise.all([
      readCompanyModelPolicy(),
      Promise.resolve(deps.listDepartments?.() ?? []).catch(() => {
        deptsUnavailable = true
        return []
      })
    ])
    if (deptsUnavailable) {
      // Preserve company-level hard caps and non-enumerable fail-closed lock when department lookup fails.
      const guardedCompany = company?.budget
        ? lockModelPolicyFailClosed({ ...CORRUPT_MODEL_POLICY_FAIL_CLOSED, budget: company.budget })
        : CORRUPT_MODEL_POLICY_FAIL_CLOSED
      return resolveEffectiveModelPolicy({
        company: guardedCompany,
        departmentChain: [],
        bot: bot.modelPolicy
      })
    }
    return resolveEffectiveModelPolicyFromLoaded(company, depts, bot)
  }
  return {
    resolveSessionModelFabricEnv: (record, spawnToken) =>
      resolveSessionEnvWithStandIn(deps.botOfRecord(record), record, deps.botById, spawnToken),
    isSessionModelFabricEnabled: (record) =>
      resolveEffectiveRecordModelFabric(deps.botOfRecord(record), record) !== null,
    resolveSessionBot: (record) => deps.botOfRecord(record),
    resolveEffectiveBotBudget: async (bot) => (await resolvePolicy(bot)).budget,
    resolveEffectiveBotAllowedTiers: async (bot, actsForOwner = true) => {
      const { maxTier, externalMaxTier } = await resolvePolicy(bot)
      const ceiling = actsForOwner ? maxTier : clampTier(externalMaxTier, maxTier)
      return PELAGO_ROUTABLE_TIERS.filter((tier) => compareRoutableTiers(tier, ceiling) <= 0)
    },
    ...(deps.listBots ? { listBots: deps.listBots } : {}),
    ...(deps.listDepartments ? { listDepartments: deps.listDepartments } : {}),
    ...(deps.saveVerifiedArtifact ? { saveVerifiedArtifact: deps.saveVerifiedArtifact } : {}),
    ...(deps.loadVerifiedArtifact ? { loadVerifiedArtifact: deps.loadVerifiedArtifact } : {}),
    readGlobalDefaultModelFabric
  }
}
