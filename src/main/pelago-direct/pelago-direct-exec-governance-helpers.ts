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
import { scrubDirectToolText } from './pelago-direct-output-sanitizer'
import type { StandingPermissionApproval } from './pelago-direct-standing-approval'
import type { WorkflowTestsQuestion } from './pelago-direct-workflow-tests'

const execFileAsync = promisify(execFile)

export function boundWithTruncationMarker(text: string, maxLen: number): string {
  if (text.length <= maxLen) {
    return text
  }
  const omittedBytes = Buffer.byteLength(text.slice(maxLen), 'utf8')
  return `${text.slice(0, maxLen)}\n[TRUNCATED: +${omittedBytes} bytes omitted — inspect full request on Desktop]`
}

export function mergeGovernanceSecrets(
  vaultSecrets: readonly string[],
  extraSecrets?: readonly string[]
): readonly string[] {
  return [...new Set([...vaultSecrets, ...(extraSecrets ?? [])])]
}

const NO_UNDO_REASONS: Readonly<Record<string, string>> = {
  main_worktree: 'Main worktree change (irreversible)',
  not_seen_before: 'Changed without asking first (irreversible)',
  outside_workspace: 'Changed outside the employee folder (irreversible)',
  diff_mismatch: 'Diff did not match the live file (irreversible)',
  not_text: 'Non-text file changed without asking first (irreversible)',
  blob_write_failed: 'Backup snapshot could not be saved (irreversible)'
}

/** Why a file change in the record has no undo; null when it has one. */
export function noUndoReason(before: PelagoExecFileBeforeSnapshot | null): string | null {
  const mapped = before?.snapshotOmittedReason ? NO_UNDO_REASONS[before.snapshotOmittedReason] : undefined
  if (mapped) {
    return mapped
  }
  return before?.irreversible ? 'Snapshot exceeded 2 MB limit (irreversible)' : null
}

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

  capturePreFileSnapshot: (input: {
    absPath: string
    displayPath: string
    isExternalSharedMutation: boolean
    isBotHomeSession: boolean
    worktreeId?: string | null
    readOnlyHashOnly?: boolean
  }) => Promise<PelagoExecFileBeforeSnapshot | null>

  captureRecoveredFileSnapshot?: (input: {
    absPath: string
    displayPath: string
    isExternalSharedMutation: boolean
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
    absPath: string
    displayPath: string
    before: PelagoExecFileBeforeSnapshot | null
    diffPreview?: string
    approvedProposalId?: string
    standingPermission?: StandingPermissionApproval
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
    extraSecrets?: readonly string[]
  }) => Promise<void>

  isBotActive?: (botId: string) => boolean

  /** Whether this chat is a step of a workflow that runs the project's tests itself (see mayRunWorkflowTests). */
  mayRunWorkflowTests?: (question: WorkflowTestsQuestion) => Promise<boolean>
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

export function scrubGovernanceAuditValue(
  value: unknown,
  secrets: readonly string[],
  depth = 0
): unknown {
  if (depth > 4) {
    return undefined
  }
  if (typeof value === 'string') {
    return scrubDirectToolText(value, secrets).slice(0, 600)
  }
  if (Array.isArray(value)) {
    return value.slice(0, 60).map((item) => scrubGovernanceAuditValue(item, secrets, depth + 1))
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = scrubGovernanceAuditValue(v, secrets, depth + 1)
    }
    return out
  }
  return value
}
