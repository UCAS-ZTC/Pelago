// Typed host-side service bridge contract for Pelago Direct's structured native collaboration tools.
import type { PelagoDelegationNotifyPolicy } from '../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoGovernancePolicy } from '../../shared/ztc-bots/pelago-org-schema'
import type { PelagoWebAccessPolicy } from '../../shared/ztc-bots/pelago-web-access-policy'
import type {
  PelagoModelSpecialty,
  PelagoRoutableTier
} from '../../shared/ztc-bots/pelago-model-registry-schema'
import type { PelagoVerificationVerdict } from '../../shared/ztc-bots/pelago-verified-artifact-contract'
import type { ZtcCardStatus } from '../../shared/ztc-cards/ztc-card-types'
import type { ManagerAnswer } from '../bots/pelago-org/pelago-approval-manager-answer'
import type { CompanyToolAsker } from '../bots/pelago-company-tools/pelago-company-tool-ask'
import type { PelagoDirectExecutionGovernanceBridge } from './pelago-direct-exec-governance'
import type { PelagoDirectA2aPrecheckResult } from './pelago-direct-collab-a2a-ops'
import type { PelagoPipelineRunControl } from '../bots/pelago-pipelines/pelago-pipeline-bot-auth'
import type { WorkflowDraftAnswer } from '../bots/pelago-pipelines/pelago-workflow-draft-answer'
import type { CreateCollabPipelineInput } from './pelago-direct-collab-pipeline-create-args'
import type { PelagoDirectExtraCollabServices } from './pelago-direct-collab-services-extra'

export type PelagoDirectCollabCaller = {
  sessionId: string
  initialBotId: string
}

export type PelagoDirectCollabMetricInput = {
  label: string
  value: string
  delta?: string
  trend?: 'up' | 'down' | 'flat'
}

