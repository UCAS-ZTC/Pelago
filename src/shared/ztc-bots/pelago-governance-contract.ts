// Shared contracts for Pelago Bot Governance (audit trail, approval proposals, and org RPC params).
import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { BotLaunchSchema } from '../bots/bot-launch'
import { BOT_AGENTS } from '../bots/bot-record-schemas'
import type { PelagoVaultStandingCall } from './pelago-credential-vault-calls'
import { PelagoBotAuthorityInputSchema, PELAGO_ORG_ROLES } from './pelago-org-schema'
import type { PelagoStandingOffer } from './pelago-standing-permission'

export const PELAGO_EXECUTION_GOVERNANCE_ACTIONS = [
  'exec.file_write',
  'exec.file_delete',
  'exec.git_commit',
  'exec.shell',
  'exec.mcp_tool',
  'exec.web_access',
  'exec.vault_proxy',
  'exec.server',
  'exec.browser_action',
  'exec.a2a_invoke'
] as const
export type PelagoExecutionGovernanceAction =
  (typeof PELAGO_EXECUTION_GOVERNANCE_ACTIONS)[number]

export const PELAGO_GOVERNANCE_ACTIONS = [
  'shared_soul.set',
  'shared_defaults.set',
  'shared_memory.edit',
  'shared_memory.undo',
  'event_rule.upsert',
  'event_rule.toggle',
  'event_rule.delete',
  'bot.org.assign',
  'bot.configure',
  'bot.private_memory.write',
  'bot.private_skill.write',
  'bot.create',
  'department.upsert',
  'department.delete',
  'department.assign',
  'department.memory.set',
  'group_meta.set',
  'pipeline.upsert',
  'pipeline.toggle',
  'pipeline.delete',
  'pipeline.gate_approval',
  'im.outbound_file_blocked',
  'company_tool.save',
  'automation.limits.update',
  ...PELAGO_EXECUTION_GOVERNANCE_ACTIONS
] as const
export type PelagoGovernanceAction = (typeof PELAGO_GOVERNANCE_ACTIONS)[number]

export const PELAGO_IRREVERSIBLE_GOVERNANCE_ACTIONS: ReadonlySet<PelagoGovernanceAction> = new Set([
  'pipeline.gate_approval',
  'exec.shell',
  'exec.mcp_tool',
  'exec.web_access',
  'exec.vault_proxy',
  'exec.server',
  'exec.browser_action',
  'exec.a2a_invoke'
])

export function isPelagoExecutionGovernanceAction(
  action: string
): action is PelagoExecutionGovernanceAction {
  return (PELAGO_EXECUTION_GOVERNANCE_ACTIONS as readonly string[]).includes(action)
}

export function isPelagoIrreversibleGovernanceAction(action: PelagoGovernanceAction): boolean {
  return PELAGO_IRREVERSIBLE_GOVERNANCE_ACTIONS.has(action)
}

/** What one approval may cover for the rest of a matter: its commands and file changes, one external tool,
 *  one website, web searches, commands that only read public web pages, one address of one saved service, or
 *  one saved server. */
export type PelagoMatterScopeKind = 'work' | 'tool' | 'site' | 'search' | 'pages' | 'service' | 'server'

/** Read-only external location granted for the remainder of this chat once approved. */
export type PelagoExternalReadGrant = { kind: 'dir' | 'file'; path: string }

/** Writable external location granted for the remainder of this chat once approved (reversible edits/creates; never deletes). */
export type PelagoExternalWriteGrant = { kind: 'dir' | 'file'; path: string }

