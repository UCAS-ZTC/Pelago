// Typed renderer RPC client and live subscription hook for Pelago Org Tree, Governance, and Delegations.
import { ownBotHost } from '@/lib/bot-hosts'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import type { MatterStopResult, OpenPartsChoice } from '../../../../shared/ztc-bots/pelago-matter-stop-contract'
import type {
  PelagoDelegationNotifyPolicy,
  PelagoDelegationRecord
} from '../../../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoDelegationQuestionRecord } from '../../../../shared/ztc-bots/pelago-delegation-question-contract'
import type { PelagoModelPolicy } from '../../../../shared/ztc-bots/pelago-model-registry-schema'
import type {
  PelagoDepartmentAccent,
  PelagoDepartmentKind,
  PelagoDepartmentRecord,
  PelagoGroupKind,
  PelagoGroupMetaRecord
} from '../../../../shared/ztc-bots/pelago-department-schema'
import type { DepartmentTreeNode } from '../../../../shared/ztc-bots/pelago-department-tree'
import type {
  PelagoAuditRollbackPreview,
  PelagoGovernanceAuditRecord,
  PelagoGovernanceProposalRecord,
  PelagoRollbackDetail
} from '../../../../shared/ztc-bots/pelago-governance-contract'
import type {
  PelagoBotAuthority,
  PelagoGovernancePolicy,
  PelagoOrgRole
} from '../../../../shared/ztc-bots/pelago-org-schema'
import { ORG_STATE_NEWEST_TASKS } from '../../../../shared/ztc-bots/pelago-owner-waiting-contract'
import type {
  PelagoOrgTerminology,
  PelagoOrgTerminologyInput
} from '../../../../shared/ztc-bots/pelago-org-terminology'
import type { OrgTreeNode } from '../../../../shared/ztc-bots/pelago-org-tree'
import type {
  PelagoOperatingDigestMode,
  PelagoOperatingDigestSchedule,
  PelagoOperatingDigestScheduleInput
} from '../../../../shared/ztc-bots/ztc-shared-defaults-schema'
import type { PelagoDesktopBriefingStatusResponse } from '../../../../shared/ztc-bots/pelago-operating-digest-schedule'
import type {
  ExternalCliAskResolutionDecision,
  UnifiedApprovalAsk
} from '../../../../shared/approvals/unified-approval-ask'
import type { PelagoRestartCheckReport } from '../../../../shared/ztc-bots/pelago-restart-check-contract'
import type { PelagoAutomationNeedsOwnerRecord } from '../../../../shared/automations/history/automation-run-outcome'

export { usePelagoOrgState } from './use-pelago-org-state'

export type PelagoOrgRpcTarget = Parameters<typeof callRuntimeRpc>[0]
const defaultTarget = (): PelagoOrgRpcTarget => ownBotHost().target

export type PelagoOrgStateSnapshot = {
  tree: OrgTreeNode[]
  departments?: PelagoDepartmentRecord[]
  departmentTree?: { roots: DepartmentTreeNode[]; unassignedBotIds: string[] }
  groupMeta?: PelagoGroupMetaRecord[]
  orgTerminology?: PelagoOrgTerminology
  governancePolicy: PelagoGovernancePolicy
  defaultDelegationTimeoutMinutes: number
  chiefGroupTriage: boolean
  operatingDigestMode?: PelagoOperatingDigestMode
  operatingDigestSchedule?: PelagoOperatingDigestSchedule
  combatMemoryAutoEnabled?: boolean
  combatMemoryDaytimeCatchup?: boolean
  /** Waiting for the owner. */
  pendingProposals: PelagoGovernanceProposalRecord[]
  /** Waiting for an employee's manager (`approverBotId`); absent from older hosts. */
  managerApprovals?: PelagoGovernanceProposalRecord[]
  pendingExternalCliAsks?: UnifiedApprovalAsk[]
  recentAudits: PelagoGovernanceAuditRecord[]
  delegations: PelagoDelegationRecord[]
  restartCheck?: PelagoRestartCheckReport | null
  automationNeedsOwner?: PelagoAutomationNeedsOwnerRecord[]
  pendingDelegationQuestions?: PelagoDelegationQuestionRecord[]
}

export function fetchPelagoOrgState(
  target: PelagoOrgRpcTarget = defaultTarget()
): Promise<PelagoOrgStateSnapshot> {
  return callRuntimeRpc(target, 'bots.org.state', {
    auditLimit: 40,
    delegationLimit: ORG_STATE_NEWEST_TASKS,
    includeSettledDelegations: true
  })
}

