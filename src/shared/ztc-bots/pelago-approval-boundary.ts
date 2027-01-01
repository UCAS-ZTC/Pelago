// Host-inferred approval boundary kinds and structured payload metadata shared between main and UI.
export const PELAGO_APPROVAL_BOUNDARIES = [
  'outward',
  'lasting_delete',
  'outside_folder',
  'outside_tool',
  'system',
  'secret',
  'skip_step',
  'unclear'
] as const

export type PelagoApprovalBoundary = (typeof PELAGO_APPROVAL_BOUNDARIES)[number]

/** Boundaries that always require an individual approval and never coalesce across calls. */
export const PELAGO_SINGLE_ASK_BOUNDARIES: ReadonlySet<PelagoApprovalBoundary> = new Set([
  'secret',
  'unclear'
])

export function isPelagoApprovalBoundary(value: unknown): value is PelagoApprovalBoundary {
  return (
    typeof value === 'string' &&
    (PELAGO_APPROVAL_BOUNDARIES as readonly string[]).includes(value)
  )
}

export const PELAGO_BOUNDARY_ACTION_KINDS = [
  'git_push',
  'publish',
  'deploy',
  'send_mail',
  'send_im',
  'web_send',
  'browser_act',
  'a2a_send',
  'service_call',
  'server_change',
  'pay',
  'lasting_delete',
  'outside_folder_read',
  'outside_folder_write',
  'outside_tool',
  'install_package',
  'system_change',
  'serve_others',
  'serve_folder',
  'secret_read',
  'skip_step',
  'unclear',
  'workspace_work'
] as const

export type PelagoBoundaryActionKind = (typeof PELAGO_BOUNDARY_ACTION_KINDS)[number]

export function isPelagoBoundaryActionKind(value: unknown): value is PelagoBoundaryActionKind {
  return (
    typeof value === 'string' &&
    (PELAGO_BOUNDARY_ACTION_KINDS as readonly string[]).includes(value)
  )
}

export type PelagoApprovalBoundaryDetail = {
  actionKind: PelagoBoundaryActionKind
  /** Human-readable destination or object (repo, recipient, channel, domain, package, path, tool). */
  target?: string
  /** Optional git branch name when pushing. */
  branch?: string
  /** Optional changed file count when known (e.g. git push). */
  fileCount?: number
  /** Optional short secondary detail. */
  detail?: string
}

/** One plain-language headline per boundary; i18n key `ztc.org.boundaryAsk.<boundary>`. */
export const PELAGO_BOUNDARY_HEADLINE_COPY: Record<PelagoApprovalBoundary, string> = {
  outward: '{{actor}} wants to publish or send something outside the company',
  lasting_delete: '{{actor}} wants to delete or change what belongs to others or cannot be brought back',
  outside_folder: '{{actor}} wants to use a folder it was not given',
  outside_tool: '{{actor}} wants to use a tool or right it was not given',
  system: '{{actor}} wants to install software or change system settings',
  secret: '{{actor}} wants to read protected sensitive data',
  skip_step: '{{actor}} wants to skip a required step',
  unclear: '{{actor}} wants to run an action Pelago cannot fully check'
}

export function readPelagoApprovalBoundary(
  payload: Record<string, unknown> | null | undefined
): PelagoApprovalBoundary | null {
  const raw = payload?.boundary
  return isPelagoApprovalBoundary(raw) ? raw : null
}

export function readPelagoApprovalBoundaryTarget(
  payload: Record<string, unknown> | null | undefined
): string | null {
  const raw = payload?.boundaryTarget
  return typeof raw === 'string' && raw.trim() ? raw.trim() : null
}

export function readPelagoApprovalMatterTitle(
  payload: Record<string, unknown> | null | undefined
): string | null {
  const raw = payload?.matterTitle
  return typeof raw === 'string' && raw.trim() ? raw.trim() : null
}

export function readPelagoApprovalBoundaryDetail(
  payload: Record<string, unknown> | null | undefined
): PelagoApprovalBoundaryDetail | null {
  const raw = payload?.boundaryDetail
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null
  }
  const rec = raw as Record<string, unknown>
  if (!isPelagoBoundaryActionKind(rec.actionKind)) {
    return null
  }
  const target =
    typeof rec.target === 'string' && rec.target.trim() ? rec.target.trim() : undefined
  const branch =
    typeof rec.branch === 'string' && rec.branch.trim() ? rec.branch.trim() : undefined
  const fileCount =
    typeof rec.fileCount === 'number' && Number.isInteger(rec.fileCount) && rec.fileCount > 0
      ? rec.fileCount
      : undefined
  const detail =
    typeof rec.detail === 'string' && rec.detail.trim() ? rec.detail.trim() : undefined
  return {
    actionKind: rec.actionKind,
    ...(target ? { target } : {}),
    ...(branch ? { branch } : {}),
    ...(fileCount !== undefined ? { fileCount } : {}),
    ...(detail ? { detail } : {})
  }
}
