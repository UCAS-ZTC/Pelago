// Puts the readiness, tool and schedule findings into words from the three-language table.
import type { PelagoDigestLocale } from '../../../shared/ztc-bots/pelago-operating-digest-rpc'
import type {
  PelagoRestartCheckActionTarget,
  PelagoRestartCheckFinding
} from '../../../shared/ztc-bots/pelago-restart-check-contract'
import {
  RESTART_CHECK_READINESS_COPY,
  type ExtraRestartCheckFindingKind,
  type ReadinessCopyTable,
  type ReadinessProblemKey
} from './pelago-restart-check-host-readiness-tables'

export function fillReadinessCopy(
  template: string,
  values: Readonly<Record<string, string | number>>
): string {
  return template.replace(/\{\{(\w+)\}\}/g, (whole, key: string) => String(values[key] ?? whole))
}

export function formatExtraActionHintHost(
  target: Extract<
    PelagoRestartCheckActionTarget,
    { kind: 'agents_settings' | 'accounts_settings' | 'model_routing' | 'employee_settings' | 'company_tools' }
  >,
  locale: PelagoDigestLocale
): string {
  const table = RESTART_CHECK_READINESS_COPY[locale].actionHints
  if (target.kind === 'company_tools') {
    return target.subTab === 'vault'
      ? table.company_tools_vault
      : target.subTab === 'providers'
        ? table.company_tools_providers
        : table.company_tools_mcp
  }
  return table[target.kind]
}

const SUBJECT_OF: Readonly<
  Record<ExtraRestartCheckFindingKind, keyof ReadinessCopyTable['subjects'] | 'plain'>
> = {
  automation_missing_model: 'task',
  automation_invalid_next_run: 'task',
  workflow_step_missing_model: 'workflow',
  workflow_invalid_next_run: 'workflow',
  paused_employee_blocks_work: 'employee',
  employee_program_missing: 'plain',
  employee_not_signed_in: 'plain',
  employee_model_missing: 'plain',
  employee_provider_no_key: 'plain',
  company_tool_mcp_failed: 'tool',
  company_tool_api_failed: 'webService',
  company_tool_server_failed: 'server',
  company_tool_google_disconnected: 'plain',
  employee_tool_sign_in_required: 'employee'
}

function isReadinessKind(kind: PelagoRestartCheckFinding['kind']): kind is ExtraRestartCheckFindingKind {
  return Object.hasOwn(SUBJECT_OF, kind)
}

function problemKeyOf(
  kind: ExtraRestartCheckFindingKind,
  count: number,
  tool: string
): ReadinessProblemKey {
  switch (kind) {
    case 'employee_program_missing':
    case 'employee_not_signed_in':
    case 'employee_model_missing':
    case 'employee_provider_no_key':
      return count > 1 ? `${kind}_many` : kind
    case 'employee_tool_sign_in_required':
      return tool ? kind : 'employee_tool_sign_in_required_unnamed'
    default:
      return kind
  }
}

export function formatExtraRestartCheckFindingHost(
  finding: PelagoRestartCheckFinding,
  clean: (raw: string | null | undefined, max?: number) => string,
  locale: PelagoDigestLocale
): { subject: string; problem: string } | null {
  const { kind } = finding
  if (!isReadinessKind(kind)) {
    return null
  }
  const copy = RESTART_CHECK_READINESS_COPY[locale]
  const name = clean(finding.subjectName, 60) || copy.unnamed
  const related = clean(finding.relatedName, 48)
  const count = Math.max(1, finding.affectedCount ?? 1)
  const place = SUBJECT_OF[kind]
  const plain =
    kind === 'employee_provider_no_key' && name === RESTART_CHECK_READINESS_COPY.en.subjects.modelRouting
      ? copy.subjects.modelRouting
      : name
  return {
    subject: place === 'plain' ? plain : fillReadinessCopy(copy.subjects[place], { name }),
    problem: fillReadinessCopy(copy.problems[finding.restsSince ? 'company_tool_mcp_rests' : problemKeyOf(kind, count, related)], {
      count,
      who: related || name,
      tool: related,
      step: clean(finding.stepName, 48) || copy.aStep
    })
  }
}
