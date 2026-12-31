// What a pending approval really asks for. The stored governance action is a policy bucket, so several
// different requests share one (a protected-file read is filed under `exec.vault_proxy`).
import {
  cardApprovalAskEntries,
  mergeOrderedRecord,
  type SharedCardApprovalKind
} from '../pelago-tools'
import type {
  PelagoExternalReadGrant,
  PelagoExternalWriteGrant,
  PelagoGovernanceAction
} from './pelago-governance-contract'

export const PELAGO_APPROVAL_REQUEST_KINDS = [
  'sensitive_read',
  'external_read',
  'external_write',
  'im_send_file',
  'code_task',
  'build_script',
  'file_write',
  'file_delete',
  'git_commit',
  'shell',
  'mcp_tool',
  'web_access',
  'vault_proxy',
  'server_run',
  'server_copy',
  'browser_action',
  'a2a_invoke',
  'pipeline_gate',
  'memory_notes',
  'company_tool',
  'automation_limits',
  'skip_step',
  'outside_tool',
  'org_change'
] as const

export type PelagoApprovalRequestKind = (typeof PELAGO_APPROVAL_REQUEST_KINDS)[number]

export type PelagoApprovalRequestInput = {
  action: PelagoGovernanceAction
  targetId?: string | null
  payloadJson?: string | null
}

const SECRET_READ_TARGET_PREFIX = 'secret_read:'
const SECRET_READ_TOOLS: ReadonlySet<string> = new Set(['read_file', 'extract_grounded'])

const KIND_BY_ACTION: Partial<Record<PelagoGovernanceAction, PelagoApprovalRequestKind>> = {
  'exec.file_write': 'file_write',
  'exec.file_delete': 'file_delete',
  'exec.git_commit': 'git_commit',
  'exec.shell': 'shell',
  'exec.mcp_tool': 'mcp_tool',
  'exec.web_access': 'web_access',
  'exec.vault_proxy': 'vault_proxy',
  'exec.server': 'server_run',
  'exec.browser_action': 'browser_action',
  'exec.a2a_invoke': 'a2a_invoke',
  'pipeline.gate_approval': 'pipeline_gate',
  'company_tool.save': 'company_tool',
  'automation.limits.update': 'automation_limits'
}

export const HANDWRITTEN_APPROVAL_ASK_COPY: Record<
  Exclude<PelagoApprovalRequestKind, SharedCardApprovalKind>,
  string
> = {
  sensitive_read: '{{actor}} wants to read a protected file',
  external_read: '{{actor}} wants to view {{path}} (read-only)',
  external_write: '{{actor}} wants to edit files in {{path}}',
  im_send_file: '{{actor}} wants to send a file to an IM chat',
  code_task: '{{actor}} wants to start a coding task',
  build_script: '{{actor}} wants to change a build, test, or hook script',
  file_delete: '{{actor}} wants to delete a file',
  git_commit: '{{actor}} wants to commit code on an isolated branch',
  shell: '{{actor}} asks to go ahead with a step',
  mcp_tool: '{{actor}} wants to use an external tool',
  server_copy: '{{actor}} wants to copy a file from or to a server',
  browser_action: '{{actor}} wants to act on a web page',
  a2a_invoke: '{{actor}} wants to hand a task to an external team',
  pipeline_gate: '{{actor}} asks whether a workflow may continue',
  memory_notes: '{{actor}} suggests saving work experience to memory',
  company_tool: '{{actor}} asks to add a tool that employees of the company can use',
  automation_limits: '{{actor}} asks to relax limits on a scheduled task',
  skip_step: '{{actor}} asks to skip a step for this task',
  outside_tool: '{{actor}} asks to use an outside tool for this task',
  org_change: '{{actor}} asks to change company settings'
}

