// Plain-language localized copy builders for employee readiness, company tools, and schedule/model findings.
import type { Translate } from '@/i18n/use-translate'
import type {
  PelagoRestartCheckActionTarget,
  PelagoRestartCheckFinding
} from '../../../../shared/ztc-bots/pelago-restart-check-contract'
import type { PelagoStorageDatabaseCategory } from '../../../../shared/ztc-bots/pelago-storage-reclaim-contract'
import type { RestartCheckFindingCopy } from './pelago-restart-check-copy'

export function formatRestartCheckDbArea(
  area: PelagoStorageDatabaseCategory | null | undefined,
  t: Translate
): string {
  switch (area) {
    case 'company-org':
      return t('pelago.restartCheck.dbArea.company-org', 'Company and team records')
    case 'pipelines':
      return t('pelago.restartCheck.dbArea.pipelines', 'Workflow records')
    case 'artifacts':
      return t('pelago.restartCheck.dbArea.artifacts', 'Deliverable records')
    case 'cards':
      return t('pelago.restartCheck.dbArea.cards', 'Home card records')
    case 'model-routing':
      return t('pelago.restartCheck.dbArea.model-routing', 'Model usage records')
    case 'search-index':
      return t('pelago.restartCheck.dbArea.search-index', 'History search index')
    case 'session-journal':
      return t('pelago.restartCheck.dbArea.session-journal', 'Chat history')
    case 'profile-state':
      return t('pelago.restartCheck.dbArea.profile-state', 'App settings data')
    case 'orchestration':
      return t('pelago.restartCheck.dbArea.orchestration', 'Task coordination records')
    case 'bot-runtime':
      return t('pelago.restartCheck.dbArea.bot-runtime', 'Employee activity records')
    default:
      return t('pelago.restartCheck.dbArea.other', 'Local data file')
  }
}

export function formatExtraRestartCheckActionLabel(
  target: Extract<
    PelagoRestartCheckActionTarget,
    {
      kind:
        | 'agents_settings'
        | 'accounts_settings'
        | 'model_routing'
        | 'employee_settings'
        | 'company_tools'
    }
  >,
  t: Translate
): string {
  switch (target.kind) {
    case 'agents_settings':
      return t('pelago.restartCheck.action.openAgents', 'Open program settings')
    case 'accounts_settings':
      return t('pelago.restartCheck.action.openAccounts', 'Sign in')
    case 'model_routing':
      return t('pelago.restartCheck.action.openModelRouting', 'Open Model Routing Center')
    case 'employee_settings':
      return t('pelago.restartCheck.action.openEmployeeSettings', 'Open employee settings')
    case 'company_tools':
      if (target.subTab === 'vault') {
        return t('pelago.restartCheck.action.openSharedTools', 'Open shared tools')
      }
      if (target.subTab === 'providers') {
        return t('pelago.restartCheck.action.openServices', 'Reconnect')
      }
      return t('pelago.restartCheck.action.openTools', 'Open tools')
  }
}

