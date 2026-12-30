// Localized 4-line approval sheet formatting for `automation.limits.update` proposals (EN / ZH / ZH-Hant).
import {
  formatAutomationUsd,
  type AutomationLimitField
} from '../automations/automation-limits'
import type { AutomationLimitFieldChange } from '../automations/automation-limits-policy'
import type {
  ApprovalTranslateFn,
  PelagoApprovalSheetLines
} from './pelago-approval-boundary-copy'

export const AUTOMATION_LIMITS_APPROVAL_WORDS: Record<string, readonly [string, string, string]> = {
  'ztc.org.approvalLimits.headline': [
    '{{actor}} asks to relax limits on "{{task}}"',
    '{{actor}} 请求放宽「{{task}}」的限制',
    '{{actor}} 請求放寬「{{task}}」的限制'
  ],
  'ztc.org.approvalLimits.crossingLabel': ['Wants to change', '请求修改', '請求修改'],
  'ztc.org.approvalLimits.field.maxRunCostUsd': [
    'Per-run cost cap',
    '单次费用上限',
    '單次費用上限'
  ],
  'ztc.org.approvalLimits.field.maxDailyCostUsd': [
    'Daily cost cap',
    '每日费用上限',
    '每日費用上限'
  ],
  'ztc.org.approvalLimits.field.maxRunDurationMinutes': [
    'Max run time',
    '单次最长运行时间',
    '單次最長執行時間'
  ],
  'ztc.org.approvalLimits.field.preventOverlap': [
    'Only run one at a time',
    '同时只跑一个',
    '同時只跑一個'
  ],
  'ztc.org.approvalLimits.value.none': ['No limit', '不设上限', '不設上限'],
  'ztc.org.approvalLimits.value.on': ['On', '开启', '開啟'],
  'ztc.org.approvalLimits.value.off': ['Off', '关闭', '關閉'],
  'ztc.org.approvalLimits.value.minutes': ['{{minutes}} min', '{{minutes}} 分钟', '{{minutes}} 分鐘'],
  'ztc.org.approvalLimits.changeItem': [
    '{{field}}: {{from}} -> {{to}}',
    '{{field}}：{{from}} -> {{to}}',
    '{{field}}：{{from}} -> {{to}}'
  ],
  'ztc.org.approvalLimits.separator': ['; ', '；', '；'],
  'ztc.org.approvalLimits.scope': [
    'Updates only these limit settings on "{{task}}".',
    '仅修改「{{task}}」的以上上限设置。',
    '僅修改「{{task}}」的以上上限設定。'
  ]
}

export function isAutomationLimitsPayload(payload: Record<string, unknown> | null): boolean {
  if (!payload) {
    return false
  }
  return (
    payload.kind === 'automation_limits' ||
    (Array.isArray(payload.changes) && typeof payload.automationName === 'string') ||
    (Array.isArray(payload.loosenedFields) && typeof payload.automationName === 'string')
  )
}

function readChanges(payload: Record<string, unknown>): AutomationLimitFieldChange[] {
  if (!Array.isArray(payload.changes)) {
    return []
  }
  const out: AutomationLimitFieldChange[] = []
  for (const raw of payload.changes) {
    if (!raw || typeof raw !== 'object') {
      continue
    }
    const entry = raw as Record<string, unknown>
    const field = entry.field
    if (
      field !== 'maxRunCostUsd' &&
      field !== 'maxDailyCostUsd' &&
      field !== 'maxRunDurationMinutes' &&
      field !== 'preventOverlap'
    ) {
      continue
    }
    const toVal = (v: unknown): number | boolean | null =>
      typeof v === 'number' || typeof v === 'boolean' ? v : null
    out.push({ field, before: toVal(entry.before), after: toVal(entry.after) })
  }
  return out
}

function formatLimitFieldValue(
  field: AutomationLimitField,
  value: number | boolean | null,
  t: ApprovalTranslateFn
): string {
  if (field === 'preventOverlap') {
    return value === false
      ? t('ztc.org.approvalLimits.value.off', AUTOMATION_LIMITS_APPROVAL_WORDS['ztc.org.approvalLimits.value.off']![0])
      : t('ztc.org.approvalLimits.value.on', AUTOMATION_LIMITS_APPROVAL_WORDS['ztc.org.approvalLimits.value.on']![0])
  }
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return t(
      'ztc.org.approvalLimits.value.none',
      AUTOMATION_LIMITS_APPROVAL_WORDS['ztc.org.approvalLimits.value.none']![0]
    )
  }
  if (field === 'maxRunDurationMinutes') {
    return t(
      'ztc.org.approvalLimits.value.minutes',
      AUTOMATION_LIMITS_APPROVAL_WORDS['ztc.org.approvalLimits.value.minutes']![0],
      { minutes: Math.floor(value) }
    )
  }
  return formatAutomationUsd(value)
}

