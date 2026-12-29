// Host runtime bridge connecting Pelago Direct execution tools to Company Governance proposals, snapshots & audit logs.
import { randomUUID } from 'node:crypto'
import type { PelagoExecProposalPayload } from '../../shared/ztc-bots/pelago-governance-contract'
import { registerExecutionApprovalWaiter } from '../bots/pelago-org/pelago-exec-approval-registry'
import {
  findMatterGrant,
  resolveApprovalMatter
} from '../bots/pelago-org/pelago-matter-approval-grants'
import { approveIfMatterIsApproved } from '../bots/pelago-org/pelago-matter-late-approval'
import { scheduledTaskOfChat } from '../bots/pelago-org/pelago-unattended-work'
import {
  capturePostGitCommitAnchor,
  capturePreGitCommitAnchor,
  isGitCommitShellCommand
} from '../bots/pelago-org/pelago-exec-git-rollback'
import {
  capturePostMutationFileState,
  capturePreMutationFileSnapshot
} from '../bots/pelago-org/pelago-exec-snapshot-store'
import { mainSessionOf } from '../bots/pelago-model-routing/pelago-model-subrun-slots'
import { workflowApprovalOfCall } from '../bots/pelago-pipelines/pelago-workflow-tool-approval'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import {
  approvingManagerOf,
  boundWithTruncationMarker,
  classifyExecutionFileZoneKind,
  employeeNameOf,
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

    requestApproval: async (input) => {
      if (input.signal?.aborted) {
        return { approved: false, interrupted: true, note: 'Session ended before approval.' }
      }
      const actor = resolveGovernanceActorInfo(runtime, input.sessionId, input.botId)
      // A sub-agent asks for the task, or the scheduled run, of its main agent.
      const mainSessionId = mainSessionOf(input.sessionId)
      const [delegationId, vaultSecrets, foundMatter] = await Promise.all([
        resolveActiveGovernanceDelegationId(runtime, mainSessionId),
        collectActiveModelFabricVaultSecrets().catch(() => []),
        input.matterScope ? resolveApprovalMatter(runtime, input.sessionId) : null
      ])
      if (input.signal?.aborted) {
        return { approved: false, interrupted: true, note: 'Session ended before approval.' }
      }
      const scheduledTask = delegationId ? null : scheduledTaskOfChat(runtime, mainSessionId, actor.botId)
      const matter = input.matterScope && foundMatter
          ? {
              matterKey: foundMatter.matterKey,
              ...(foundMatter.taskKey ? { taskKey: foundMatter.taskKey } : {}),
              scopeKey: input.matterScope.key,
              governancePolicy: input.governancePolicy
            }
          : undefined
      const secrets = mergeGovernanceSecrets(vaultSecrets, input.extraSecrets)
      const scrubLine = (s: string, maxLen: number) => scrubDirectToolText(s, secrets).slice(0, maxLen)
      const scrubBounded = (s: string, maxLen: number) => boundWithTruncationMarker(scrubDirectToolText(s, secrets), maxLen)
      const proposalId = `P-${randomUUID().slice(0, 8)}`
      const payload: PelagoExecProposalPayload = {
        kind: 'exec_approval',
        action: input.action,
        toolName: input.toolName,
        sessionId: input.sessionId,
        ...(mainSessionId === input.sessionId ? {} : { mainSessionId }),
        ...(input.targetPath ? { targetPath: scrubLine(input.targetPath, 500) } : {}),
        ...(input.displayPath ? { displayPath: scrubLine(input.displayPath, 260) } : {}),
        ...(input.command ? { command: scrubBounded(input.command, 16_000) } : {}),
        ...(input.cwd ? { cwd: scrubLine(input.cwd, 260) } : {}),
        ...(input.purpose ? { purpose: scrubLine(input.purpose.replace(/\s+/g, ' ').trim(), 240) } : {}),
        ...(input.mcpServer ? { mcpServer: scrubLine(input.mcpServer, 80) } : {}),
        ...(input.mcpTool ? { mcpTool: scrubLine(input.mcpTool, 120) } : {}),
        ...(input.url ? { url: scrubLine(input.url, 500) } : {}),
        ...(input.query ? { query: scrubLine(input.query, 300) } : {}),
        ...(input.domain ? { domain: scrubLine(input.domain, 160) } : {}),
        ...(input.vaultEntryId ? { vaultEntryId: scrubLine(input.vaultEntryId, 80) } : {}),
        ...(input.vaultEntryLabel ? { vaultEntryLabel: scrubLine(input.vaultEntryLabel, 120) } : {}),
        ...(input.httpMethod ? { httpMethod: scrubLine(input.httpMethod, 16) } : {}),
        ...(input.vaultCall ? { standingCall: input.vaultCall.call } : {}),
        ...(input.peerId ? { peerId: scrubLine(input.peerId, 120) } : {}),
        ...(input.peerName ? { peerName: scrubLine(input.peerName, 120) } : {}),
        ...(input.skillId ? { skillId: scrubLine(input.skillId, 120) } : {}),
        argsPreview: scrubBounded(input.argsPreview, 1200),
        ...(input.diffPreview
          ? { diffPreview: scrubBounded(input.diffPreview, input.action === 'exec.a2a_invoke' ? 16_000 : 2400) }
          : input.action === 'exec.a2a_invoke' && input.argsPreview.length > 1200
            ? { diffPreview: scrubBounded(input.argsPreview, 16_000) }
            : {}),
        irreversible: input.irreversible,
        impactSummary: scrubLine(input.impactSummary, 400),
        fingerprint: input.fingerprint,
        ...(input.priorSha256 !== undefined ? { priorSha256: input.priorSha256 } : {}),
        governancePolicy: input.governancePolicy,
        ...(input.matterScope && matter ? { matterScope: input.matterScope.kind } : {}),
        ...(scheduledTask ? { scheduledTask: scrubLine(scheduledTask, 160) } : {}),
        ...(matter && foundMatter?.largerTaskTitle
          ? { matterTaskTitle: scrubLine(foundMatter.largerTaskTitle, 160) }
          : {})
      }

      // Register waiter SYNCHRONOUSLY BEFORE inserting into SQLite so an immediate decide/reject never deadlocks.
      const waiter = registerExecutionApprovalWaiter({
        proposalId,
        sessionId: input.sessionId,
        botId: actor.botId,
        delegationId,
        action: input.action,
        fingerprint: input.fingerprint,
        ...(matter ? { matter } : {}),
        vaultCall: input.vaultCall,
        signal: input.signal
      })

      try {
        const asked = await runtime.pelagoOrg.createProposal({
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
        input.onAsked?.(employeeNameOf(runtime, asked?.approverBotId), proposalId)
      } catch (err) {
        waiter.cancel()
        throw err
      }

      await (matter && approveIfMatterIsApproved(runtime, proposalId, matter))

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
      return { ...decision, proposalId, managerName: employeeNameOf(runtime, decision.managerBotId) }
    },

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
