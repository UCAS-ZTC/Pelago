// Plain-language 4-line approval sheet formatter shared by Desktop UI, Manager prompts, and IM Bridge.
import {
  PELAGO_BOUNDARY_HEADLINE_COPY,
  readPelagoApprovalBoundary,
  readPelagoApprovalBoundaryDetail,
  readPelagoApprovalBoundaryTarget,
  readPelagoApprovalMatterTitle,
  type PelagoApprovalBoundary,
  type PelagoApprovalBoundaryDetail,
  type PelagoBoundaryActionKind
} from './pelago-approval-boundary'
import {
  ACTION_HEADLINE_KEYS,
  BOUNDARY_ACTION_KEYS,
  BOUNDARY_DETAIL_KEYS,
  BOUNDARY_HEADLINE_WORDS,
  BOUNDARY_SHEET_WORDS
} from './pelago-approval-boundary-words'
import {
  AUTOMATION_LIMITS_APPROVAL_WORDS,
  formatAutomationLimitsApprovalFourLines,
  isAutomationLimitsPayload
} from './pelago-automation-limits-approval-copy'

export type ApprovalCopyLocale = 'en' | 'zh' | 'zh-Hant'

export type ApprovalTranslateFn = (
  key: string,
  defaultValue: string,
  options?: Record<string, unknown>
) => string

export type PelagoApprovalSheetLines = {
  headline: string
  whoLabel: string
  who: string
  matterLabel: string
  matter: string
  crossingLabel: string
  crossing: string
  reasonLabel: string
  reason: string
  hasEmployeeReason: boolean
  scopeLabel: string
  scope: string
}

const DEFAULT_ACTION_FOR_BOUNDARY: Record<PelagoApprovalBoundary, PelagoBoundaryActionKind> = {
  outward: 'web_send',
  lasting_delete: 'lasting_delete',
  outside_folder: 'outside_folder_read',
  outside_tool: 'outside_tool',
  system: 'system_change',
  secret: 'secret_read',
  skip_step: 'skip_step',
  unclear: 'unclear'
}

function interpolate(template: string, vars?: Record<string, unknown>): string {
  if (!vars) {
    return template
  }
  return template.replace(/\{\{(\w+)\}\}/g, (_, key: string) =>
    vars[key] === undefined || vars[key] === null ? '' : String(vars[key])
  )
}

/** Builds a pure trilingual translate function for main-process / IM / manager rendering. */
export function makeApprovalLocaleTranslate(locale: ApprovalCopyLocale = 'en'): ApprovalTranslateFn {
  const index = locale === 'zh' ? 1 : locale === 'zh-Hant' ? 2 : 0
  return (key, defaultValue, vars) => {
    if (key.startsWith('ztc.org.boundaryAsk.')) {
      const boundary = key.slice('ztc.org.boundaryAsk.'.length) as PelagoApprovalBoundary
      const entry = BOUNDARY_SHEET_WORDS[key] ?? BOUNDARY_HEADLINE_WORDS[boundary]
      return interpolate(entry ? entry[index] : defaultValue, vars)
    }
    const entry = BOUNDARY_SHEET_WORDS[key] ?? AUTOMATION_LIMITS_APPROVAL_WORDS[key]
    return interpolate(entry ? entry[index] : defaultValue, vars)
  }
}

const WEB_OUTSIDE_TOOL_TARGET_RE =
  /^(?:web|browser|controlled web access(?:\s*\([^)]*\))?|controlled built-in browser|web_search|web_fetch|web_read|browser_open)$/i

function localizeOutsideToolTarget(
  rawTarget: string | undefined,
  t: ApprovalTranslateFn
): string | undefined {
  if (!rawTarget) {
    return undefined
  }
  return WEB_OUTSIDE_TOOL_TARGET_RE.test(rawTarget.trim())
    ? t('ztc.org.outsideTool.web', BOUNDARY_SHEET_WORDS['ztc.org.outsideTool.web']![0])
    : rawTarget
}

/** An address of this computer, with or without a port: nothing outside is meant. */
const isOnThisComputer = (target: string | undefined): boolean =>
  /^(?:127(?:\.\d{1,3}){3}|localhost|\[?::1\]?)(?::\d+)?$/i.test(target?.trim() ?? '')