export type PelagoExecProposalPayload = {
  kind: 'exec_approval'
  action: PelagoExecutionGovernanceAction
  toolName: string
  sessionId: string
  /** The main agent's chat when a sub-agent of it asks: the request is answered there too. */
  mainSessionId?: string
  targetPath?: string
  displayPath?: string
  command?: string
  cwd?: string
  /** Why the command is run, in the employee's own words: a claim to read beside the command, not a fact. */
  purpose?: string
  mcpServer?: string
  mcpTool?: string
  url?: string
  query?: string
  domain?: string
  vaultEntryId?: string
  vaultEntryLabel?: string
  httpMethod?: string
  /** Set when the owner may allow this call of a saved service for good. */
  standingCall?: PelagoVaultStandingCall
  peerId?: string
  peerName?: string
  skillId?: string
  argsPreview: string
  diffPreview?: string
  irreversible: boolean
  impactSummary: string
  fingerprint: string
  priorSha256?: string | null
  governancePolicy: 'balanced' | 'autonomous' | 'approval'
  /** Set when the owner may approve the whole matter; absent when this request always stands alone. */
  matterScope?: PelagoMatterScopeKind
  /** Set when the owner may allow this kind of work or tool operation for good. */
  offer?: PelagoStandingOffer
  /** The larger task a matter approval covers, when it is not the one named on the request. */
  matterTaskTitle?: string
  /** The scheduled task it was asked in, when nobody is in that chat; a manager may answer it. */
  scheduledTask?: string
  /** Set when approving this pure-read request grants read-only access to one external folder or file for this chat. */
  externalReadGrant?: PelagoExternalReadGrant
  /** Set when approving this reversible write request grants write access to one external folder or file for this chat. */
  externalWriteGrant?: PelagoExternalWriteGrant
}

export type PelagoExecFileBeforeSnapshot = {
  kind: 'exec_file_before'
  existed: boolean
  path: string
  displayPath: string
  zoneKind: 'shared_deliverable' | 'company_exports' | 'worktree' | 'bot_workspace' | 'owner_named_place'
  worktreeId?: string | null
  workspaceBotId?: string | null
  sha256: string | null
  byteLength: number
  inlineText?: string
  blobId?: string
  irreversible?: boolean
  snapshotOmittedReason?: string
}

export type PelagoExecFileAfterSnapshot = {
  kind: 'exec_file_after'
  op: 'create' | 'overwrite' | 'edit' | 'delete'
  existed: boolean
  path: string
  displayPath: string
  zoneKind: 'shared_deliverable' | 'company_exports' | 'worktree' | 'bot_workspace' | 'owner_named_place'
  worktreeId?: string | null
  workspaceBotId?: string | null
  sha256: string | null
  byteLength: number
  diffPreview?: string
  sessionId?: string
  turnId?: string
  callId?: string
  movePeerPath?: string
  isUndo?: boolean
  undoOfAuditIds?: string[]
  restoredToAt?: number
  backupDisplayPath?: string
}

export type PelagoExecGitBeforeSnapshot = {
  kind: 'exec_git_before'
  worktreeId: string
  worktreePath: string
  repoId: string
  branch: string
  baseRef: string | null
  beforeHeadOid: string
}

export type PelagoExecGitAfterSnapshot = {
  kind: 'exec_git_after'
  worktreeId: string
  branch: string
  afterHeadOid: string
  commitSubject: string
  command?: string
}

export type PelagoExecShellWorkspaceChanges = {
  created: string[]
  modified: string[]
  deleted: string[]
  totalChanged: number
  listTruncated?: boolean
  scanTruncated?: boolean
}

export type PelagoRollbackDetail = {
  kind: 'file_restored' | 'file_removed' | 'git_reverted' | 'config_restored'
  path?: string
  branch?: string
  revertCommit?: string
  /** Safe backup copy created before a conflict-override rollback (stored outside git worktrees). */
  backupPath?: string
  backupDisplayPath?: string
  /** Audit ID of the new reversible owner audit record created for this rollback. */
  rollbackAuditId?: string
  summary: string
}

export type PelagoAuditRollbackPreview = {
  auditId: string
  status: 'clean' | 'conflict' | 'unavailable'
  conflictKind?: 'modified' | 'recreated' | 'missing_on_disk' | 'oversized'
  relativePath: string
  targetOp: 'restore' | 'delete'
  liveExists: boolean
  liveSha256: string | null
  liveByteLength: number
  targetExists: boolean
  targetSha256: string | null
  targetByteLength: number
  diffText?: string | null
  diffTruncated?: boolean
  isBinary?: boolean
  unavailableReason?: string
}

export type PelagoGovernanceAuditRecord = {
  auditId: string
  actorKind: 'owner' | 'bot'
  actorBotId: string | null
  actorBotName: string | null
  authorizedByBotId: string | null
  delegationId: string | null
  action: PelagoGovernanceAction
  targetId: string
  summary: string
  reason: string | null
  beforeJson: string | null
  afterJson: string | null
  rolledBackAt: number | null
  createdAt: number
}

