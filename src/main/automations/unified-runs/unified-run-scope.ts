// Role-based visibility scoping and confidential secret scrubbing for unified run history.
import type { Bot } from '../../../shared/bot-types'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import { effectiveBotAuthority } from '../../../shared/ztc-bots/pelago-org-authority'
import type { PelagoGovernancePolicy } from '../../../shared/ztc-bots/pelago-org-schema'
import { listSubtreeBotIds } from '../../../shared/ztc-bots/pelago-org-tree'
import type { UnifiedRunItem } from '../../../shared/automations/unified-run-history'
import { scrubDirectToolText } from '../../pelago-direct/pelago-direct-output-sanitizer'
import { collectAllPelagoCredentialVaultSecrets } from '../../bots/pelago-vault/pelago-credential-vault-store'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'

export type UnifiedRunCallerScope =
  | {
      role: 'owner'
      callerBotId: null
      visibleBotIds: null
      canSeeSecrets: true
      scrub: (text: string) => string
    }
  | {
      role: 'chief' | 'manager' | 'member'
      callerBotId: string
      /** `null` for chief (all company runs); explicit set of bot IDs for manager (team) or member (self). */
      visibleBotIds: ReadonlySet<string> | null
      canSeeSecrets: boolean
      scrub: (text: string) => string
    }

export async function collectUnifiedRedactionSecrets(
  _runtime: Pick<OrcaRuntimeService, 'imBridge' | 'ztcEvents'>
): Promise<string[]> {
  if (typeof collectAllPelagoCredentialVaultSecrets !== 'function') {
    return []
  }
  return collectAllPelagoCredentialVaultSecrets().catch(() => [] as string[])
}

export function resolveUnifiedRunCallerScope(input: {
  callerBot: Bot | null
  bots: readonly Bot[]
  departments: readonly PelagoDepartmentRecord[]
  policy: PelagoGovernancePolicy
  secrets: readonly string[]
}): UnifiedRunCallerScope {
  if (!input.callerBot) {
    return {
      role: 'owner',
      callerBotId: null,
      visibleBotIds: null,
      canSeeSecrets: true,
      scrub: (text) => text
    }
  }
  const scrub = (text: string) => scrubDirectToolText(text, input.secrets)
  const auth = effectiveBotAuthority(input.callerBot, input.policy)
  if (auth.role === 'chief' && auth.manageSubordinates) {
    return {
      role: 'chief',
      callerBotId: input.callerBot.id,
      visibleBotIds: null,
      canSeeSecrets: auth.manageEventRules,
      scrub
    }
  }
  const subordinates = auth.manageSubordinates
    ? listSubtreeBotIds(input.bots, input.callerBot.id, input.departments)
    : []
  if (subordinates.length > 0) {
    return {
      role: 'manager',
      callerBotId: input.callerBot.id,
      visibleBotIds: new Set([input.callerBot.id, ...subordinates]),
      canSeeSecrets: auth.manageEventRules,
      scrub
    }
  }
  return {
    role: 'member',
    callerBotId: input.callerBot.id,
    visibleBotIds: new Set([input.callerBot.id]),
    canSeeSecrets: false,
    scrub
  }
}

export function isUnifiedItemVisibleInScope(
  item: UnifiedRunItem,
  scope: UnifiedRunCallerScope,
  extra?: {
    delegationIssuerBotId?: string | null
    delegationAssigneeBotId?: string | null
    pipelineOwnerBotId?: string | null
  }
): boolean {
  if (scope.visibleBotIds === null) {
    return true
  }
  if (item.botId && scope.visibleBotIds.has(item.botId)) {
    return true
  }
  if (extra?.delegationAssigneeBotId && scope.visibleBotIds.has(extra.delegationAssigneeBotId)) {
    return true
  }
  if (extra?.delegationIssuerBotId && scope.visibleBotIds.has(extra.delegationIssuerBotId)) {
    return true
  }
  if (extra?.pipelineOwnerBotId && scope.visibleBotIds.has(extra.pipelineOwnerBotId)) {
    return true
  }
  return false
}
