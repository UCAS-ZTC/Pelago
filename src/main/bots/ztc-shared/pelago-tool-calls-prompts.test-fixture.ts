// Deterministic org, delegation, question, and mock-store fixtures for prompt snapshot tests.
import type { Bot, BotAgent } from '../../../shared/bot-types'
import { LOCAL_EXECUTION_HOST_ID } from '../../../shared/execution-host/execution-host'
import type { PelagoCredentialVaultBotMeta } from '../../../shared/ztc-bots/pelago-credential-vault-schema'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoDelegationQuestionRecord } from '../../../shared/ztc-bots/pelago-delegation-question-contract'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import type { PelagoGovernanceProposalRecord } from '../../../shared/ztc-bots/pelago-governance-contract'
import type { MessageRow } from '../../runtime/orchestration/db/orchestration-records'
import type { PelagoSupervisorDeps } from '../pelago-org/pelago-delegation-supervisor'

export const SNAPSHOT_NOW = 1_750_000_000_000

export const MOCK_VAULT_META: readonly PelagoCredentialVaultBotMeta[] = [
  {
    id: 'cred-crm',
    alias: 'crm',
    label: 'CRM API',
    category: 'dev_service',
    serviceName: 'Acme CRM',
    loginIdentifier: 'bot@acme.example',
    url: 'https://api.acme.example',
    proxy: {
      enabled: true,
      authScheme: 'bearer',
      headerName: null,
      secretSlot: 'secretValue',
      allowedHosts: ['api.acme.example'],
      allowWriteMethods: false,
      allowReadOnlyGraphql: false,
      allowPrivateNetwork: false
    }
  },
  {
    id: 'cred-srv',
    alias: 'prod-box',
    label: 'Prod Server',
    category: 'dev_service',
    serviceName: 'SSH Server',
    loginIdentifier: 'deploy',
    url: null,
    computer: {
      host: 'prod-box.example',
      port: 22,
      user: 'deploy',
      signIn: 'key',
      use: 'ask',
      hostKey: null
    }
  }
]

export const SAMPLE_DEPT: PelagoDepartmentRecord = {
  deptId: 'dept-eng',
  name: 'Engineering',
  kind: 'department',
  kindLabel: null,
  parentDeptId: null,
  headBotId: 'lead-1',
  linkedGroupId: null,
  autoSyncChannel: false,
  charter: 'Ship reliable product updates.',
  accentToken: 'primary',
  sortOrder: 0,
  modelPolicy: null,
  createdAt: 1,
  updatedAt: 1
}

export function makeSnapshotBot(
  id: string,
  name: string,
  agent: BotAgent,
  org?: Bot['org']
): Bot {
  return {
    id,
    name,
    hostId: LOCAL_EXECUTION_HOST_ID,
    folder: id,
    folderWorkspaceId: `fw-${id}`,
    agent,
    avatar: null,
    paused: false,
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    members: [],
    slack: null,
    linear: null,
    github: null,
    chatSessionId: `sess-${id}`,
    ...(org ? { org } : {}),
    createdAt: 1,
    updatedAt: 1
  }
}

export function makeSnapshotDelegation(
  overrides: Partial<PelagoDelegationRecord> = {}
): PelagoDelegationRecord {
  return {
    delegationId: 'D-20261231-001',
    batchId: null,
    expectedCount: null,
    parentDelegationId: null,
    issuerBotId: 'lead-1',
    issuerSessionId: 'sess-lead-1',
    assigneeBotId: 'member-1',
    assigneeSessionId: 'sess-del-1',
    title: 'Prepare Q4 summary',
    body: 'Summarize Q4 revenue and key highlights.',
    acceptanceCriteria: 'Include regional totals.',
    status: 'in_progress',
    notifyPolicy: 'each',
    grantScopes: [],
    depth: 1,
    revisionCount: 0,
    maxRevisions: 3,
    timeoutMs: 30 * 60_000,
    lastActivityAt: SNAPSHOT_NOW - 40 * 60_000,
    stallNotifiedAt: null,
    batchNotifiedAt: null,
    interimNotifiedRevision: null,
    autoCaptured: false,
    summary: 'Completed Q4 summary draft.',
    feedback: null,
    lastError: null,
    resultJson: null,
    routing: null,
    sharedFiles: undefined,
    sharedFilesCleanedAt: null,
    reviewWatch: null,
    waitingStartedAt: null,
    waitingPausedMs: 0,
    createdAt: SNAPSHOT_NOW - 50 * 60_000,
    updatedAt: SNAPSHOT_NOW - 20 * 60_000,
    settledAt: SNAPSHOT_NOW - 20 * 60_000,
    ...overrides
  }
}

export function makeSnapshotQuestion(
  overrides: Partial<PelagoDelegationQuestionRecord> = {}
): PelagoDelegationQuestionRecord {
  return {
    questionId: 'Q-20261231-001',
    direction: 'upward',
    sourceKind: 'delegation',
    delegationId: 'D-20261231-001',
    pipelineRunId: null,
    pipelineStepId: null,
    taskTitle: 'Prepare Q4 summary',
    askerBotId: 'member-1',
    askerSessionId: 'sess-del-1',
    questionText: 'Should we include APAC renewals in Q4 totals?',
    questionNorm: 'shouldweincludeapacrenewalsinq4totals',
    options: ['Include APAC', 'Exclude APAC'],
    readExternalContent: false,
    status: 'open',
    currentTargetBotId: 'lead-1',
    currentTargetSessionId: 'sess-lead-1',
    currentDelegationId: null,
    originOwnerSessionId: 'sess-chief-1',
    hopChain: [],
    targetAssignedAt: SNAPSHOT_NOW - 5 * 60_000,
    ownerNotifiedAt: null,
    answeredByBotId: null,
    answerText: null,
    answerReadExternalContent: false,
    answeredAt: null,
    answerDeliveredAt: null,
    closeReason: null,
    createdAt: SNAPSHOT_NOW - 5 * 60_000,
    updatedAt: SNAPSHOT_NOW - 5 * 60_000,
    ...overrides
  }
}