export const PELAGO_PROPOSAL_STATUSES = ['pending', 'approved', 'rejected'] as const
export type PelagoProposalStatus = (typeof PELAGO_PROPOSAL_STATUSES)[number]

export type PelagoGovernanceProposalRecord = {
  proposalId: string
  actorBotId: string
  actorBotName: string
  authorizedByBotId: string | null
  delegationId: string | null
  action: PelagoGovernanceAction
  targetId: string
  summary: string
  reason: string | null
  payloadJson: string
  status: PelagoProposalStatus
  /** The manager it waits for, or who answered it; null when that is the owner. */
  approverBotId?: string | null
  /** The answer's note. While it waits for the owner: why the manager passed it on. */
  decisionNote: string | null
  createdAt: number
  decidedAt: number | null
}

/** Optional caller proof attached by CLI when a bot invokes a governance-gated RPC. */
export function pelagoBotCallerFields() {
  return {
    callerSessionId: z.string().min(1).optional(),
    botToken: z.string().min(1).optional(),
    reason: z.string().max(400).optional()
  }
}

export const PelagoOrgStateParams = lazyZodSchema(() =>
  z.strictObject({
    auditLimit: z.number().int().min(1).max(200).optional(),
    delegationLimit: z.number().int().min(1).max(200).optional(),
    includeSettledDelegations: z.boolean().optional()
  })
)

export const PelagoOrgAssignParams = lazyZodSchema(() =>
  z.strictObject({
    botId: z.string().min(1),
    role: z.enum(PELAGO_ORG_ROLES).optional(),
    title: z.string().trim().max(48).nullable().optional(),
    level: z.string().trim().max(16).nullable().optional(),
    department: z.string().trim().max(48).nullable().optional(),
    departmentId: z.string().trim().min(1).max(48).nullable().optional(),
    managerBotId: z.string().min(1).nullable().optional(),
    authority: PelagoBotAuthorityInputSchema.nullable().optional(),
    /** When promoting a new chief in single-chief mode, demote existing chief to lead (default true). */
    demoteExistingChief: z.boolean().optional(),
    ...pelagoBotCallerFields()
  })
)

export const PelagoConfigureBotParams = lazyZodSchema(() =>
  z.strictObject({
    botId: z.string().min(1),
    agent: z.enum(BOT_AGENTS).optional(),
    launch: BotLaunchSchema.nullable().optional(),
    soulText: z.string().max(120_000).optional(),
    appendSoul: z.string().max(40_000).optional(),
    description: z.string().trim().max(240).nullable().optional(),
    expectedBaseSha256: z.string().regex(/^[a-f0-9]{64}$/i).optional(),
    dryRun: z.boolean().optional(),
    inheritSharedSoul: z.boolean().optional(),
    inheritSharedMemory: z.boolean().optional(),
    inheritSharedSkills: z.boolean().optional(),
    paused: z.boolean().optional(),
    ...pelagoBotCallerFields()
  })
)

export const PelagoProposalDecideParams = lazyZodSchema(() =>
  z.strictObject({
    proposalId: z.string().min(1),
    decision: z.enum(['approved', 'rejected']),
    note: z.string().max(400).optional(),
    /** `matter` also approves later requests of the same kind for this matter, `address` every later call of this
     *  address of the saved service, `for_good` this kind of work or tool operation from now on; absent means this one only. */
    scope: z.enum(['once', 'matter', 'address', 'for_good']).optional(),
    /** On a sheet of memory notes: the notes to write, counted from 0; absent means all of them. */
    keep: z.array(z.number().int().min(0).max(19)).min(1).max(20).optional(),
    /** Optional ScreenAskID anti-race content hash; mismatch rejects with 409 conflict. */
    expectedScreenAskId: z.string().trim().min(1).max(64).optional()
  })
)

export const PelagoAuditRollbackPreviewParams = lazyZodSchema(() =>
  z.strictObject({
    auditId: z.string().min(1)
  })
)

export const PelagoAuditRollbackParams = lazyZodSchema(() =>
  z.strictObject({
    auditId: z.string().min(1),
    conflictStrategy: z.enum(['abort', 'backup_and_restore']).optional(),
    /** TOCTOU pin returned by `bots.org.audit.rollbackPreview` when using `backup_and_restore`. */
    expectedLiveSha256: z.string().nullable().optional()
  })
)
