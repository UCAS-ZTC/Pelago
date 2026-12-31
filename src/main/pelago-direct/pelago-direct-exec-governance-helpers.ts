// Shared types and runtime resolution helpers for Pelago Direct execution governance bridge.
import { execFile } from 'node:child_process'
import { realpath } from 'node:fs/promises'
import { resolve } from 'node:path'
import { promisify } from 'node:util'
import { parseWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import type { PelagoExecFileBeforeSnapshot, PelagoExecGitBeforeSnapshot } from '../../shared/ztc-bots/pelago-governance-contract'
import type { PelagoGovernancePolicy } from '../../shared/ztc-bots/pelago-org-schema'
import { botOfSession } from '../bots/bot-session-tabs'
import type { RecoveredPreFileState } from '../bots/pelago-org/pelago-exec-snapshot-blobs'
import type { EmployeeFileUndoInput, EmployeeFileUndoResult } from '../bots/pelago-org/pelago-employee-file-undo-types'
import type {
  OwnerSaidSoApproval,
  OwnerSaidSoCheckInput,
  OwnerVerifiedMessage
} from '../bots/pelago-org/pelago-owner-said-so'
import type {
  SharedFileOverwriteDecision,
  SharedFileWriteInspectInput
} from '../bots/pelago-org/pelago-shared-file-overwrite-policy'
import { pelagoCompanyExportsDir } from '../bots/pelago-shared-deliverables'
import type { WorkflowCallApproval } from '../bots/pelago-pipelines/pelago-workflow-tool-approval'
import { pelagoPipelineSnapshotsRoot } from '../bots/pelago-pipelines/pelago-pipeline-folder-snapshot'
import { isDescendantOrEqual } from '../filesystem/local-file-io/filesystem-path-containment'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { windowsFsPath } from '../wsl/filesystem/wsl-unc-drive-fs-path'
import type {
  ExecutionApprovalRequestInput,
  ExecutionApprovalRequestResult
} from './pelago-direct-exec-approval-request'
import type { MatterScope } from './pelago-direct-matter-scope'
import type { PelagoDirectMcpToolMeta } from './pelago-direct-mcp-schema'
import {
  boundWithTruncationMarker,
  mergeGovernanceSecrets,
  noUndoReason,
  scrubGovernanceAuditValue
} from './pelago-direct-exec-governance-audit-utils'
import type { StandingPermissionApproval } from './pelago-direct-standing-approval'
import type { WorkflowTestsQuestion } from './pelago-direct-workflow-tests'

export {
  boundWithTruncationMarker,
  mergeGovernanceSecrets,
  noUndoReason,
  scrubGovernanceAuditValue
}

const execFileAsync = promisify(execFile)

export function employeeNameOf(
  runtime: OrcaRuntimeService,
  botId: string | null | undefined
): string | null {
  return (botId && runtime.bots.list().find((bot) => bot.id === botId)?.name) || null
}

/** The manager who approved it, for the audit record; null when the owner did or nobody was asked. */
export async function approvingManagerOf(
  runtime: OrcaRuntimeService,
  approvedProposalId: string | undefined
): Promise<string | null> {
  if (!approvedProposalId) {
    return null
  }
  try {
    return (await runtime.pelagoOrg.getProposal(approvedProposalId))?.approverBotId ?? null
  } catch {
    return null
  }
}

export type PelagoDirectExecutionGovernanceBridge = {
  requestApproval: (input: ExecutionApprovalRequestInput) => Promise<ExecutionApprovalRequestResult>

  /** True when host records prove `targetSessionId` is this employee's own session or same-matter sub-agent. */
  canReadOwnAgentSession?: (input: {
    callerSessionId: string
    callerBotId?: string
    targetSessionId: string
  }) => boolean

  /** The owner's earlier approval of this whole matter, when it covers the request. */
  approvedMatterProposalId?: (input: {
    sessionId: string
    matterScope: MatterScope
    governancePolicy: PelagoGovernancePolicy
  }) => Promise<string | null>

  /** The confirmed plan of the workflow this chat is a step of, when it covers exactly this call. */
  workflowApprovalOf?: (input: {
    sessionId: string
    matterKey: string
    readOnlyHint: boolean
    governancePolicy: PelagoGovernancePolicy
  }) => Promise<WorkflowCallApproval | null>

  /** A persistent standing permission granted by the owner that covers this call. */
  standingPermissionOf?: (input: {
    sessionId: string
    botId?: string
    turnId?: string
    actsForOwner: boolean
    matterScope: MatterScope
    mcpMeta?: PelagoDirectMcpToolMeta
    governancePolicy: PelagoGovernancePolicy
  }) => Promise<StandingPermissionApproval | null>

  /** Checks whether the owner's verified words for this matter already approved this boundary action. */
  ownerSaidSoOf?: (input: OwnerSaidSoCheckInput) => Promise<OwnerSaidSoApproval | null>

  capturePreFileSnapshot: (input: {
    absPath: string
    displayPath: string
    isExternalSharedMutation: boolean
    isExternalOwnerPlace?: boolean
    isBotHomeSession: boolean
    worktreeId?: string | null
    readOnlyHashOnly?: boolean
  }) => Promise<PelagoExecFileBeforeSnapshot | null>

  captureRecoveredFileSnapshot?: (input: {
    absPath: string
    displayPath: string
    isExternalSharedMutation: boolean
    isExternalOwnerPlace?: boolean
    isBotHomeSession: boolean
    worktreeId?: string | null
    recovered: RecoveredPreFileState
  }) => Promise<PelagoExecFileBeforeSnapshot | null>

  recordFileAudit: (input: {
    sessionId: string
    turnId?: string
    callId?: string
    movePeerPath?: string
    botId?: string
    action: 'exec.file_write' | 'exec.file_delete'
    op: 'create' | 'overwrite' | 'edit' | 'delete'
    /** It changed while a command ran; whether that command did it is not known. */
    isObserved?: boolean
    absPath: string
    displayPath: string
    before: PelagoExecFileBeforeSnapshot | null
    diffPreview?: string
    approvedProposalId?: string
    standingPermission?: StandingPermissionApproval
    ownerSaidSo?: OwnerSaidSoApproval
    extraSecrets?: readonly string[]
  }) => Promise<void>

  undoFileChange?: (input: EmployeeFileUndoInput) => Promise<EmployeeFileUndoResult>

  capturePreGitCommit: (input: {
    command: string
    worktreeId?: string | null
    cwd?: string
  }) => Promise<PelagoExecGitBeforeSnapshot | null>

  recordGitCommitAudit: (input: {
    sessionId: string
    botId?: string
    before: PelagoExecGitBeforeSnapshot
    command: string
    approvedProposalId?: string
    standingPermission?: StandingPermissionApproval
    ownerSaidSo?: OwnerSaidSoApproval
    extraSecrets?: readonly string[]
  }) => Promise<boolean>

  recordIrreversibleAudit: (input: {
    sessionId: string
    botId?: string
    action:
      | 'exec.shell' | 'exec.mcp_tool' | 'exec.web_access' | 'exec.vault_proxy'
      | 'exec.server' | 'exec.browser_action' | 'exec.a2a_invoke'
    targetId: string
    summary: string
    details: Record<string, unknown>
    approvedProposalId?: string
    standingPermission?: StandingPermissionApproval
    ownerSaidSo?: OwnerSaidSoApproval
    extraSecrets?: readonly string[]
  }) => Promise<void>

  isBotActive?: (botId: string) => boolean

  /** Whether this chat is a step of a workflow that runs the project's tests itself (see mayRunWorkflowTests). */
  mayRunWorkflowTests?: (question: WorkflowTestsQuestion) => Promise<boolean>

  /** Chat-approved read-only external folders/files persisted on approved proposals for `sessionId`. */
  approvedExternalReadPlaces?: (sessionId: string) => Promise<{ dirs: string[]; files: string[] }>

  /** Chat-approved writable external folders/files persisted on approved proposals for `sessionId`. */
  approvedExternalWritePlaces?: (sessionId: string) => Promise<{ dirs: string[]; files: string[] }>

  /** Evaluates whether a whole-file creation tool may write into a shared folder without clobbering another employee's file. */
  inspectSharedFileWrite?: (
    input: SharedFileWriteInspectInput
  ) => Promise<SharedFileOverwriteDecision>

  /** Optional verified owner-message reader override used when checking explicit overwrite instructions. */
  readVerifiedOwnerMessages?: (
    sessionId: string,
    turnId?: string
  ) => Promise<OwnerVerifiedMessage[]>
}

export function resolveGovernanceActorInfo(
  runtime: OrcaRuntimeService,
  sessionId: string,
  botId?: string
): { botId: string; botName: string } {
  const byId =
    botId && runtime.bots.enabled()
      ? (runtime.bots.list().find((b) => b.id === botId) ?? null)
      : null
  const bySession = !byId && runtime.bots.enabled() ? botOfSession(runtime.bots, sessionId) : null
  const bot = byId ?? bySession
  return {
    botId: bot?.id ?? botId ?? '__bot__',
    botName: bot?.name ?? 'AI Employee'
  }
}

export async function resolveActiveGovernanceDelegationId(runtime: OrcaRuntimeService, sessionId: string): Promise<string | null> {
  try { return (await runtime.pelagoOrg.findActiveDelegationForSession(sessionId))?.delegationId ?? null } catch { return null }
}

export async function classifyExecutionFileZoneKind(
  runtime: OrcaRuntimeService,
  input: {
    absPath: string
    isExternalSharedMutation: boolean
    isExternalOwnerPlace?: boolean
    isBotHomeSession: boolean
    worktreeId?: string | null
  }
): Promise<{
  zoneKind: PelagoExecFileBeforeSnapshot['zoneKind']
  worktreeId: string | null
  isMainWorktree: boolean
}> {
  const norm = resolve(windowsFsPath(input.absPath))
  const exportsDir = resolve(windowsFsPath(pelagoCompanyExportsDir()))
  if (isDescendantOrEqual(norm, exportsDir)) {
    return { zoneKind: 'company_exports', worktreeId: null, isMainWorktree: false }
  }
  const snapshotsRoot = await realpath(windowsFsPath(pelagoPipelineSnapshotsRoot())).catch(() =>
    resolve(windowsFsPath(pelagoPipelineSnapshotsRoot()))
  )
  if (isDescendantOrEqual(norm, resolve(snapshotsRoot))) {
    return { zoneKind: 'worktree', worktreeId: null, isMainWorktree: false }
  }
  if (input.isExternalOwnerPlace) {
    return { zoneKind: 'owner_named_place', worktreeId: null, isMainWorktree: false }
  }
  if (input.isExternalSharedMutation) {
    return { zoneKind: 'shared_deliverable', worktreeId: null, isMainWorktree: false }
  }
  if (input.isBotHomeSession) {
    return { zoneKind: 'bot_workspace', worktreeId: null, isMainWorktree: false }
  }
  if (input.worktreeId?.trim()) {
    const parsed = parseWorkspaceKey(input.worktreeId.trim())
    if (parsed?.type === 'folder') {
      return { zoneKind: 'bot_workspace', worktreeId: null, isMainWorktree: true }
    }
    const bareId = parsed?.type === 'worktree' ? parsed.worktreeId : input.worktreeId.trim()
    const wt = await runtime.showManagedWorktree(`id:${bareId}`).catch(() => null)
    if (wt) {
      return {
        zoneKind: 'worktree',
        worktreeId: wt.id,
        isMainWorktree: wt.isMainWorktree === true
      }
    }
    return { zoneKind: 'worktree', worktreeId: bareId, isMainWorktree: false }
  }
  return { zoneKind: 'bot_workspace', worktreeId: null, isMainWorktree: false }
}

export async function verifyGitCommitCwdMatchesWorktree(
  worktreePath: string,
  cwd?: string
): Promise<boolean> {
  const trimmedCwd = cwd?.trim() ?? ''
  if (!trimmedCwd || trimmedCwd === '.' || trimmedCwd === './') {
    return true
  }
  if (
    trimmedCwd.startsWith('/') ||
    trimmedCwd.startsWith('\\') ||
    /^[A-Za-z]:/.test(trimmedCwd) ||
    /(?:^|[\\/])\.\.(?:$|[\\/])/.test(trimmedCwd)
  ) {
    return false
  }
  const anchorReal = await realpath(windowsFsPath(worktreePath)).catch(() => null)
  const subReal = await realpath(windowsFsPath(resolve(worktreePath, trimmedCwd))).catch(() => null)
  if (!anchorReal || !subReal || !isDescendantOrEqual(subReal, anchorReal)) {
    return false
  }
  const topOut = await execFileAsync('git', ['rev-parse', '--show-toplevel'], {
    cwd: windowsFsPath(subReal),
    timeout: 3_000,
    windowsHide: true
  }).catch(() => null)
  const topReal = topOut?.stdout.trim()
    ? await realpath(windowsFsPath(topOut.stdout.trim())).catch(() => null)
    : null
  return (
    topReal !== null &&
    (process.platform === 'win32'
      ? topReal.toLowerCase() === anchorReal.toLowerCase()
      : topReal === anchorReal)
  )
}