export function formatExtraRestartCheckFindingCopy(
  finding: PelagoRestartCheckFinding,
  actionLabel: string,
  t: Translate
): RestartCheckFindingCopy | null {
  const name = finding.subjectName
  const step = finding.stepName ?? ''
  const rel = finding.relatedName ?? ''
  const count = Math.max(1, finding.affectedCount ?? 1)

  switch (finding.kind) {
    case 'automation_missing_model':
      return {
        subject: t('pelago.restartCheck.subject.scheduledTask', 'Scheduled task “{{name}}”', { name }),
        problem: t(
          'pelago.restartCheck.problem.automationMissingModel',
          'Selected model is disabled or missing in Model Routing Center, so it will fail.'
        ),
        actionLabel
      }
    case 'automation_invalid_next_run':
      return {
        subject: t('pelago.restartCheck.subject.scheduledTask', 'Scheduled task “{{name}}”', { name }),
        problem: t(
          'pelago.restartCheck.problem.automationInvalidNextRun',
          'Next run time cannot be calculated, so it will not start on schedule.'
        ),
        actionLabel
      }
    case 'workflow_step_missing_model':
      return {
        subject: t('pelago.restartCheck.subject.workflow', 'Workflow “{{name}}”', { name }),
        problem: t(
          'pelago.restartCheck.problem.workflowStepMissingModel',
          'Step “{{step}}” uses a disabled or missing model in Model Routing Center, so it will fail there.',
          { step }
        ),
        actionLabel
      }
    case 'workflow_invalid_next_run':
      return {
        subject: t('pelago.restartCheck.subject.workflow', 'Workflow “{{name}}”', { name }),
        problem: t(
          'pelago.restartCheck.problem.workflowInvalidNextRun',
          'Next scheduled run time cannot be calculated, so it will not start on schedule.'
        ),
        actionLabel
      }
    case 'paused_employee_blocks_work':
      return {
        subject: t('pelago.restartCheck.subject.employee', 'Employee “{{name}}”', { name }),
        problem: t(
          'pelago.restartCheck.problem.pausedEmployeeBlocksWork',
          'Paused, so {{count}} scheduled task(s) or workflow(s) will not run.',
          { count }
        ),
        actionLabel
      }
    case 'employee_program_missing':
      return {
        subject: name,
        problem:
          count > 1
            ? t(
                'pelago.restartCheck.problem.employeeProgramMissingMany',
                'Not installed, affecting {{count}} employees.',
                { count }
              )
            : t(
                'pelago.restartCheck.problem.employeeProgramMissingOne',
                'Not installed, so “{{employee}}” cannot start.',
                { employee: rel || name }
              ),
        actionLabel
      }
    case 'employee_not_signed_in':
      return {
        subject: name,
        problem:
          count > 1
            ? t(
                'pelago.restartCheck.problem.employeeNotSignedInMany',
                'Not signed in, affecting {{count}} employees.',
                { count }
              )
            : t(
                'pelago.restartCheck.problem.employeeNotSignedInOne',
                'Not signed in, so “{{employee}}” cannot work.',
                { employee: rel || name }
              ),
        actionLabel
      }
    case 'employee_model_missing':
      return {
        subject: name,
        problem:
          count > 1
            ? t(
                'pelago.restartCheck.problem.employeeModelMissingMany',
                'Model is disabled or removed, affecting {{count}} employees.',
                { count }
              )
            : t(
                'pelago.restartCheck.problem.employeeModelMissingOne',
                'Model is disabled or removed, so “{{employee}}” cannot run.',
                { employee: rel || name }
              ),
        actionLabel
      }
    case 'employee_provider_no_key':
      return {
        subject:
          name === 'Model Routing Center'
            ? t('pelago.restartCheck.subject.modelRouting', 'Model Routing Center')
            : name,
        problem:
          count > 1
            ? t(
                'pelago.restartCheck.problem.employeeProviderNoKeyMany',
                'No usable key, affecting {{count}} employees.',
                { count }
              )
            : t(
                'pelago.restartCheck.problem.employeeProviderNoKeyOne',
                'No usable key, so “{{employee}}” cannot send requests.',
                { employee: rel || name }
              ),
        actionLabel
      }
    case 'company_tool_mcp_failed':
      return {
        subject: t('pelago.restartCheck.subject.externalTool', 'Tool “{{name}}”', { name }),
        problem: t(
          'pelago.restartCheck.problem.companyToolMcpFailed',
          'Failed its last check or needs sign-in, so employees cannot use it.'
        ),
        actionLabel
      }
    case 'company_tool_api_failed':
      return {
        subject: t('pelago.restartCheck.subject.webService', 'Web service “{{name}}”', { name }),
        problem: t(
          'pelago.restartCheck.problem.companyToolApiFailed',
          'Missing key or failed its last check, so calls will fail.'
        ),
        actionLabel
      }
    case 'company_tool_server_failed':
      return {
        subject: t('pelago.restartCheck.subject.sharedServer', 'Server “{{name}}”', { name }),
        problem: t(
          'pelago.restartCheck.problem.companyToolServerFailed',
          'Missing login or failed its last check, so employees cannot connect.'
        ),
        actionLabel
      }
    case 'company_tool_google_disconnected':
      return {
        subject: 'Google',
        problem: t(
          'pelago.restartCheck.problem.companyToolGoogleDisconnected',
          'Account disconnected. Sign in again so employees can use it.'
        ),
        actionLabel
      }
    case 'employee_tool_sign_in_required':
      return {
        subject: t('pelago.restartCheck.subject.employee', 'Employee “{{name}}”', { name }),
        problem: rel
          ? t(
              'pelago.restartCheck.problem.employeeToolSignInRequiredNamed',
              'External tool “{{tool}}” needs sign-in before it can run.',
              { tool: rel }
            )
          : t(
              'pelago.restartCheck.problem.employeeToolSignInRequired',
              'An external tool needs sign-in before it can run.'
            ),
        actionLabel
      }
    default:
      return null
  }
}
