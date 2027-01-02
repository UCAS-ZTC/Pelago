// Bots DB worker operation table for PelagoOrgStore (off-main-thread SQLite access).
import { join } from 'node:path'
import type { PelagoOrgStore } from './pelago-org-store'

export const PELAGO_ORG_OPS = [
  'appendAudit',
  'getAudit',
  'listAudits',
  'listFileAudits',
  'listFileAuditsBy',
  'markAuditRolledBack',
  'createProposal',
  'getProposal',
  'listProposals',
  'listMemoryProposals',
  'listOwnerProposals',
  'listManagerProposals',
  'listApprovedExternalReadProposals',
  'listApprovedExternalWriteProposals',
  'listPendingPipelineProposals',
  'passProposalOn',
  'decideProposal',
  'decideProposalWithScreenAskId',
  'revertProposalToPending',
  'createDelegation',
  'getDelegation',
  'findActiveDelegationBySession',
  'findLatestDelegationBySession',
  'findDelegationsForArtifact',
  'updateDelegation',
  'replaceSubmittedReport',
  'keepLateReport',
  'listDelegations',
  'listDelegationsKeyset',
  'queryBriefingDelegations',
  'readOwnerWaiting',
  'readDelegationStates',
  'readTaskTallies',
  'readBotDelegationChatStates',
  'listBatchDelegations',
  'claimBatchNotification',
  'unclaimBatchNotification',
  'listPendingBatchScopes',
  'listIncompleteExpectedBatches',
  'hasOpenChildDelegations',
  'hasPendingExpectedBatchChildren',
  'hasSweepableDelegations',
  'touchDelegationActivity',
  'applyStartupGrace',
  'listStallCandidates',
  'listSubmittedReviewCandidates',
  'listExpiredSharedFilesCandidates',
  'markSharedFilesCleaned',
  'listPendingBatchInterimCandidates',
  'claimBatchInterimNotifications',
  'unclaimBatchInterimNotifications',
  'listTasksBelow',
  'listLooseTasksOfChats',
  'listUnfinishedMatterStops',
  'listStoppedTaskChats',
  'listMatterAudits',
  'listMatterSheets',
  'readMatterTopTask',
  'readTaskOfChatAt',
  'listMatterSheetsOfAllTime',
  'listMatterQuestions',
  'listFilesOfChats',
  'listDepartments',
  'getDepartment',
  'upsertDepartment',
  'deleteDepartment',
  'clearDepartmentHeadBot',
  'unlinkDepartmentGroup',
  'listGroupMeta',
  'getGroupMeta',
  'upsertGroupMeta',
  'upsertGroupMetaWithPurposePrecondition',
  'deleteGroupMeta',
  'listStandingPermissions',
  'getStandingPermission',
  'upsertStandingPermission',
  'deleteStandingPermission',
  'deleteStandingPermissionsForBot',
  'deleteStandingPermissionsForServer',
  'recordStandingPermissionUsesBatch',
  'upsertAutomationGuard',
  'getAutomationGuard',
  'resolveAutomationGuard',
  'listActiveAutomationGuards',
  'listAutomationNeedsOfRuns',
  'setBotDailySchedulePause',
  'isBotSchedulePausedForDay',
  'enqueueDeferredAutomationEvent',
  'listPendingDeferredAutomationEvents',
  'markDeferredAutomationEventReplayed',
  'createDelegationQuestion',
  'getDelegationQuestion',
  'updateDelegationQuestion',
  'listDelegationQuestions',
  'hasOpenQuestionForDelegation',
  'hasOpenQuestionForSession',
  'closeOpenQuestionsForDelegation',
  'closeOpenQuestionsForPipelineRun',
  'closeOpenQuestionsForPipelineStep',
  'listUndeliveredAnsweredQuestions',
  'readAutomationEmergencyStop',
  'writeAutomationEmergencyStop',
  'setAutomationEmergencyStopReplaying',
  'listPendingDeferredEventsByReasonPrefix',
  'markDeferredEventsReplayedByIds',
  'saveToolTicket',
  'markToolTicketDelivered',
  'listUndeliveredToolTickets',
  'saveToolEntranceKey',
  'findToolEntranceKey',
  'readToolEntranceTold',
  'saveToolEntranceTold',
  'saveOrderNote',
  'listOrderNotes',
  'listOrderRoots',
  'readAgreement',
  'listAgreements',
  'saveNewVersion',
  'readPartVersion',
  'patchPartVersion',
  'notePartsGiven',
  'listOpenParts',
  'saveTaskAfter',
  'listTasksBefore',
  'listTasksAfter',
  'listWaitingTasks',
  'listTaskWaits'
] as const satisfies readonly (keyof PelagoOrgStore)[]

export type PelagoOrgOp = (typeof PELAGO_ORG_OPS)[number]

export type PelagoOrgRemote = {
  [K in PelagoOrgOp]: PelagoOrgStore[K] extends (...args: infer A) => infer R
    ? (...args: A) => Promise<R>
    : never
}

export function pelagoOrgStoreFile(userDataPath: string): string {
  return join(userDataPath, 'pelago-org.sqlite')
}

export function isPelagoOrgOp(op: string): op is PelagoOrgOp {
  return PELAGO_ORG_OPS.some((entry) => entry === op)
}

export function callPelagoOrgOp(
  store: PelagoOrgStore,
  op: PelagoOrgOp,
  args: readonly unknown[]
): unknown {
  const method: (...args: never[]) => unknown = store[op]
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: args crossed worker boundary from PelagoOrgRemote.
  return method.apply(store, args as never[])
}

export function inProcessPelagoOrg(store: () => PelagoOrgStore): PelagoOrgRemote {
  const remote = Object.fromEntries(
    PELAGO_ORG_OPS.map((op) => [
      op,
      async (...args: unknown[]) => callPelagoOrgOp(store(), op, args)
    ])
  )
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: each op forwards to the store method of that name.
  return remote as unknown as PelagoOrgRemote
}
