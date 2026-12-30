// Execution approval sheet creation & twin-request coalescing for `createPelagoDirectExecutionGovernanceBridge`.
import { randomUUID } from 'node:crypto'
import type {
  PelagoExecProposalPayload,
  PelagoExecutionGovernanceAction,
  PelagoExternalReadGrant,
  PelagoExternalWriteGrant
} from '../../shared/ztc-bots/pelago-governance-contract'
import type { PelagoGovernancePolicy } from '../../shared/ztc-bots/pelago-org-schema'
import type { PelagoStandingOffer } from '../../shared/ztc-bots/pelago-standing-permission'
import { mainSessionOf } from '../bots/pelago-model-routing/pelago-model-subrun-slots'
import {
  abortExecutionApprovalProposal,
  hasPendingExecutionApprovalWaiter,
  joinExecutionApprovalWaiter,
  registerExecutionApprovalWaiter,
  type ExecutionApprovalDecision,
  type PendingExecutionReady
} from '../bots/pelago-org/pelago-exec-approval-registry'
import { resolveApprovalMatter } from '../bots/pelago-org/pelago-matter-approval-grants'
import { approveIfMatterIsApproved } from '../bots/pelago-org/pelago-matter-late-approval'
import {
  isExternalEventWorkflowSession,
  resolveStandingActorBot
} from '../bots/pelago-org/pelago-standing-permissions'
import { scheduledTaskOfChat } from '../bots/pelago-org/pelago-unattended-work'
import type { VaultStandingCallRequest } from '../bots/pelago-vault/pelago-credential-vault-owner-words'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import {
  boundWithTruncationMarker,
  employeeNameOf,
  mergeGovernanceSecrets,
  resolveActiveGovernanceDelegationId,
  resolveGovernanceActorInfo
} from './pelago-direct-exec-governance-helpers'
import type { MatterScope } from './pelago-direct-matter-scope'
import { collectActiveModelFabricVaultSecrets } from './pelago-direct-model-catalog'
import { scrubDirectToolText } from './pelago-direct-output-sanitizer'
import type { StandingOfferGrant } from './pelago-direct-standing-approval'
import { hasTurnReadExternalContent } from './pelago-direct-turn-external-reads'

export type ExecutionApprovalRequestInput = {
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
  purpose?: string
  mcpServer?: string
  mcpTool?: string
  url?: string
  query?: string
  domain?: string
  vaultEntryId?: string
  vaultEntryLabel?: string
  httpMethod?: string
  /** The call the owner may allow for good with their answer. */
  vaultCall?: VaultStandingCallRequest
  peerId?: string
  peerName?: string
  skillId?: string
  argsPreview: string
  diffPreview?: string
  fingerprint: string
  /** Session-independent call identity so identical twin requests on one matter share a single sheet. */
  callKey?: string
  priorSha256?: string | null
  governancePolicy: PelagoGovernancePolicy
  matterScope?: MatterScope | null
  standingOffer?: StandingOfferGrant
  externalReadGrant?: PelagoExternalReadGrant
  externalWriteGrant?: PelagoExternalWriteGrant
  turnId?: string
  extraSecrets?: readonly string[]
  signal?: AbortSignal
  /** Called once the request waits: with the manager's name (or null for the owner) and its proposal id. */
  onAsked?: (managerName: string | null, proposalId?: string, options?: { silent?: boolean }) => void
}

export type ExecutionApprovalRequestResult = ExecutionApprovalDecision & {
  proposalId?: string
  managerName?: string | null
}

async function closeInterruptedProposal(
  runtime: OrcaRuntimeService,
  proposalId: string,
  note: string | null | undefined
): Promise<void> {
  const closed = await runtime.pelagoOrg
    .decideProposal(proposalId, 'rejected', note ?? 'Session ended before approval.', { silent: true })
    .catch(() => null)
  if (closed) {
    runtime.pelagoOrg.notifyProposalDecided(closed)
  }
}