/** One plain sentence per request; i18n key `ztc.org.approvalAsk.<kind>`. */
export const PELAGO_APPROVAL_ASK_COPY: Record<PelagoApprovalRequestKind, string> =
  mergeOrderedRecord<PelagoApprovalRequestKind, string>({
    tableName: 'PELAGO_APPROVAL_ASK_COPY',
    generated: cardApprovalAskEntries(),
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: keys are Exclude<PelagoApprovalRequestKind, SharedCardApprovalKind>.
    handwritten: Object.entries(HANDWRITTEN_APPROVAL_ASK_COPY) as readonly (readonly [
      PelagoApprovalRequestKind,
      string
    ])[],
    allowSharedGeneratedKeys: true,
    insertBefore: {
      file_write: 'file_delete',
      web_access: 'server_copy',
      vault_proxy: 'server_copy',
      server_run: 'server_copy'
    }
  })

export function parsePelagoApprovalPayload(
  raw: string | null | undefined
): Record<string, unknown> | null {
  if (!raw?.trim()) {
    return null
  }
  try {
    const parsed: unknown = JSON.parse(raw)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null
  } catch {
    return null
  }
}

/** Returns the external read-only grant attached to a pure-read proposal, or null. */
export function pelagoExternalReadGrant(
  request: Pick<PelagoApprovalRequestInput, 'payloadJson'>
): PelagoExternalReadGrant | null {
  return readExternalGrantField(request, 'externalReadGrant')
}

/** Returns the external write grant attached to a reversible external-write proposal, or null. */
export function pelagoExternalWriteGrant(
  request: Pick<PelagoApprovalRequestInput, 'payloadJson'>
): PelagoExternalWriteGrant | null {
  return readExternalGrantField(request, 'externalWriteGrant')
}

function readExternalGrantField(
  request: Pick<PelagoApprovalRequestInput, 'payloadJson'>,
  field: 'externalReadGrant' | 'externalWriteGrant'
): { kind: 'dir' | 'file'; path: string } | null {
  const raw = parsePelagoApprovalPayload(request.payloadJson)?.[field]
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null
  }
  const rec = raw as Record<string, unknown>
  if ((rec.kind !== 'dir' && rec.kind !== 'file') || typeof rec.path !== 'string' || !rec.path.trim()) {
    return null
  }
  return { kind: rec.kind, path: rec.path.trim() }
}

export function pelagoApprovalRequestKind(
  request: PelagoApprovalRequestInput
): PelagoApprovalRequestKind {
  const payload = parsePelagoApprovalPayload(request.payloadJson)
  const toolName = typeof payload?.toolName === 'string' ? payload.toolName : ''
  const targetId = request.targetId ?? ''
  if (
    request.action === 'exec.vault_proxy' &&
    (SECRET_READ_TOOLS.has(toolName) || targetId.startsWith(SECRET_READ_TARGET_PREFIX))
  ) {
    return 'sensitive_read'
  }
  if (pelagoExternalReadGrant(request) !== null) {
    return 'external_read'
  }
  if (pelagoExternalWriteGrant(request) !== null) {
    return 'external_write'
  }
  if (request.action === 'exec.mcp_tool' && toolName === 'im_send_file') {
    return 'im_send_file'
  }
  if (request.action === 'exec.server' && toolName === 'server_copy') {
    return 'server_copy'
  }
  if (request.action === 'exec.shell' && toolName === 'code_task_start') {
    return 'code_task'
  }
  if (
    request.action === 'exec.file_write' &&
    typeof payload?.impactSummary === 'string' &&
    payload.impactSummary.startsWith('Modifying build, test, or hook scripts')
  ) {
    return 'build_script'
  }
  if (request.action === 'approval.matter_request') {
    return payload?.boundary === 'outside_tool' ? 'outside_tool' : 'skip_step'
  }
  if (payload?.source === 'combat_memory_consolidation') {
    return 'memory_notes'
  }
  return KIND_BY_ACTION[request.action] ?? 'org_change'
}

/** The protected file's own path, without the internal `secret_read:` prefix. */
export function pelagoSensitiveReadPath(request: PelagoApprovalRequestInput): string {
  const preview = parsePelagoApprovalPayload(request.payloadJson)?.argsPreview
  if (typeof preview === 'string' && preview.trim()) {
    return preview.trim()
  }
  const targetId = request.targetId?.trim() ?? ''
  return targetId.startsWith(SECRET_READ_TARGET_PREFIX)
    ? targetId.slice(SECRET_READ_TARGET_PREFIX.length)
    : targetId
}
