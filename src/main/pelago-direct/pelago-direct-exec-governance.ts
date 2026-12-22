// Host runtime bridge connecting Pelago Direct execution tools to Company Governance proposals, snapshots & audit logs.
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { parseWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import type {
  PelagoExecFileBeforeSnapshot,
  PelagoExecGitBeforeSnapshot,
  PelagoExecProposalPayload,
  PelagoExecutionGovernanceAction
} from '../../shared/ztc-bots/pelago-governance-contract'
import type { PelagoGovernancePolicy } from '../../shared/ztc-bots/pelago-org-schema'
import { isDescendantOrEqual } from '../filesystem/local-file-io/filesystem-path-containment'
import {
  registerExecutionApprovalWaiter,
  type ExecutionApprovalDecision
} from '../bots/pelago-org/pelago-exec-approval-registry'
import {
  capturePostGitCommitAnchor,
  capturePreGitCommitAnchor,
  isGitCommitShellCommand
} from '../bots/pelago-org/pelago-exec-git-rollback'
import {
  capturePostMutationFileState,
  capturePreMutationFileSnapshot
} from '../bots/pelago-org/pelago-exec-snapshot-store'
import { botOfSession } from '../bots/bot-session-tabs'
import { pelagoCompanyExportsDir } from '../bots/pelago-shared-deliverables'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { windowsFsPath } from '../wsl/filesystem/wsl-unc-drive-fs-path'
import { collectActiveModelFabricVaultSecrets } from './pelago-direct-model-catalog'
import { scrubDirectToolText } from './pelago-direct-output-sanitizer'

function boundWithTruncationMarker(text: string, maxLen: number): string {
  if (text.length <= maxLen) {
    return text
  }
  const omittedBytes = Buffer.byteLength(text.slice(maxLen), 'utf8')
  return `${text.slice(0, maxLen)}\n[TRUNCATED: +${omittedBytes} bytes omitted — inspect full request on Desktop]`
}

function mergeSecrets(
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
    action: 'exec.shell' | 'exec.mcp_tool'
    targetId: string
    summary: string
    details: Record<string, unknown>
    approvedProposalId?: string
    extraSecrets?: readonly string[]
  }) => Promise<void>

  isBotActive?: (botId: string) => boolean
}

function resolveActorInfo(
  runtime: OrcaRuntimeService,
  sessionId: string,
  botId?: string
): { botId: string; botName: string } {
  const byId =
    botId && runtime.bots.enabled()
      ? runtime.bots.list().find((b) => b.id === botId) ?? null
      : null
  const bySession = !byId && runtime.bots.enabled() ? botOfSession(runtime.bots, sessionId) : null
  const bot = byId ?? bySession
  return {
    botId: bot?.id ?? botId ?? '__bot__',
    botName: bot?.name ?? 'AI Employee'
  }
}

