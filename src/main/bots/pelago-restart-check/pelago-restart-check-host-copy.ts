// Host-side trilingual plain-language formatters for post-restart self-check findings.
import type { PelagoDigestLocale } from '../../../shared/ztc-bots/pelago-operating-digest-rpc'
import type {
  PelagoRestartCheckActionTarget,
  PelagoRestartCheckFinding,
  PelagoRestartCheckKind,
  PelagoRestartCheckSkippedDb,
  PelagoRestartCheckUncheckedPart
} from '../../../shared/ztc-bots/pelago-restart-check-contract'
import type { PelagoStorageDatabaseCategory } from '../../../shared/ztc-bots/pelago-storage-reclaim-contract'
import {
  formatExtraActionHintHost,
  formatExtraRestartCheckFindingHost
} from './pelago-restart-check-host-readiness-format'
import {
  RESTART_CHECK_READINESS_COPY,
  type ExtraRestartCheckFindingKind
} from './pelago-restart-check-host-readiness-tables'
import {
  RESTART_CHECK_HOST_COPY,
  type RestartCheckHostActionKey,
  type RestartCheckHostSubjectKey
} from './pelago-restart-check-host-tables'

export type HostRestartCheckFindingCopy = {
  subject: string
  problem: string
  whereToFix: string
}

type BaseRestartCheckKind = Exclude<PelagoRestartCheckKind, ExtraRestartCheckFindingKind>

const FINDING_SUBJECT_KEY: Readonly<Record<BaseRestartCheckKind, RestartCheckHostSubjectKey | 'dbArea'>> = {
  event_rule_missing_employee: 'eventRule',
  event_rule_missing_department: 'eventRule',
  event_rule_missing_workflow: 'eventRule',
  event_rule_missing_automation: 'eventRule',
  automation_missing_employee: 'automation',
  scheduled_task_missing_employee: 'scheduledTask',
  workflow_step_missing_employee: 'workflow',
  workflow_step_missing_department: 'workflow',
  workflow_step_missing_workflow: 'workflow',
  workflow_owner_missing_employee: 'workflow',
  department_missing_head: 'department',
  department_missing_parent: 'department',
  reporting_missing_manager: 'employee',
  reporting_missing_department: 'employee',
  stuck_delegation_missing_session: 'delegation',
  stuck_delegation_missing_employee: 'delegation',
  stuck_delegation_paused_employee: 'delegation',
  stuck_workflow_run: 'workflowRun',
  stale_workflow_gate_approval: 'approval',
  db_integrity_failed: 'dbArea',
  db_foreign_key_failed: 'dbArea',
  db_schema_newer: 'dbArea'
}

function fillTemplate(template: string, values: Readonly<Record<string, string>>): string {
  return template.replace(/\{\{(\w+)\}\}/g, (slot, name: string) =>
    Object.hasOwn(values, name) ? values[name]! : slot
  )
}

type BaseRestartCheckActionTarget = Exclude<
  PelagoRestartCheckActionTarget,
  {
    kind:
      | 'agents_settings'
      | 'accounts_settings'
      | 'model_routing'
      | 'employee_settings'
      | 'company_tools'
  }
>

function actionHintKey(target: BaseRestartCheckActionTarget): RestartCheckHostActionKey {
  if (target.kind === 'workflow') {
    return target.runId ? 'workflow_run' : 'workflow'
  }
  return target.kind
}

export function formatRestartCheckDbAreaHost(
  area: PelagoStorageDatabaseCategory | null | undefined,
  locale: PelagoDigestLocale = 'en'
): string {
  const { dbAreas } = RESTART_CHECK_HOST_COPY[locale]
  return area ? (dbAreas[area] ?? dbAreas.other) : dbAreas.other
}

export function formatRestartCheckActionHintHost(
  target: PelagoRestartCheckActionTarget,
  locale: PelagoDigestLocale = 'en'
): string {
  if (
    target.kind === 'agents_settings' ||
    target.kind === 'accounts_settings' ||
    target.kind === 'model_routing' ||
    target.kind === 'employee_settings' ||
    target.kind === 'company_tools'
  ) {
    return formatExtraActionHintHost(target, locale)
  }
  return RESTART_CHECK_HOST_COPY[locale].actionHints[actionHintKey(target)]
}

export function formatRestartCheckFindingHost(
  finding: PelagoRestartCheckFinding,
  clean: (raw: string | null | undefined, max?: number) => string,
  locale: PelagoDigestLocale = 'en'
): HostRestartCheckFindingCopy {
  const extra = formatExtraRestartCheckFindingHost(finding, clean, locale)
  if (extra) {
    return {
      ...extra,
      whereToFix: formatRestartCheckActionHintHost(finding.actionTarget, locale)
    }
  }
  const copy = RESTART_CHECK_HOST_COPY[locale]
  const name = clean(finding.subjectName, 60) || copy.unnamed
  const step = clean(finding.stepName, 48) || copy.someStep
  const employee = clean(finding.relatedName, 48) || name
  const baseKind = finding.kind as BaseRestartCheckKind
  const subjectKey = FINDING_SUBJECT_KEY[baseKind]
  const subject =
    subjectKey === 'dbArea'
      ? formatRestartCheckDbAreaHost(finding.dbArea, locale)
      : fillTemplate(copy.subjects[subjectKey], { name })
  const problem = fillTemplate(copy.problems[baseKind], { step, employee })
  return {
    subject,
    problem,
    whereToFix: formatRestartCheckActionHintHost(finding.actionTarget, locale)
  }
}

export function formatRestartCheckUncheckedLabelsHost(
  uncheckedParts: readonly PelagoRestartCheckUncheckedPart[],
  skippedDatabases: readonly PelagoRestartCheckSkippedDb[],
  locale: PelagoDigestLocale = 'en'
): string[] {
  const copy = RESTART_CHECK_HOST_COPY[locale]
  const extraSources = RESTART_CHECK_READINESS_COPY[locale].uncheckedSources
  const labels = new Set<string>()
  for (const part of uncheckedParts) {
    if (part.source === 'databases') {
      if (skippedDatabases.length > 0) {
        for (const db of skippedDatabases) {
          labels.add(formatRestartCheckDbAreaHost(db.dbArea, locale))
        }
      } else {
        labels.add(copy.dbAreas.other)
      }
    } else if (
      part.source === 'model_routing' ||
      part.source === 'employee_readiness' ||
      part.source === 'company_tools'
    ) {
      labels.add(extraSources[part.source])
    } else {
      labels.add(copy.uncheckedSources[part.source])
    }
  }
  return [...labels]
}
