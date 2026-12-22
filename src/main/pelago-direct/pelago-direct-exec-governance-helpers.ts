// Shared types and runtime resolution helpers for Pelago Direct execution governance bridge.
import { resolve } from 'node:path'
import { parseWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import type {
  PelagoExecFileBeforeSnapshot,
  PelagoExecGitBeforeSnapshot,
  PelagoExecutionGovernanceAction
} from '../../shared/ztc-bots/pelago-governance-contract'
import type { PelagoGovernancePolicy } from '../../shared/ztc-bots/pelago-org-schema'
import { botOfSession } from '../bots/bot-session-tabs'
import type { ExecutionApprovalDecision } from '../bots/pelago-org/pelago-exec-approval-registry'
import { pelagoCompanyExportsDir } from '../bots/pelago-shared-deliverables'
import { isDescendantOrEqual } from '../filesystem/local-file-io/filesystem-path-containment'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { windowsFsPath } from '../wsl/filesystem/wsl-unc-drive-fs-path'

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
  if (!extraSecrets || extraSecrets.length === 0) {
    return vaultSecrets
  }
  return [...new Set([...vaultSecrets, ...extraSecrets])]
}

export type PelagoDirectExecutionGovernanceBridge = {
  requestApproval: (input: {
    sessionId: string
    botId?: string
    action: PelagoExecutionGovernanceAction
    toolName: string
    targetId: string
    summary: string
    impactSummary: string
    irreversible: boolean
    targetPath?: string
    displayPath?: string
    command?: string
    cwd?: string
    mcpServer?: string
    mcpTool?: string
    url?: string
    query?: string
    domain?: string
    vaultEntryId?: string
    vaultEntryLabel?: string
    httpMethod?: string
    argsPreview: string
    diffPreview?: string
    fingerprint: string
    priorSha256?: string | null
    governancePolicy: PelagoGovernancePolicy
    extraSecrets?: readonly string[]
    signal?: AbortSignal
  }) => Promise<ExecutionApprovalDecision & { proposalId?: string }>

  capturePreFileSnapshot: (input: {
    absPath: string
    displayPath: string
    isExternalSharedMutation: boolean
    isBotHomeSession: boolean
    worktreeId?: string | null
    readOnlyHashOnly?: boolean
  }) => Promise<PelagoExecFileBeforeSnapshot | null>

  recordFileAudit: (input: {
    sessionId: string
    botId?: string
    action: 'exec.file_write' | 'exec.file_delete'
    op: 'create' | 'overwrite' | 'edit' | 'delete'
    absPath: string
    displayPath: string
    before: PelagoExecFileBeforeSnapshot | null
    diffPreview?: string
    approvedProposalId?: string
    extraSecrets?: readonly string[]
  }) => Promise<void>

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
    extraSecrets?: readonly string[]
  }) => Promise<boolean>

  recordIrreversibleAudit: (input: {
    sessionId: string
    botId?: string
    action: 'exec.shell' | 'exec.mcp_tool' | 'exec.web_access' | 'exec.vault_proxy'
    targetId: string
    summary: string
    details: Record<string, unknown>
    approvedProposalId?: string
    extraSecrets?: readonly string[]
  }) => Promise<void>

  isBotActive?: (botId: string) => boolean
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

export async function resolveActiveGovernanceDelegationId(
  runtime: OrcaRuntimeService,
  sessionId: string
): Promise<string | null> {
  try {
    const hit = await runtime.pelagoOrg.findActiveDelegationForSession(sessionId)
    return hit?.delegationId ?? null
  } catch {
    return null
  }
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