export function makeSnapshotProposals(member: Bot): {
  work: PelagoGovernanceProposalRecord
  notes: PelagoGovernanceProposalRecord
} {
  const work: PelagoGovernanceProposalRecord = {
    proposalId: 'P-20261231-001',
    action: 'exec.shell',
    actorBotId: member.id,
    actorBotName: member.name,
    authorizedByBotId: null,
    delegationId: null,
    targetId: 'npm test',
    summary: 'Run test suite',
    reason: null,
    payloadJson: JSON.stringify({ command: 'npm test', cwd: '/repo', purpose: 'Verify fix' }),
    status: 'pending',
    decisionNote: null,
    createdAt: SNAPSHOT_NOW,
    decidedAt: null
  }
  const notes: PelagoGovernanceProposalRecord = {
    ...work,
    proposalId: 'P-20261231-002',
    action: 'department.memory.set',
    payloadJson: JSON.stringify({
      name: 'Engineering',
      notes: [
        { text: 'Always verify totals against source CSV.', reason: 'Avoid mismatch' },
        { text: 'Keep release briefs concise.', reason: 'Owner preference' }
      ]
    })
  }
  return { work, notes }
}

export const SAMPLE_MESSAGE_ROW: MessageRow = {
  id: 'msg_snap_1',
  run_id: 'run_1',
  from_handle: 'orca_session_id:22222222-2222-4222-8222-222222222222',
  to_handle: 'orca_session_id:11111111-1111-4111-8111-111111111111',
  subject: 'Check totals',
  body: 'Can you confirm the Q4 total?',
  type: 'question',
  priority: 'normal',
  thread_id: null,
  payload: null,
  read: 0,
  sequence: 1,
  created_at: '2026-12-31T00:00:00.000Z',
  delivered_at: null,
  sender_pane_key: null,
  whole_offer_operation_id: null
}

export function makeSnapshotMemFs(files: Record<string, string>) {
  return {
    readText: async (target: string) => {
      for (const [suffix, content] of Object.entries(files)) {
        if (target.endsWith(suffix)) {
          return content
        }
      }
      return null
    }
  }
}

export function makeSnapshotSupervisorDepsFactory(
  allBots: readonly Bot[],
  baseDel: PelagoDelegationRecord,
  capturedStarts: string[],
  capturedSends: string[]
) {
  const baseStore = {
    listWaitingTasks: async () => [],
    listTasksAfter: async () => [],
    listTasksBefore: async () => [],
    listOrderNotes: async () => [],
    listOrderRoots: async () => [],
    createDelegation: async () => baseDel,
    getDelegation: async () => baseDel,
    updateDelegation: async (_id: string, patch: Partial<PelagoDelegationRecord>) => ({
      ...baseDel,
      ...patch
    }),
    touchDelegationActivity: async () => undefined,
    findActiveDelegationBySession: async () => null,
    listDelegations: async () => [],
    listBatchDelegations: async () => [],
    claimBatchNotification: async () => true,
    unclaimBatchNotification: async () => 1,
    claimBatchInterimNotifications: async (items: { delegationId: string }[]) =>
      items.map((i) => i.delegationId),
    unclaimBatchInterimNotifications: async () => 1,
    listPendingBatchInterimCandidates: async () => [],
    listPendingBatchScopes: async () => [],
    listIncompleteExpectedBatches: async () => [],
    listStallCandidates: async () => [],
    listSubmittedReviewCandidates: async () => [],
    listExpiredSharedFilesCandidates: async () => [],
    listUndeliveredAnsweredQuestions: async () => [],
    hasOpenChildDelegations: async () => false,
    hasOpenQuestionForDelegation: async () => false,
    hasOpenQuestionForSession: async () => false,
    hasPendingExpectedBatchChildren: async () => false,
    hasSweepableDelegations: async () => false,
    listDelegationQuestions: async () => []
  }
  return (
    storeOverrides: Record<string, unknown> = {},
    depOverrides: Partial<PelagoSupervisorDeps> = {}
  ): PelagoSupervisorDeps => ({
    store: () => ({ ...baseStore, ...storeOverrides }) as never,
    listBots: () => allBots,
    listDepartments: async () => [SAMPLE_DEPT],
    readPolicy: async () => ({ policy: 'balanced', defaultTimeoutMinutes: 30 }),
    startSubordinateSession: async (_bot, prompt) => {
      capturedStarts.push(prompt)
      return 'sess-started'
    },
    sendToBotSession: async (_bot, _sid, prompt) => {
      capturedSends.push(prompt)
      return 'sess-sent'
    },
    hasActiveWorkersForSession: () => false,
    emitEvent: async () => undefined,
    notifyChanged: () => undefined,
    now: () => SNAPSHOT_NOW,
    botsRoot: null,
    ...depOverrides
  })
}
