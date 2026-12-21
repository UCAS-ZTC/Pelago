// Shared bot authorization scope check for SOP pipeline discovery and execution (RPC & native tools).
import type { Bot } from '../../../shared/bot-types'
import { folderWorkspaceKey } from '../../../shared/workspace/identity/workspace-scope'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import { effectiveBotAuthority } from '../../../shared/ztc-bots/pelago-org-authority'
import type { PelagoGovernancePolicy } from '../../../shared/ztc-bots/pelago-org-schema'
import { listSubtreeBotIds, resolveDynamicOrgBotTarget } from '../../../shared/ztc-bots/pelago-org-tree'
import type { PelagoPipelineDefinition } from '../../../shared/ztc-bots/pelago-pipeline-contract'
import type { PipelineTransitiveSecurityScope } from './pelago-pipeline-security-scope'

export function isPipelineAuthorizedForBot(input: {
  callerBot: Bot
  def: PelagoPipelineDefinition
  scope: PipelineTransitiveSecurityScope
  bots: readonly Bot[]
  departments: readonly PelagoDepartmentRecord[]
  manageEventRules: boolean
}): boolean {
  if (input.manageEventRules) {
    return true
  }
  const { callerBot, def, scope, bots, departments } = input
  if (scope.hasSubpipeline || scope.unresolvedChildIds.length > 0) {
    return false
  }
  const allowedIds = new Set<string>([
    callerBot.id,
    ...listSubtreeBotIds(bots, callerBot.id, departments)
  ])
  if (def.ownerBotId && !allowedIds.has(def.ownerBotId)) {
    return false
  }
  for (const selector of scope.botTargets) {
    const trimmed = selector.trim()
    if (!trimmed) {
      continue
    }
    const resolved = resolveDynamicOrgBotTarget(bots, trimmed, callerBot.id, departments)
    if (!resolved || !allowedIds.has(resolved.id)) {
      return false
    }
  }
  return true
}

export function assertBotAuthorizedForPipelineRun(input: {
  callerBot: Bot | null
  actsForOwner: boolean
  def: PelagoPipelineDefinition | null
  scope: PipelineTransitiveSecurityScope | null
  worktreeId?: string | null
  hasModelOverrides: boolean
  activeInPipelineSession: boolean
  policy: PelagoGovernancePolicy
  bots: readonly Bot[]
  departments: readonly PelagoDepartmentRecord[]
}): { botCanManageEventRules: boolean } {
  if (input.hasModelOverrides) {
    throw new Error('Only the owner can pass modelOverrides to pipeline runs.')
  }
  if (!input.callerBot || input.callerBot.paused) {
    throw new Error('Active non-paused employee identity is required to start a pipeline run.')
  }
  if (!input.actsForOwner) {
    throw new Error('Only owner-authorized employee turns can start SOP pipeline runs.')
  }
  if (input.activeInPipelineSession) {
    throw new Error(
      'Cannot start a new pipeline run from inside an active pipeline step; use a declarative subpipeline node instead.'
    )
  }
  const auth = effectiveBotAuthority(input.callerBot, input.policy)
  const botCanManageEventRules = Boolean(auth.manageEventRules)
  if (input.worktreeId?.trim()) {
    const wt = input.worktreeId.trim()
    const isProtected = input.bots.some(
      (b) => b.folderWorkspaceId === wt || folderWorkspaceKey(b.folderWorkspaceId) === wt
    )
    if (isProtected) {
      throw new Error('Pipeline worktreeId cannot target a protected bot home.')
    }
  }
  if (
    input.def &&
    input.scope &&
    !isPipelineAuthorizedForBot({
      callerBot: input.callerBot,
      def: input.def,
      scope: input.scope,
      bots: input.bots,
      departments: input.departments,
      manageEventRules: botCanManageEventRules
    })
  ) {
    throw new Error(
      'Not authorized to run pipelines targeting bots outside your reporting subtree or nested subpipelines.'
    )
  }
  if (
    input.scope &&
    (input.scope.hasShell ||
      input.scope.hasWriteFile ||
      input.scope.hasIm ||
      input.scope.hasSharedSink ||
      input.scope.hasRemote ||
      input.scope.unresolvedChildIds.length > 0)
  ) {
    if (!botCanManageEventRules || input.policy === 'approval') {
      throw new Error(
        'Pipelines with shell gates, file/IM/shared sinks, or remote A2A steps require owner authorization.'
      )
    }
    if (
      (input.scope.hasShell || input.scope.hasWriteFile || input.scope.hasRemote) &&
      auth.requiresOwnerApprovalForShellRules
    ) {
      throw new Error(
        'Balanced governance policy requires owner authorization for pipelines containing shell gates, file sinks, or remote A2A steps.'
      )
    }
  }
  return { botCanManageEventRules }
}