export async function requestExecutionApprovalOnHost(
  runtime: OrcaRuntimeService,
  input: ExecutionApprovalRequestInput
): Promise<ExecutionApprovalRequestResult> {
  if (input.signal?.aborted) {
    return { approved: false, interrupted: true, note: 'Session ended before approval.' }
  }
  const actor = resolveGovernanceActorInfo(runtime, input.sessionId, input.botId)
  // A sub-agent asks for the task, or the scheduled run, of its main agent.
  const mainSessionId = mainSessionOf(input.sessionId)
  const [delegationId, vaultSecrets, foundMatter, isEventWorkflow] = await Promise.all([
    resolveActiveGovernanceDelegationId(runtime, mainSessionId),
    collectActiveModelFabricVaultSecrets().catch(() => []),
    input.matterScope ? resolveApprovalMatter(runtime, input.sessionId) : null,
    input.standingOffer ? isExternalEventWorkflowSession(runtime, input.sessionId) : false
  ])
  if (input.signal?.aborted) {
    return { approved: false, interrupted: true, note: 'Session ended before approval.' }
  }
  const matter =
    input.matterScope && foundMatter
      ? {
          matterKey: foundMatter.matterKey,
          ...(foundMatter.taskKey ? { taskKey: foundMatter.taskKey } : {}),
          scopeKey: input.matterScope.key,
          governancePolicy: input.governancePolicy
        }
      : undefined

  // Join an already-waiting identical sheet on the same matter instead of opening a twin sheet.
  const joined = joinExecutionApprovalWaiter({
    sessionId: input.sessionId,
    botId: actor.botId,
    delegationId,
    action: input.action,
    ...(matter ? { matter } : {}),
    ...(input.callKey ? { callKey: input.callKey } : {}),
    signal: input.signal
  })
  if (joined) {
    let creationSettled = !joined.ready
    if (joined.ready) {
      const first = await Promise.race([
        joined.ready.then((state) => ({ kind: 'ready' as const, state })),
        joined.promise.then((decision) => ({ kind: 'decided' as const, decision }))
      ])
      if (first.kind === 'decided') {
        return {
          ...first.decision,
          proposalId: joined.proposalId,
          managerName: employeeNameOf(runtime, first.decision.managerBotId)
        }
      }
      if (!first.state.ok) {
        throw first.state.error
      }
      creationSettled = true
      if (!input.signal?.aborted) {
        input.onAsked?.(
          employeeNameOf(runtime, first.state.approverBotId),
          joined.proposalId,
          joined.alreadyWaitingInSession ? { silent: true } : undefined
        )
      }
    } else if (!input.signal?.aborted) {
      input.onAsked?.(
        null,
        joined.proposalId,
        joined.alreadyWaitingInSession ? { silent: true } : undefined
      )
    }
    const decision = await joined.promise
    if (decision.interrupted && joined.wasLastWaiter() && creationSettled) {
      await closeInterruptedProposal(runtime, joined.proposalId, decision.note)
    }
    return {
      ...decision,
      proposalId: joined.proposalId,
      managerName: employeeNameOf(runtime, decision.managerBotId)
    }
  }

  let offer: PelagoStandingOffer | undefined
  let resolvedStandingOffer: StandingOfferGrant | undefined
  if (input.standingOffer && input.governancePolicy !== 'approval' && !isEventWorkflow) {
    if (input.standingOffer.what.kind === 'work') {
      const effectiveBot = hasTurnReadExternalContent(input.sessionId, input.turnId)
        ? null
        : resolveStandingActorBot(runtime, input.sessionId, input.botId)
      if (effectiveBot) {
        offer = { bot: effectiveBot, what: { kind: 'work' } }
        resolvedStandingOffer = { botId: effectiveBot.id, what: { kind: 'work' } }
      }
    } else if (input.standingOffer.serverDigest) {
      offer = { bot: null, what: input.standingOffer.what }
      resolvedStandingOffer = {
        botId: null,
        what: input.standingOffer.what,
        serverDigest: input.standingOffer.serverDigest
      }
    }
  }

  const scheduledTask = delegationId ? null : scheduledTaskOfChat(runtime, mainSessionId, actor.botId)
  const secrets = mergeGovernanceSecrets(vaultSecrets, input.extraSecrets)
  const scrubLine = (s: string, maxLen: number) => scrubDirectToolText(s, secrets).slice(0, maxLen)
  const scrubBounded = (s: string, maxLen: number) =>
    boundWithTruncationMarker(scrubDirectToolText(s, secrets), maxLen)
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
    ...(offer ? { offer } : {}),
    ...(scheduledTask ? { scheduledTask: scrubLine(scheduledTask, 160) } : {}),
    ...(matter && foundMatter?.largerTaskTitle
      ? { matterTaskTitle: scrubLine(foundMatter.largerTaskTitle, 160) }
      : {}),
    ...(input.externalReadGrant ? { externalReadGrant: input.externalReadGrant } : {}),
    ...(input.externalWriteGrant ? { externalWriteGrant: input.externalWriteGrant } : {})
  }

  let resolveReady!: (state: PendingExecutionReady) => void
  const ready = new Promise<PendingExecutionReady>((resolve) => {
    resolveReady = resolve
  })

  // Register waiter SYNCHRONOUSLY BEFORE inserting into SQLite so an immediate decide/reject or twin join never races.
  const waiter = registerExecutionApprovalWaiter({
    proposalId,
    sessionId: input.sessionId,
    botId: actor.botId,
    delegationId,
    action: input.action,
    fingerprint: input.fingerprint,
    ...(input.callKey ? { callKey: input.callKey } : {}),
    ...(matter ? { matter } : {}),
    vaultCall: input.vaultCall,
    ...(resolvedStandingOffer ? { standingOffer: resolvedStandingOffer } : {}),
    ready,
    signal: input.signal
  })

  let askedApproverBotId: string | null = null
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
    askedApproverBotId = asked?.approverBotId ?? null
    resolveReady({ ok: true, approverBotId: askedApproverBotId })
  } catch (err) {
    abortExecutionApprovalProposal(proposalId, 'Failed to create approval proposal.')
    resolveReady({ ok: false, error: err })
    throw err
  }

  // Everybody who waited stopped while the sheet was being stored, or it was answered already.
  if (!hasPendingExecutionApprovalWaiter(proposalId)) {
    const decision = await waiter.promise
    if (decision.interrupted) {
      await closeInterruptedProposal(runtime, proposalId, decision.note)
    }
    return { ...decision, proposalId, managerName: employeeNameOf(runtime, decision.managerBotId) }
  }

  if (!input.signal?.aborted) {
    input.onAsked?.(employeeNameOf(runtime, askedApproverBotId), proposalId)
  }

  await (matter && approveIfMatterIsApproved(runtime, proposalId, matter))

  const decision = await waiter.promise
  if (decision.interrupted && waiter.wasLastWaiter()) {
    await closeInterruptedProposal(runtime, proposalId, decision.note)
  }
  return { ...decision, proposalId, managerName: employeeNameOf(runtime, decision.managerBotId) }
}