export function assignPelagoBotOrg(
  params: {
    botId: string
    role?: PelagoOrgRole
    title?: string | null
    level?: string | null
    department?: string | null
    departmentId?: string | null
    managerBotId?: string | null
    authority?: PelagoBotAuthority | null
    demoteExistingChief?: boolean
  },
  target: PelagoOrgRpcTarget = defaultTarget()
): Promise<{ bot?: unknown }> {
  return callRuntimeRpc(target, 'bots.org.assign', params)
}

export function upsertPelagoDepartment(
  params: {
    deptId?: string
    name: string
    kind?: PelagoDepartmentKind
    kindLabel?: string | null
    parentDeptId?: string | null
    headBotId?: string | null
    linkedGroupId?: string | null
    autoSyncChannel?: boolean
    charter?: string | null
    ifCharterEquals?: string | null
    accentToken?: PelagoDepartmentAccent
    sortOrder?: number
    memberBotIds?: string[]
    promoteHeadToLead?: boolean
    modelPolicy?: PelagoModelPolicy | null
  },
  target: PelagoOrgRpcTarget = defaultTarget()
): Promise<{
  department?: PelagoDepartmentRecord
  channelSync?: { status: string; groupId: string | null; memberCount: number; reason?: string }
}> {
  return callRuntimeRpc(target, 'bots.org.departments.upsert', params)
}

export function deletePelagoDepartment(
  params: { deptId: string; deleteLinkedChannel?: boolean },
  target: PelagoOrgRpcTarget = defaultTarget()
): Promise<{ deleted?: boolean; promotedChildIds?: string[] }> {
  return callRuntimeRpc(target, 'bots.org.departments.delete', params)
}

export function assignPelagoDepartmentMembers(
  params: { deptId: string | null; botIds: string[]; followDepartmentLine?: boolean },
  target: PelagoOrgRpcTarget = defaultTarget()
): Promise<{ updatedCount?: number }> {
  return callRuntimeRpc(target, 'bots.org.departments.assign', params)
}

export function syncPelagoDepartmentChannelRpc(
  deptId: string,
  target: PelagoOrgRpcTarget = defaultTarget()
): Promise<{
  channelSync: { status: string; groupId: string | null; memberCount: number; reason?: string }
}> {
  return callRuntimeRpc(target, 'bots.org.departments.syncChannel', { deptId })
}

export type SetPelagoGroupMetaResult =
  | {
      ok?: true
      groupMeta?: PelagoGroupMetaRecord
      purposeSignature?: string
      pendingApproval?: boolean
      proposal?: unknown
    }
  | { ok: false; conflict: true; groupMeta: PelagoGroupMetaRecord | null; purposeSignature: string }

export function setPelagoGroupMeta(
  params: {
    groupId: string
    kind?: PelagoGroupKind
    customKindLabel?: string | null
    leaderBotId?: string | null
    purpose?: string | null
    expectedPurposeSignature?: string
  },
  target: PelagoOrgRpcTarget = defaultTarget()
): Promise<SetPelagoGroupMetaResult> {
  return callRuntimeRpc(target, 'bots.org.groupMeta.set', params)
}

export function fetchPelagoDepartmentMemory(
  deptId: string,
  target: PelagoOrgRpcTarget = defaultTarget()
): Promise<{ deptId: string; text: string; signature?: string }> {
  return callRuntimeRpc(target, 'bots.org.departments.memory.get', { deptId })
}

export type SavePelagoDepartmentMemoryResult =
  | {
      ok?: true
      deptId?: string
      text?: string
      signature?: string
      pendingApproval?: boolean
      proposal?: unknown
    }
  | { ok: false; conflict: true; deptId?: string; text: string; signature: string }

export function savePelagoDepartmentMemory(
  params: { deptId: string; text: string; expectedSignature?: string },
  target: PelagoOrgRpcTarget = defaultTarget()
): Promise<SavePelagoDepartmentMemoryResult> {
  return callRuntimeRpc(target, 'bots.org.departments.memory.save', params)
}

export function savePelagoGovernanceSettings(
  defaults: {
    governancePolicy?: PelagoGovernancePolicy
    defaultDelegationTimeoutMinutes?: number
    chiefGroupTriage?: boolean
    operatingDigestMode?: PelagoOperatingDigestMode
    operatingDigestSchedule?: PelagoOperatingDigestScheduleInput
    combatMemoryAutoEnabled?: boolean
    combatMemoryDaytimeCatchup?: boolean
    orgTerminology?: PelagoOrgTerminologyInput
  },
  target: PelagoOrgRpcTarget = defaultTarget()
): Promise<unknown> {
  return callRuntimeRpc(target, 'bots.shared.saveDefaults', { defaults })
}

export function fetchPelagoDesktopBriefingStatus(
  target: PelagoOrgRpcTarget = defaultTarget()
): Promise<PelagoDesktopBriefingStatusResponse> {
  return callRuntimeRpc(target, 'pelago.digest.status', {})
}