export function formatBoundaryCrossing(
  detail: PelagoApprovalBoundaryDetail | null,
  boundary: PelagoApprovalBoundary | null,
  fallbackTarget: string | null,
  t: ApprovalTranslateFn
): string {
  const effective: PelagoApprovalBoundaryDetail = detail ?? {
    actionKind: boundary ? DEFAULT_ACTION_FOR_BOUNDARY[boundary] : 'workspace_work',
    ...(fallbackTarget ? { target: fallbackTarget } : {})
  }
  const rawTarget = effective.target ?? fallbackTarget ?? undefined
  const target =
    effective.actionKind === 'outside_tool' ? localizeOutsideToolTarget(rawTarget, t) : rawTarget
  if (effective.actionKind === 'git_push') {
    if (effective.fileCount && target && effective.branch) {
      return t(
        'ztc.org.boundaryCross.gitPushFilesBranch',
        BOUNDARY_SHEET_WORDS['ztc.org.boundaryCross.gitPushFilesBranch']![0],
        { count: effective.fileCount, target, branch: effective.branch }
      )
    }
    if (effective.fileCount && target) {
      return t(
        'ztc.org.boundaryCross.gitPushFiles',
        BOUNDARY_SHEET_WORDS['ztc.org.boundaryCross.gitPushFiles']![0],
        { count: effective.fileCount, target }
      )
    }
    if (target && effective.branch) {
      return t(
        'ztc.org.boundaryCross.gitPushBranch',
        BOUNDARY_SHEET_WORDS['ztc.org.boundaryCross.gitPushBranch']![0],
        { target, branch: effective.branch }
      )
    }
    if (target) {
      return t(
        'ztc.org.boundaryCross.gitPushTarget',
        BOUNDARY_SHEET_WORDS['ztc.org.boundaryCross.gitPushTarget']![0],
        { target }
      )
    }
    return t(
      'ztc.org.boundaryCross.gitPush',
      BOUNDARY_SHEET_WORDS['ztc.org.boundaryCross.gitPush']![0]
    )
  }
  const detailKey = BOUNDARY_DETAIL_KEYS[effective.actionKind]
  if (detailKey && target && effective.detail) {
    return t(detailKey, BOUNDARY_SHEET_WORDS[detailKey]![0], { target, detail: effective.detail })
  }
  if (effective.actionKind === 'web_send' && isOnThisComputer(target)) {
    const key = 'ztc.org.boundaryCross.webLocalTarget'
    return t(key, BOUNDARY_SHEET_WORDS[key]![0], { target })
  }
  const [withKey, withoutKey] = BOUNDARY_ACTION_KEYS[effective.actionKind]
  return target
    ? t(withKey, BOUNDARY_SHEET_WORDS[withKey]![0], { target })
    : t(withoutKey, BOUNDARY_SHEET_WORDS[withoutKey]![0])
}

/** What kind of matter it is; null when the payload names none. */
export function boundaryHeadline(
  payload: Record<string, unknown> | null,
  actor: string,
  t: ApprovalTranslateFn
): string | null {
  const boundary = readPelagoApprovalBoundary(payload)
  const detail = readPelagoApprovalBoundaryDetail(payload)
  const isLocal = detail?.actionKind === 'web_send' && isOnThisComputer(detail.target)
  const key = isLocal ? 'ztc.org.boundaryAsk.localProgram' : detail && ACTION_HEADLINE_KEYS[detail.actionKind]
  if (key) {
    return t(key, BOUNDARY_SHEET_WORDS[key]![0], { actor })
  }
  return boundary ? t(`ztc.org.boundaryAsk.${boundary}`, PELAGO_BOUNDARY_HEADLINE_COPY[boundary], { actor }) : null
}

