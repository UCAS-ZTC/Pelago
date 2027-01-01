// When work on a server is asked about, and what the sheet and the audit say of it.
import { posix } from 'node:path'
import type { PelagoGovernancePolicy } from '../../shared/ztc-bots/pelago-org-schema'
import type { PelagoDirectExecutionGovernanceBridge } from './pelago-direct-exec-governance-helpers'
import type { ExecutionGovernanceDecision } from './pelago-direct-governance-policy'
import { checkServerCall, type ServerCall, type ServerWork } from './pelago-direct-server-check'
import type { OwnerSaidSoActionRequest } from '../bots/pelago-org/pelago-owner-said-so-rules'
import { plainServerSteps } from './pelago-direct-server-looks'
import { isServerToolName } from '../pelago-tools'
import type { DirectToolDispatchContext } from './pelago-direct-tool-dispatch-helpers'
import type { DirectToolPolicyVerdict } from './pelago-direct-tool-policy'
import type { PelagoVaultProxyAuditMeta } from './pelago-direct-vault-governance'
import type { PinnedVaultApprovalState } from './pelago-direct-vault-precheck'

const oneLine = (text: string, max: number): string => text.replace(/\s+/g, ' ').trim().slice(0, max)

export function serverWorkWords(work: ServerWork, name: string): string {
  return work.do === 'run'
    ? `Run on server "${name}": ${oneLine(work.command, 96)}`
    : work.do === 'send'
      ? `Save on server "${name}": ${oneLine(work.to, 96)}`
      : `Fetch from server "${name}": ${oneLine(work.from, 96)}`
}

/** The whole of it: whoever approves a command also approves what it reads. */
const previewOf = (work: ServerWork): string =>
  work.do === 'run'
    ? `${work.command}${work.input === undefined ? '' : `\n\n# Input:\n${work.input}`}`
    : `${work.from} -> ${work.to}`

/** What the owner sees above the command: which machine, under which account. */
const placeOf = ({ name, computer }: Pick<ServerCall, 'name' | 'computer'>): string =>
  `${name.slice(0, 80)} (${computer.user}@${computer.host}:${computer.port})`

/** Whether somebody has to say yes first: always while the owner approves everything, else for a change on a
 *  server they want to be asked about. */
export function serverCallAsks(
  call: Pick<ServerCall, 'computer' | 'isLook'>,
  policy: PelagoGovernancePolicy | undefined
): boolean {
  return policy === 'approval' || (call.computer.use === 'ask' && !call.isLook)
}

export function serverGovernanceDecision(
  call: ServerCall,
  policy: PelagoGovernancePolicy
): ExecutionGovernanceDecision {
  return serverCallAsks(call, policy)
    ? {
        mode: 'governance_proposal',
        action: 'exec.server',
        targetId: placeOf(call),
        summary: serverWorkWords(call.work, call.name),
        irreversible: true,
        impactSummary: 'What is changed on a server cannot be undone by Pelago.',
        preview: previewOf(call.work)
      }
    : { mode: 'pass' }
}

/** Null twice for every other tool. */
export async function serverGate(
  toolName: string,
  args: Record<string, unknown>,
  ctx: DirectToolDispatchContext,
  policy: PelagoGovernancePolicy
): Promise<{ server: ServerCall | null; onServer: ExecutionGovernanceDecision | null }> {
  if (!isServerToolName(toolName)) {
    return { server: null, onServer: null }
  }
  const call = await checkServerCall({ toolName, args, ctx, baseSecrets: ctx.secrets })
  return call.ok
    ? { server: call, onServer: serverGovernanceDecision(call, policy) }
    : { server: null, onServer: { mode: 'deny', reason: call.reason } }
}

/** One yes covers one server under one account; none covers more while the owner approves everything. */
export function serverMatterKey(
  call: ServerCall | null,
  policy: PelagoGovernancePolicy
): string | undefined {
  return call && policy !== 'approval'
    ? `server:${JSON.stringify([call.entryId, call.computer.host.toLowerCase(), call.computer.port, call.computer.user])}`
    : undefined
}

export const sentFileWords = ({ from, to }: { from: string; to: string }): string =>
  `${from.split(/[\\/]/).at(-1)} \u2192 ${to}`