async function resolveActiveDelegationId(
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

async function classifyFileZoneKind(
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

/** Creates the execution-layer governance bridge bound to `runtime`. */
export function createPelagoDirectExecutionGovernanceBridge(
  runtime: OrcaRuntimeService
): PelagoDirectExecutionGovernanceBridge {
  return {
    isBotActive: (botId) => {
      if (!runtime.bots.enabled()) {
        return false
      }
      const bot = runtime.bots.list().find((entry) => entry.id === botId)
      return Boolean(bot && !bot.paused)
    },

    requestApproval: async (input) => {
      if (input.signal?.aborted) {
        return { approved: false, interrupted: true, note: 'Session ended before approval.' }
      }
      const actor = resolveActorInfo(runtime, input.sessionId, input.botId)
      const [delegationId, vaultSecrets] = await Promise.all([
        resolveActiveDelegationId(runtime, input.sessionId),
        collectActiveModelFabricVaultSecrets().catch(() => [])
      ])
      if (input.signal?.aborted) {
        return { approved: false, interrupted: true, note: 'Session ended before approval.' }
      }
      const secrets = mergeSecrets(vaultSecrets, input.extraSecrets)
      const scrubLine = (s: string, maxLen: number) => scrubDirectToolText(s, secrets).slice(0, maxLen)
      const scrubBounded = (s: string, maxLen: number) =>
        boundWithTruncationMarker(scrubDirectToolText(s, secrets), maxLen)
      const proposalId = `P-${randomUUID().slice(0, 8)}`
      const payload: PelagoExecProposalPayload = {
        kind: 'exec_approval',
        action: input.action,
        toolName: input.toolName,
        sessionId: input.sessionId,
        ...(input.targetPath ? { targetPath: scrubLine(input.targetPath, 500) } : {}),
        ...(input.displayPath ? { displayPath: scrubLine(input.displayPath, 260) } : {}),
        ...(input.command ? { command: scrubBounded(input.command, 1200) } : {}),
        ...(input.cwd ? { cwd: scrubLine(input.cwd, 260) } : {}),
        ...(input.mcpServer ? { mcpServer: scrubLine(input.mcpServer, 80) } : {}),
        ...(input.mcpTool ? { mcpTool: scrubLine(input.mcpTool, 120) } : {}),
        argsPreview: scrubBounded(input.argsPreview, 1200),
        ...(input.diffPreview ? { diffPreview: scrubBounded(input.diffPreview, 2400) } : {}),
        irreversible: input.irreversible,
        impactSummary: scrubLine(input.impactSummary, 400),
        fingerprint: input.fingerprint,
        ...(input.priorSha256 !== undefined ? { priorSha256: input.priorSha256 } : {}),
        governancePolicy: input.governancePolicy
      }

      // Register waiter SYNCHRONOUSLY BEFORE inserting into SQLite so an immediate decide/reject never deadlocks.
      const waiter = registerExecutionApprovalWaiter({
        proposalId,
        sessionId: input.sessionId,
        botId: actor.botId,
        delegationId,
        action: input.action,
        fingerprint: input.fingerprint,
        signal: input.signal
      })

      try {
        await runtime.pelagoOrg.createProposal({
          proposalId,
          actorBotId: actor.botId,
          actorBotName: actor.botName,
          delegationId,
          action: input.action,
          targetId: scrubLine(input.targetId, 180),
          summary: scrubLine(input.summary, 240),
          reason: scrubLine(input.impactSummary, 300),
          payloadJson: JSON.stringify(payload)
        })
      } catch (err) {
        waiter.cancel()
        throw err
      }

      const decision = await waiter.promise
      if (decision.interrupted) {
        const closed = await runtime.pelagoOrg
          .decideProposal(
            proposalId,
            'rejected',
            decision.note ?? 'Session ended before approval.',
            { silent: true }
          )
          .catch(() => null)
        if (closed) {
          runtime.pelagoOrg.notifyProposalDecided(closed)
        }
      }
      return { ...decision, proposalId }
    },

    capturePreFileSnapshot: async (input) => {
      try {
        const zone = await classifyFileZoneKind(runtime, input)
        return await capturePreMutationFileSnapshot({
          absPath: input.absPath,
          displayPath: input.displayPath,
          zoneKind: zone.zoneKind,
          worktreeId: zone.worktreeId,
          isMainWorktree: zone.isMainWorktree,
          readOnlyHashOnly: input.readOnlyHashOnly
        })
      } catch {
        return null
      }
    },

    recordFileAudit: async (input) => {
      try {
        const actor = resolveActorInfo(runtime, input.sessionId, input.botId)
        const [delegationId, vaultSecrets] = await Promise.all([
          resolveActiveDelegationId(runtime, input.sessionId),
          collectActiveModelFabricVaultSecrets().catch(() => [])
        ])
        const secrets = mergeSecrets(vaultSecrets, input.extraSecrets)
        const zoneKind = input.before?.zoneKind ?? 'bot_workspace'
        const after = await capturePostMutationFileState({
          absPath: input.absPath,
          displayPath: input.displayPath,
          zoneKind,
          worktreeId: input.before?.worktreeId ?? null,
          op: input.op,
          ...(input.diffPreview
            ? { diffPreview: scrubDirectToolText(input.diffPreview, secrets).slice(0, 2000) }
            : {})
        })
        const prefix = input.approvedProposalId ? `[Approved ${input.approvedProposalId}] ` : ''
        const verb =
          input.op === 'delete' ? 'Deleted' : input.op === 'create' ? 'Created' : 'Updated'
        const safePath = scrubDirectToolText(input.displayPath, secrets).slice(0, 180)
        await runtime.pelagoOrg.recordAudit({
          actorKind: 'bot',
          actorBotId: actor.botId,
          actorBotName: actor.botName,
          delegationId,
          action: input.action,
          targetId: safePath,
          summary: `${prefix}${verb} ${safePath}`,
          reason:
            input.before?.snapshotOmittedReason === 'main_worktree'
              ? 'Main worktree change (irreversible)'
              : input.before?.irreversible
                ? 'Snapshot exceeded 2 MB limit (irreversible)'
                : null,
          beforeJson: input.before ? JSON.stringify(input.before) : null,
          afterJson: JSON.stringify(after)
        })
      } catch {
        // Non-fatal audit logging must never break tool output.
      }
    },

    capturePreGitCommit: async ({ command, worktreeId, cwd }) => {
      const trimmedCwd = cwd?.trim() ?? ''
      if (trimmedCwd && trimmedCwd !== '.' && trimmedCwd !== './') {
        return null
      }
      if (!worktreeId || !isGitCommitShellCommand(command)) {
        return null
      }
      return capturePreGitCommitAnchor(runtime, worktreeId).catch(() => null)
    },

    recordGitCommitAudit: async (input) => {
      try {
        const after = await capturePostGitCommitAnchor(input.before, input.command)
        if (!after) {
          return false
        }
        const actor = resolveActorInfo(runtime, input.sessionId, input.botId)
        const [delegationId, vaultSecrets] = await Promise.all([
          resolveActiveDelegationId(runtime, input.sessionId),
          collectActiveModelFabricVaultSecrets().catch(() => [])
        ])
        const secrets = mergeSecrets(vaultSecrets, input.extraSecrets)
        const prefix = input.approvedProposalId ? `[Approved ${input.approvedProposalId}] ` : ''
        const safeSubject = scrubDirectToolText(after.commitSubject, secrets).slice(0, 140)
        const safeCommand = after.command
          ? scrubDirectToolText(after.command, secrets).slice(0, 240)
          : undefined
        await runtime.pelagoOrg.recordAudit({
          actorKind: 'bot',
          actorBotId: actor.botId,
          actorBotName: actor.botName,
          delegationId,
          action: 'exec.git_commit',
          targetId: `${input.before.branch}@${after.afterHeadOid.slice(0, 7)}`,
          summary: `${prefix}Committed on ${input.before.branch}: ${safeSubject}`,
          reason: null,
          beforeJson: JSON.stringify(input.before),
          afterJson: JSON.stringify({
            ...after,
            commitSubject: safeSubject,
            ...(safeCommand ? { command: safeCommand } : {})
          })
        })
        return true
      } catch {
        return false
      }
    },

    recordIrreversibleAudit: async (input) => {
      try {
        const actor = resolveActorInfo(runtime, input.sessionId, input.botId)
        const [delegationId, vaultSecrets] = await Promise.all([
          resolveActiveDelegationId(runtime, input.sessionId),
          collectActiveModelFabricVaultSecrets().catch(() => [])
        ])
        const secrets = mergeSecrets(vaultSecrets, input.extraSecrets)
        const prefix = input.approvedProposalId ? `[Approved ${input.approvedProposalId}] ` : ''
        const safeDetails: Record<string, unknown> = { irreversible: true }
        for (const [k, v] of Object.entries(input.details)) {
          safeDetails[k] = typeof v === 'string' ? scrubDirectToolText(v, secrets).slice(0, 600) : v
        }
        await runtime.pelagoOrg.recordAudit({
          actorKind: 'bot',
          actorBotId: actor.botId,
          actorBotName: actor.botName,
          delegationId,
          action: input.action,
          targetId: scrubDirectToolText(input.targetId, secrets).slice(0, 180),
          summary: `${prefix}${scrubDirectToolText(input.summary, secrets).slice(0, 200)}`,
          reason: 'Irreversible external execution action',
          beforeJson: null,
          afterJson: JSON.stringify(safeDetails)
        })
      } catch {
        // Non-fatal audit logging.
      }
    }
  }
}