function formatScopeSentence(
  payload: Record<string, unknown> | null,
  detail: PelagoApprovalBoundaryDetail | null,
  target: string | null,
  t: ApprovalTranslateFn
): string {
  if (payload?.kind === 'matter_request') {
    return t('ztc.org.matter.request', BOUNDARY_SHEET_WORDS['ztc.org.matter.request']![0])
  }
  const scope = typeof payload?.matterScope === 'string' ? payload.matterScope : null
  if (!scope) {
    return t('ztc.org.approvalSheet.onceOnly', 'This time only.')
  }
  if (scope === 'outward' && detail?.actionKind === 'git_push' && target && detail.branch) {
    return t(
      'ztc.org.matter.gitPushBranch',
      BOUNDARY_SHEET_WORDS['ztc.org.matter.gitPushBranch']![0],
      { target, branch: detail.branch }
    )
  }
  if (scope === 'server') {
    return t('ztc.org.matter.server', BOUNDARY_SHEET_WORDS['ztc.org.matter.server']![0])
  }
  const targetKey = `ztc.org.matter.${scope}Target`
  if (target && Object.hasOwn(BOUNDARY_SHEET_WORDS, targetKey)) {
    return t(targetKey, BOUNDARY_SHEET_WORDS[targetKey]![0], { target })
  }
  const plainKey = `ztc.org.matter.${scope}`
  if (Object.hasOwn(BOUNDARY_SHEET_WORDS, plainKey)) {
    return t(plainKey, BOUNDARY_SHEET_WORDS[plainKey]![0])
  }
  return t('ztc.org.approvalSheet.onceOnly', 'This time only.')
}

/** What an employee asked to skip or to use, by the name it has: `Workflow gate "Facts" (grounding)` is stored. */
function requestedName(payload: Record<string, unknown> | null): string | null {
  if (payload?.kind !== 'matter_request') {
    return null
  }
  if (payload.targetKind === 'tool_web' || payload.targetKind === 'tool_browser') {
    return 'web'
  }
  const stored = typeof payload.displayTarget === 'string' ? payload.displayTarget : ''
  const asked = typeof payload.what === 'string' ? payload.what.trim() : ''
  return /"([^"]+)"/.exec(stored)?.[1]?.trim() || asked || null
}

/** Formats the fixed 4-line sheet when the payload has new boundary metadata; returns null for legacy payloads. */
export function formatApprovalFourLines(
  input: {
    actorName: string
    payload: Record<string, unknown> | null
    taskTitle?: string | null
  },
  t: ApprovalTranslateFn
): PelagoApprovalSheetLines | null {
  if (input.payload && isAutomationLimitsPayload(input.payload)) {
    return formatAutomationLimitsApprovalFourLines(
      { actorName: input.actorName, payload: input.payload, taskTitle: input.taskTitle },
      t
    )
  }
  const boundary = readPelagoApprovalBoundary(input.payload)
  const detail = readPelagoApprovalBoundaryDetail(input.payload)
  if (!boundary && !detail) {
    return null
  }
  const target = readPelagoApprovalBoundaryTarget(input.payload) ?? requestedName(input.payload)
  const actor = input.actorName.trim() || 'AI Employee'
  const headline =
    boundaryHeadline(input.payload, actor, t) ??
    t('ztc.org.approvalAsk.shell', '{{actor}} asks to go ahead with a step', { actor })
  const payloadMatter = readPelagoApprovalMatterTitle(input.payload)
  const matter =
    (input.taskTitle?.trim() || payloadMatter) ??
    t('ztc.org.approvalSheet.currentChat', 'This chat')
  const rawPurpose =
    input.payload?.purpose ?? (input.payload?.kind === 'matter_request' ? input.payload.why : undefined)
  const employeePurpose =
    typeof rawPurpose === 'string' && rawPurpose.trim() ? rawPurpose.trim() : null
  return {
    headline,
    whoLabel: t('ztc.org.approvalSheet.who', 'Who'),
    who: actor,
    matterLabel: t('ztc.org.approvalSheet.matter', 'For'),
    matter,
    crossingLabel: t('ztc.org.approvalSheet.crossing', 'Wants to cross'),
    crossing: formatBoundaryCrossing(detail, boundary, target, t),
    reasonLabel: t('ztc.org.approvalSheet.employeeReason', "Employee's reason"),
    reason: employeePurpose
      ? t('ztc.org.approvalSheet.employeeClaims', 'Employee says: {{reason}}', {
          reason: employeePurpose
        })
      : t('ztc.org.approvalSheet.noEmployeeReason', 'The employee did not give a reason.'),
    hasEmployeeReason: employeePurpose !== null,
    scopeLabel: t('ztc.org.approvalSheet.scope', 'Approval covers'),
    scope: formatScopeSentence(input.payload, detail, target, t)
  }
}

export function formatApprovalFourLinesForLocale(
  input: {
    actorName: string
    payload: Record<string, unknown> | null
    taskTitle?: string | null
  },
  locale: ApprovalCopyLocale = 'en'
): PelagoApprovalSheetLines | null {
  return formatApprovalFourLines(input, makeApprovalLocaleTranslate(locale))
}