/** What the owner's own words would have to name for this change to be theirs already. */
export function serverOwnerRequest(call: ServerCall | null): OwnerSaidSoActionRequest | null {
  const work = call?.work
  if (!call || !work || work.do === 'fetch' || (work.do === 'run' && work.input !== undefined)) {
    return null
  }
  const sent = work.do === 'send' ? work.from.split(/[\\/]/).at(-1)! : ''
  const steps =
    work.do === 'run'
      ? plainServerSteps(work.command, work.folder)
      : [{ verb: 'send' as const, names: [...new Set([sent, posix.basename(work.to)])], paths: [work.to] }]
  // Files that only go away: an answer to "which of these?" may mean them by their number.
  const isDelete = steps !== null && steps.length > 0 && steps.every(({ verb }) => verb === 'delete')
  return steps && {
    boundary: 'system',
    actionKind: 'server_change',
    destination: call.name,
    requiredDestinations: isDelete
      ? steps.map(({ names, paths }) => ({ primary: paths[0]!, fileName: names[0]! }))
      : steps.flatMap(({ names }) => names).map((primary) => ({ primary })),
    ...(isDelete ? { isLastingDelete: true } : {}),
    serverWork: { server: [call.name], steps }
  }
}

export function serverProposalFields(call: ServerCall) {
  const { work, computer } = call
  return {
    vaultEntryId: call.entryId,
    vaultEntryLabel: call.name,
    domain: computer.host,
    ...(work.do === 'run' ? { command: previewOf(work), ...(work.folder ? { cwd: work.folder } : {}) } : {})
  }
}

/** For the fingerprint of the sheet, and for telling after the answer whether it is still the same server. */
export const serverAnchor = (call: ServerCall): string =>
  JSON.stringify([call.entryId, call.entryUpdatedAt, call.computer.host, call.computer.port, call.computer.user, call.computer.use])

export const pinnedServer = (call: ServerCall): PinnedVaultApprovalState => ({
  entryId: call.entryId,
  entryUpdatedAt: call.entryUpdatedAt,
  configFingerprint: '',
  uploadFilesDigest: ''
})

/** The chat's own rules. Inside the company the check above decides and asks by sheet, whatever the mode. */
export function serverToolPolicy(
  toolName: string,
  args: Record<string, unknown>,
  ctx: { permissionMode: string; interactionMode: string; alwaysAllowed: ReadonlySet<string>; isCompanyBot: boolean }
): DirectToolPolicyVerdict {
  if (ctx.interactionMode === 'plan' || ctx.interactionMode === 'ask') {
    return {
      decision: 'deny',
      reason:
        ctx.interactionMode === 'ask'
          ? `Read-only Ask mode: Tool "${toolName}" is disabled.`
          : `Tool "${toolName}" is disabled in Plan mode (read-only planning).`
    }
  }
  const approvalKey = JSON.stringify([toolName, args])
  if (ctx.isCompanyBot || ctx.permissionMode === 'full-access' || ctx.alwaysAllowed.has(approvalKey)) {
    return { decision: 'allow' }
  }
  const { server, command, direction, from, to } = args
  return {
    decision: 'ask',
    approvalKey,
    title: `${toolName === 'server_run' ? 'Run on server' : 'Copy with server'}: ${oneLine(String(server ?? ''), 80)}`,
    detail: toolName === 'server_run' ? String(command ?? '') : `${String(direction)}: ${String(from)} -> ${String(to)}`
  }
}

export async function recordServerPostAudit(input: {
  bridge: PelagoDirectExecutionGovernanceBridge
  sessionId: string
  botId?: string
  toolName: string
  approvedProposalId?: string
  secrets: readonly string[]
  outcome: { isError: boolean; interrupted?: boolean; vaultAuditMeta?: PelagoVaultProxyAuditMeta }
}): Promise<boolean> {
  if (!isServerToolName(input.toolName)) {
    return false
  }
  const meta = input.outcome.vaultAuditMeta
  // A look changes nothing; the vault's own record has it.
  if (!meta?.serverWork) {
    return true
  }
  await input.bridge.recordIrreversibleAudit({
    sessionId: input.sessionId,
    botId: input.botId,
    action: 'exec.server',
    targetId: (meta.vaultEntryLabel ?? 'server').slice(0, 120),
    summary: meta.serverWork,
    details: {
      tool: input.toolName,
      vaultEntryId: meta.vaultEntryId,
      vaultEntryLabel: meta.vaultEntryLabel,
      domain: meta.targetHost,
      ...(meta.command ? { command: meta.command } : {}),
      ...(meta.statusCode !== undefined ? { exitCode: meta.statusCode } : {}),
      ...(meta.basis ? { basis: meta.basis } : {}),
      isError: input.outcome.isError,
      ...(input.outcome.interrupted ? { interrupted: true } : {})
    },
    approvedProposalId: input.approvedProposalId,
    extraSecrets: input.secrets
  })
  return true
}
