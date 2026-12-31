// Turn-scoped vault and budget security callback builders for Pelago Direct.
import type { Bot } from '../../shared/bot-types'
import type { PelagoDepartmentRecord } from '../../shared/ztc-bots/pelago-department-schema'
import type {
  PelagoModelBudget,
  PelagoModelPolicy
} from '../../shared/ztc-bots/pelago-model-registry-schema'
import { createDirectTurnVaultScopeResolver } from './pelago-direct-mcp-vault-scope'
import { buildDirectBudgetCheck } from './pelago-direct-session-turn-helpers'
import type { RunPelagoDirectSessionTurnParams } from './pelago-direct-session-types'
import type { PelagoDirectTurnParams } from './pelago-direct-turn-loop-helpers'

export function buildPelagoDirectTurnSecurityCallbacks(input: {
  args: RunPelagoDirectSessionTurnParams
  liveBot: Bot | null
  isBotHomeSession: boolean
  hasBoundPersona: boolean
  isStructuredWorkerSession: boolean
  personaUnavailable: boolean
  readEffectiveActsForOwner: () => boolean
  effectiveBudget: PelagoModelBudget | undefined
  companyPolicy: PelagoModelPolicy | null
  emitNotice: NonNullable<PelagoDirectTurnParams['emitNotice']>
  deptSnap: { departments: readonly PelagoDepartmentRecord[]; unavailable: boolean }
}) {
  const { args } = input
  return {
    resolveCallerVaultScope: createDirectTurnVaultScopeResolver({
      readBot: args.readBot,
      fallbackBot: args.bot,
      initialBotId: args.initialBotId ?? null,
      sessionId: args.sessionId,
      isBotHomeSession: input.isBotHomeSession,
      hasBoundPersona: input.hasBoundPersona,
      isStructuredWorkerSession: input.isStructuredWorkerSession,
      personaUnavailable: input.personaUnavailable,
      readEffectiveActsForOwner: input.readEffectiveActsForOwner,
      listDepartments: args.listDepartments
    }),
    checkBudgetHardLocked: buildDirectBudgetCheck(
      input.liveBot,
      input.effectiveBudget,
      input.companyPolicy,
      input.emitNotice,
      {
        departments: input.deptSnap.departments,
        departmentsUnavailable: input.deptSnap.unavailable,
        allBots: args.listBots?.()
      }
    )
  }
}