export type PelagoDirectCollabServices = PelagoDirectExtraCollabServices & {
  readGovernancePolicy: () => Promise<PelagoGovernancePolicy>
  readWebAccessPolicy?: (bot?: { webAccessEnabled?: boolean } | null) => Promise<PelagoWebAccessPolicy>
  executionGovernance?: PelagoDirectExecutionGovernanceBridge
  notifyWorkspaceFileChanged?: (input: { sessionId: string; path: string; cwd?: string }) => void
  /** Whether this very turn acts for the owner; it waits until the chat holds the turn. */
  isOwnerActingTurn?: (sessionId: string, turnId: string) => Promise<boolean>
  isActiveIsolatedPipelineSession?: (sessionId: string) => boolean
  hasActivePipelineSession?: (sessionId: string) => boolean
  executeOwnerPipelineSlashCommand?: (input: {
    sessionId: string
    workspaceId: string | null
    rawText: string
    turnId?: string
    botToolsToken?: string
  }) => Promise<{ replyText: string; startedRunId?: string }>
  dispatchDelegation: (
    caller: PelagoDirectCollabCaller,
    input: {
      toBot: string
      title: string
      body: string
      acceptanceCriteria?: string
      batchId?: string
      expectedCount?: number
      parentDelegationId?: string
      notifyPolicy?: PelagoDelegationNotifyPolicy
      tier?: PelagoRoutableTier
      specialty?: PelagoModelSpecialty
      taskKind?: 'delegation_code' | 'delegation_general'
      timeoutMinutes?: number
      sharedFiles?: string[]
      readonlyAllowedFiles?: readonly string[]
    }
  ) => Promise<Record<string, unknown>>
  reportDelegation: (
    caller: PelagoDirectCollabCaller,
    input: {
      delegationId?: string
      summary: string
      deliverablePaths?: string[]
      checks?: string[]
      artifactIds?: string[]
    }
  ) => Promise<Record<string, unknown>>
  escalateDelegation: (
    caller: PelagoDirectCollabCaller,
    input: {
      delegationId?: string
      reason: string
      severity?: 'warn' | 'blocker'
    }
  ) => Promise<Record<string, unknown>>
  actOnDelegation: (
    caller: PelagoDirectCollabCaller,
    input: {
      delegationId?: string
      batchId?: string
      action: 'accept' | 'reject' | 'cancel'
      feedback?: string
      note?: string
    }
  ) => Promise<Record<string, unknown>>
  /** A manager answers an employee's request that waits for them. */
  decideApproval?: (
    caller: PelagoDirectCollabCaller,
    input: ManagerAnswer
  ) => Promise<Record<string, unknown>>
  listDelegations: (
    caller: PelagoDirectCollabCaller,
    input: {
      batchId?: string
      activeOnly?: boolean
      limit?: number
    }
  ) => Promise<Record<string, unknown>>
  sendTeammateMessage?: (
    caller: PelagoDirectCollabCaller,
    input: {
      toBot: string
      kind: 'question' | 'handoff'
      subject?: string
      body: string
      newChat?: boolean
    }
  ) => Promise<Record<string, unknown>>
  upsertDashboardCard: (
    caller: PelagoDirectCollabCaller,
    input: {
      cardId: string
      title: string
      subtitle?: string
      status?: ZtcCardStatus
      markdown?: string
      metrics?: PelagoDirectCollabMetricInput[]
      tags?: string[]
      shared?: boolean
      span?: 1 | 2
    }
  ) => Promise<Record<string, unknown>>
  listPipelines: (
    caller: PelagoDirectCollabCaller,
    input: { enabledOnly?: boolean; toolsOf?: string }
  ) => Promise<Record<string, unknown>>
  createPipeline?: (
    caller: PelagoDirectCollabCaller,
    input: CreateCollabPipelineInput
  ) => Promise<Record<string, unknown>>
  /** For a run this employee started themselves. */
  controlPipelineRun?: (
    caller: PelagoDirectCollabCaller,
    input: { runId: string; control: PelagoPipelineRunControl }
  ) => Promise<Record<string, unknown>>
  /** What the owner said about a waiting plan, in this chat. */
  answerWorkflowPlan?: (
    caller: PelagoDirectCollabCaller,
    input: { pipelineId: string; revision: number; answer: WorkflowDraftAnswer }
  ) => Promise<Record<string, unknown>>
  runPipeline: (
    caller: PelagoDirectCollabCaller,
    input: {
      pipelineId: string
      input?: Record<string, unknown>
      worktreeId?: string | null
    }
  ) => Promise<Record<string, unknown>>
  getPipelineRunStatus: (
    caller: PelagoDirectCollabCaller,
    input: {
      runId?: string
      pipelineId?: string
      limit?: number
      waitSeconds?: number
    }
  ) => Promise<Record<string, unknown>>
  readSharedMemory: (
    caller: PelagoDirectCollabCaller,
    input: {
      scope: 'company' | 'department'
      departmentId?: string
      query?: string
    }
  ) => Promise<Record<string, unknown>>
  writeSharedMemory: (
    caller: PelagoDirectCollabCaller,
    input: {
      scope: 'company' | 'department'
      mode?: 'append' | 'replace'
      text: string
      departmentId?: string
      reason?: string
      artifactId?: string
    }
  ) => Promise<Record<string, unknown>>
  /** Whether a chat app is connected that a file could go to. */
  hasChatApp?: () => Promise<boolean>
  sendImFile?: (
    caller: PelagoDirectCollabCaller,
    input: {
      path: string
      caption?: string
      channel?: 'feishu' | 'telegram'
      cwd: string
      allowedRoots?: readonly string[]
      readonlyAllowedFiles?: readonly string[]
      secrets?: readonly string[]
    }
  ) => Promise<Record<string, unknown>>
  /** Asks the owner, saves and tries the tool; answers what the employee reads. */
  addCompanyTool?: (
    caller: PelagoDirectCollabCaller,
    input: Pick<CompanyToolAsker, 'signal' | 'onNotice'> & { draft: unknown }
  ) => Promise<Record<string, unknown>>
  /** Single-call status overview for Chief of Staff and managers with subordinates. */
  getCompanyOverview?: (caller: PelagoDirectCollabCaller) => Promise<Record<string, unknown>>
  draftEmail?: (
    caller: PelagoDirectCollabCaller,
    input: {
      to: string[]
      cc?: string[]
      subject: string
      body: string
      inReplyTo?: string
      sourceEmailId?: string
      secrets?: readonly string[]
    }
  ) => Promise<Record<string, unknown>>
  listWorkspaces?: (
    caller: PelagoDirectCollabCaller,
    input: { kind?: 'all' | 'repo' | 'folder' }
  ) => Promise<Record<string, unknown>>
  startCodeTask?: (
    caller: PelagoDirectCollabCaller,
    input: {
      repo: string
      spec: string
      title?: string
      baseBranch?: string
      branchName?: string
    }
  ) => Promise<Record<string, unknown>>
  inspectCodeBranch?: (
    caller: PelagoDirectCollabCaller,
    input: {
      worktreeId?: string
      dispatchId?: string
      includeDiffPreview?: boolean
      maxDiffChars?: number
    }
  ) => Promise<Record<string, unknown>>
  inspectArtifacts?: (
    caller: PelagoDirectCollabCaller,
    input: {
      action: 'list' | 'get' | 'verify'
      artifactId?: string
      verdict?: PelagoVerificationVerdict
      limit?: number
      includeClaims?: boolean
    }
  ) => Promise<Record<string, unknown>>
  precheckA2aDelegate?: (input: {
    sessionId: string
    peerId: string
    skillId?: string
    prompt: string
    context?: Record<string, unknown>
    vaultSecrets?: readonly string[]
    skipRateLimitCheck?: boolean
  }) => Promise<PelagoDirectA2aPrecheckResult>
  listA2aPeers?: (
    caller: PelagoDirectCollabCaller,
    input: {
      refreshPeerId?: string
      interactionMode?: string
      secrets?: readonly string[]
    },
    signal?: AbortSignal
  ) => Promise<{ result: Record<string, unknown>; untrustedSourceLabel: string }>
  delegateA2a?: (
    caller: PelagoDirectCollabCaller,
    input: {
      peerId: string
      prompt: string
      skillId?: string
      context?: Record<string, unknown>
      timeoutSeconds?: number
      secrets?: readonly string[]
      expectedToctouAnchor?: string | null
    },
    signal?: AbortSignal
  ) => Promise<{ result: Record<string, unknown>; untrustedSourceLabel: string }>
  inspectSubordinate?: (
    caller: PelagoDirectCollabCaller,
    input: {
      bot: string
      includeMemory?: boolean
      includeSkills?: boolean
      skillName?: string
      topicName?: string
    }
  ) => Promise<Record<string, unknown>>
  writeSubordinate?: (
    caller: PelagoDirectCollabCaller,
    input: {
      bot: string
      target: 'soul' | 'description' | 'private_memory' | 'private_skill'
      mode?: 'replace' | 'append'
      content: string
      topic?: string
      skill?: string
      reason?: string
      dryRun?: boolean
      expectedBaseSha256?: string
    }
  ) => Promise<Record<string, unknown>>
  getGovernanceMatrix?: (
    caller: PelagoDirectCollabCaller,
    input: { bot?: string }
  ) => Promise<Record<string, unknown>>
}