/** `matter` also approves later requests of the same kind for the same matter, `address` every later call of this
 *  address of the saved service, and `for_good` allows this kind of request without asking again. */
export type PelagoApprovalScope = 'once' | 'matter' | 'address' | 'for_good'

export function decidePelagoProposal(
  params: {
    proposalId: string
    decision: 'approved' | 'rejected'
    note?: string
    scope?: PelagoApprovalScope
    /** Memory notes to save, counted from 0; absent saves all of them. */
    keep?: number[]
    expectedScreenAskId?: string
  },
  target: PelagoOrgRpcTarget = defaultTarget()
): Promise<{ proposal: PelagoGovernanceProposalRecord }> {
  return callRuntimeRpc(target, 'bots.org.proposals.decide', params)
}

export function resolveExternalCliAskRpc(
  params: {
    askId: string
    decision: ExternalCliAskResolutionDecision
    expectedScreenAskId?: string
    reason?: string
  },
  target: PelagoOrgRpcTarget = defaultTarget()
): Promise<{ ask: UnifiedApprovalAsk; decision: ExternalCliAskResolutionDecision }> {
  return callRuntimeRpc(target, 'agentHooks.resolvePendingAsk', params)
}

export function previewPelagoAuditRollback(
  auditId: string,
  target: PelagoOrgRpcTarget = defaultTarget()
): Promise<{ preview: PelagoAuditRollbackPreview }> {
  return callRuntimeRpc(target, 'bots.org.audit.rollbackPreview', { auditId })
}

export function rollbackPelagoAudit(
  auditId: string,
  target: PelagoOrgRpcTarget = defaultTarget(),
  options?: {
    conflictStrategy?: 'abort' | 'backup_and_restore'
    expectedLiveSha256?: string | null
  }
): Promise<{ audit: PelagoGovernanceAuditRecord; rollbackDetail?: PelagoRollbackDetail }> {
  return callRuntimeRpc(target, 'bots.org.audit.rollback', {
    auditId,
    ...(options?.conflictStrategy ? { conflictStrategy: options.conflictStrategy } : {}),
    ...(options?.expectedLiveSha256 !== undefined
      ? { expectedLiveSha256: options.expectedLiveSha256 }
      : {})
  })
}

export function dispatchPelagoDelegation(
  params: {
    toBot: string
    title: string
    body: string
    acceptanceCriteria?: string
    timeoutMinutes?: number
    batchId?: string
    notifyPolicy?: PelagoDelegationNotifyPolicy
  },
  target: PelagoOrgRpcTarget = defaultTarget()
): Promise<{ delegation: PelagoDelegationRecord }> {
  return callRuntimeRpc(target, 'bots.delegation.dispatch', params)
}

export function actOnPelagoDelegationRpc(
  // `reportVersion` only for a corrected report: an older host, which has none, refuses the field.
  params: { delegationId: string; action: 'accept' | 'reject' | 'cancel'; feedback?: string; reportVersion?: number; openParts?: OpenPartsChoice },
  target: PelagoOrgRpcTarget = defaultTarget()
): Promise<{ delegation: PelagoDelegationRecord; stop?: MatterStopResult }> {
  return callRuntimeRpc(target, 'bots.delegation.action', params)
}

export {
  answerPelagoDelegationQuestionRpc,
  askPelagoDelegationQuestionRpc
} from './pelago-org-question-client'

export type PelagoHotspotTeamProposalRpcResponse = {
  workspaceDir: string
  availableWorkspaces: { worktreeId: string; name: string; rootPath: string; kind: string }[]
  proposal: {
    windowDays: number
    commitsAnalyzed: number
    hotspots: { modulePath: string; domain: string; commitCount: number; fileTouches: number; distinctAuthors: number; hotspotScore: number; hotFiles: string[] }[]
    teamRoles: {
      roleId: string; name: string; title: string; ownedModules: string[]; domain: string
      authorModel: { providerId: string; modelId: string; tier: string; family: string }
      reviewerModel: { providerId: string; modelId: string; tier: string; family: string }
      heterogeneousPair: boolean; rationale: string
    }[]
    heterogeneousCrossReviewVerified: boolean
    distinctModelFamilies: string[]
    advisoryNote: string | null
  }
}

export function fetchPelagoHotspotTeamProposal(
  target: PelagoOrgRpcTarget = defaultTarget(),
  params: { workspaceDir?: string; windowDays?: number; maxModules?: number } = {}
): Promise<PelagoHotspotTeamProposalRpcResponse> {
  return callRuntimeRpc(target, 'bots.org.hotspotTeamProposal', params)
}
