// Host runtime bridge connecting Pelago Direct execution tools to Company Governance proposals, snapshots & audit logs.
import {
  findMatterGrant,
  resolveApprovalMatter
} from '../bots/pelago-org/pelago-matter-approval-grants'
import {
  capturePostGitCommitAnchor,
  capturePreGitCommitAnchor,
  isGitCommitShellCommand
} from '../bots/pelago-org/pelago-exec-git-rollback'
import {
  capturePostMutationFileState,
  capturePreMutationFileSnapshot
} from '../bots/pelago-org/pelago-exec-snapshot-store'
import { workflowApprovalOfCall } from '../bots/pelago-pipelines/pelago-workflow-tool-approval'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { requestExecutionApprovalOnHost } from './pelago-direct-exec-approval-request'
import {
  approvingManagerOf,
  classifyExecutionFileZoneKind,
  mergeGovernanceSecrets,
  noUndoReason,
  resolveActiveGovernanceDelegationId,
  resolveGovernanceActorInfo,
  scrubGovernanceAuditValue,
  verifyGitCommitCwdMatchesWorktree,
  type PelagoDirectExecutionGovernanceBridge
} from './pelago-direct-exec-governance-helpers'
import { collectActiveModelFabricVaultSecrets } from './pelago-direct-model-catalog'
import { scrubDirectToolText } from './pelago-direct-output-sanitizer'
import { canEmployeeReadAgentSession } from './pelago-direct-own-agent-read'

export type { PelagoDirectExecutionGovernanceBridge } from './pelago-direct-exec-governance-helpers'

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

    approvedMatterProposalId: async ({ sessionId, matterScope, governancePolicy }) => {
      const found = await resolveApprovalMatter(runtime, sessionId)
      return found && findMatterGrant({ ...found, scopeKey: matterScope.key, governancePolicy })
    },

    workflowApprovalOf: (input) => workflowApprovalOfCall(runtime, input),

    canReadOwnAgentSession: (input) => canEmployeeReadAgentSession(runtime, input),

    requestApproval: (input) => requestExecutionApprovalOnHost(runtime, input),

    capturePreFileSnapshot: async (input) => {
      try {
        const zone = await classifyExecutionFileZoneKind(runtime, input)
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
        const actor = resolveGovernanceActorInfo(runtime, input.sessionId, input.botId)
        const [delegationId, vaultSecrets] = await Promise.all([
          resolveActiveGovernanceDelegationId(runtime, input.sessionId),
          collectActiveModelFabricVaultSecrets().catch(() => [])
        ])
        const secrets = mergeGovernanceSecrets(vaultSecrets, input.extraSecrets)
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
        const verb = input.op === 'delete' ? 'Deleted' : input.op === 'create' ? 'Created' : 'Updated'
        const safePath = scrubDirectToolText(input.displayPath, secrets).slice(0, 180)
        await runtime.pelagoOrg.recordAudit({
          actorKind: 'bot',
          actorBotId: actor.botId,
          actorBotName: actor.botName,
          authorizedByBotId: await approvingManagerOf(runtime, input.approvedProposalId),
          delegationId,
          action: input.action,
          targetId: safePath,
          summary: `${prefix}${verb} ${safePath}`,
          reason: noUndoReason(input.before),
          beforeJson: input.before ? JSON.stringify(input.before) : null,
          afterJson: JSON.stringify(after)
        })
      } catch {
        // Non-fatal audit logging must never break tool output.
      }
    },

    capturePreGitCommit: async ({ command, worktreeId, cwd }) => {
      if (!worktreeId || !isGitCommitShellCommand(command)) {
        return null
      }
      const anchor = await capturePreGitCommitAnchor(runtime, worktreeId).catch(() => null)
      if (!anchor) {
        return null
      }
      const cwdOk = await verifyGitCommitCwdMatchesWorktree(anchor.worktreePath, cwd)
      return cwdOk ? anchor : null
    },

    recordGitCommitAudit: async (input) => {
      try {
        const after = await capturePostGitCommitAnchor(input.before, input.command)
        if (!after) {
          return false
        }
        const actor = resolveGovernanceActorInfo(runtime, input.sessionId, input.botId)
        const [delegationId, vaultSecrets] = await Promise.all([
          resolveActiveGovernanceDelegationId(runtime, input.sessionId),
          collectActiveModelFabricVaultSecrets().catch(() => [])
        ])
        const secrets = mergeGovernanceSecrets(vaultSecrets, input.extraSecrets)
        const prefix = input.approvedProposalId ? `[Approved ${input.approvedProposalId}] ` : ''
        const safeSubject = scrubDirectToolText(after.commitSubject, secrets).slice(0, 140)
        const safeCommand = after.command
          ? scrubDirectToolText(after.command, secrets).slice(0, 240)
          : undefined
        await runtime.pelagoOrg.recordAudit({
          actorKind: 'bot',
          actorBotId: actor.botId,
          actorBotName: actor.botName,
          authorizedByBotId: await approvingManagerOf(runtime, input.approvedProposalId),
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
        const actor = resolveGovernanceActorInfo(runtime, input.sessionId, input.botId)
        const [delegationId, vaultSecrets] = await Promise.all([
          resolveActiveGovernanceDelegationId(runtime, input.sessionId),
          collectActiveModelFabricVaultSecrets().catch(() => [])
        ])
        const secrets = mergeGovernanceSecrets(vaultSecrets, input.extraSecrets)
        const prefix = input.approvedProposalId ? `[Approved ${input.approvedProposalId}] ` : ''
        const safeDetails: Record<string, unknown> = { irreversible: true }
        for (const [k, v] of Object.entries(input.details)) {
          safeDetails[k] = scrubGovernanceAuditValue(v, secrets, 0)
        }
        await runtime.pelagoOrg.recordAudit({
          actorKind: 'bot',
          actorBotId: actor.botId,
          actorBotName: actor.botName,
          authorizedByBotId: await approvingManagerOf(runtime, input.approvedProposalId),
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
