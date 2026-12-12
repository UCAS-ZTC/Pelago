// Bot-to-Model-Fabric session wiring: loopback env overlay, enablement check, bot lookup, and merged org budget.
import type { AgentSessionRecord } from '../../shared/agent-session/lifecycle/agent-session-record'
import type { Bot } from '../../shared/bot-types'
import type { PelagoDepartmentRecord } from '../../shared/ztc-bots/pelago-department-schema'
import type { PelagoVerifiedArtifact } from '../../shared/ztc-bots/pelago-verified-artifact-contract'
import {
  resolveBotSessionModelFabricEnv,
  resolveEffectiveRecordModelFabric,
  setHostModelFabricBotResolver
} from '../model-fabric/model-fabric-runtime-service'
import type { StructuredAgentSessionRuntimeDeps } from '../runtime/agent-session/installation/structured-agent-session-runtime-contract'
import {
  compareRoutableTiers,
  CORRUPT_MODEL_POLICY_FAIL_CLOSED,
  resolveEffectiveModelPolicy
} from '../../shared/ztc-bots/pelago-model-policy-resolution'
import { PELAGO_ROUTABLE_TIERS } from '../../shared/ztc-bots/pelago-model-registry-schema'
import { readCompanyModelPolicy } from './pelago-model-routing/pelago-model-registry-store'
import { resolveEffectiveModelPolicyFromLoaded } from './pelago-model-routing/pelago-model-router-runtime'

export function createBotModelFabricSessionWiring(deps: {
  botById: (botId: string) => Bot | undefined
  botOfRecord: (record: AgentSessionRecord) => Bot | null
  listDepartments?: () => Promise<readonly PelagoDepartmentRecord[]>
  saveVerifiedArtifact?: (artifact: PelagoVerifiedArtifact) => Promise<PelagoVerifiedArtifact>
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
  Pick<StructuredAgentSessionRuntimeDeps, 'saveVerifiedArtifact'> {
  setHostModelFabricBotResolver(deps.botById)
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
      // Preserve company-level hard caps even when department lookup fails transiently.
      const guardedCompany = company?.budget
        ? { ...CORRUPT_MODEL_POLICY_FAIL_CLOSED, budget: company.budget }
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
      resolveBotSessionModelFabricEnv(deps.botOfRecord(record), record, deps.botById, spawnToken),
    isSessionModelFabricEnabled: (record) =>
      resolveEffectiveRecordModelFabric(deps.botOfRecord(record), record) !== null,
    resolveSessionBot: (record) => deps.botOfRecord(record),
    resolveEffectiveBotBudget: async (bot) => (await resolvePolicy(bot)).budget,
    resolveEffectiveBotAllowedTiers: async (bot) => {
      const { maxTier } = await resolvePolicy(bot)
      return PELAGO_ROUTABLE_TIERS.filter((tier) => compareRoutableTiers(tier, maxTier) <= 0)
    },
    ...(deps.saveVerifiedArtifact ? { saveVerifiedArtifact: deps.saveVerifiedArtifact } : {})
  }
}