export function formatAutomationLimitsChangesList(
  payload: Record<string, unknown>,
  t: ApprovalTranslateFn
): string {
  const changes = readChanges(payload)
  const sep = t(
    'ztc.org.approvalLimits.separator',
    AUTOMATION_LIMITS_APPROVAL_WORDS['ztc.org.approvalLimits.separator']![0]
  )
  if (changes.length > 0) {
    return changes
      .map((change) => {
        const fieldKey = `ztc.org.approvalLimits.field.${change.field}`
        const fieldLabel = t(
          fieldKey,
          AUTOMATION_LIMITS_APPROVAL_WORDS[fieldKey]?.[0] ?? change.field
        )
        const from = formatLimitFieldValue(change.field, change.before, t)
        const to = formatLimitFieldValue(change.field, change.after, t)
        return t(
          'ztc.org.approvalLimits.changeItem',
          AUTOMATION_LIMITS_APPROVAL_WORDS['ztc.org.approvalLimits.changeItem']![0],
          { field: fieldLabel, from, to }
        )
      })
      .join(sep)
  }
  const fields = Array.isArray(payload.loosenedFields) ? payload.loosenedFields : []
  if (fields.length > 0) {
    return fields
      .map((raw) => {
        const field = String(raw)
        const fieldKey = `ztc.org.approvalLimits.field.${field}`
        return t(fieldKey, AUTOMATION_LIMITS_APPROVAL_WORDS[fieldKey]?.[0] ?? field)
      })
      .join(sep)
  }
  return t('ztc.org.approvalLimits.field.maxRunCostUsd', 'Per-run cost cap')
}

export function formatAutomationLimitsApprovalFourLines(
  input: {
    actorName: string
    payload: Record<string, unknown>
    taskTitle?: string | null
  },
  t: ApprovalTranslateFn
): PelagoApprovalSheetLines {
  const actor = input.actorName.trim() || 'AI Employee'
  const taskName =
    (typeof input.payload.automationName === 'string' && input.payload.automationName.trim()) ||
    input.taskTitle?.trim() ||
    t('ztc.org.approvalSheet.currentChat', 'This chat')
  const rawPurpose = input.payload.purpose ?? input.payload.reason
  const employeePurpose =
    typeof rawPurpose === 'string' && rawPurpose.trim() ? rawPurpose.trim() : null

  return {
    headline: t(
      'ztc.org.approvalLimits.headline',
      AUTOMATION_LIMITS_APPROVAL_WORDS['ztc.org.approvalLimits.headline']![0],
      { actor, task: taskName }
    ),
    whoLabel: t('ztc.org.approvalSheet.who', 'Who'),
    who: actor,
    matterLabel: t('ztc.org.approvalSheet.matter', 'For'),
    matter: taskName,
    crossingLabel: t(
      'ztc.org.approvalLimits.crossingLabel',
      AUTOMATION_LIMITS_APPROVAL_WORDS['ztc.org.approvalLimits.crossingLabel']![0]
    ),
    crossing: formatAutomationLimitsChangesList(input.payload, t),
    reasonLabel: t('ztc.org.approvalSheet.employeeReason', "Employee's reason"),
    reason: employeePurpose
      ? t('ztc.org.approvalSheet.employeeClaims', 'Employee says: {{reason}}', {
          reason: employeePurpose
        })
      : t('ztc.org.approvalSheet.noEmployeeReason', 'The employee did not give a reason.'),
    hasEmployeeReason: employeePurpose !== null,
    scopeLabel: t('ztc.org.approvalSheet.scope', 'Approval covers'),
    scope: t(
      'ztc.org.approvalLimits.scope',
      AUTOMATION_LIMITS_APPROVAL_WORDS['ztc.org.approvalLimits.scope']![0],
      { task: taskName }
    )
  }
}
