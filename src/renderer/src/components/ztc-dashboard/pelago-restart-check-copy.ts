// Plain-language localized copy builders for post-restart self-check findings (zero internal jargon).
import type { Translate } from '@/i18n/use-translate'
import type {
  PelagoRestartCheckActionTarget,
  PelagoRestartCheckFinding
} from '../../../../shared/ztc-bots/pelago-restart-check-contract'
import type { PelagoStorageDatabaseCategory } from '../../../../shared/ztc-bots/pelago-storage-reclaim-contract'

export type RestartCheckFindingCopy = {
  subject: string
  problem: string
  actionLabel: string
}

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

function actionLabelFor(target: PelagoRestartCheckActionTarget, t: Translate): string {
  switch (target.kind) {
    case 'event_rule':
      return t('pelago.restartCheck.action.openRule', 'Open rule')
    case 'automation':
    case 'delegation':
      return t('pelago.restartCheck.action.openTask', 'Open task')
    case 'approval':
      return t('pelago.restartCheck.action.openApproval', 'Open approval')
    case 'workflow':
      return target.runId
        ? t('pelago.restartCheck.action.openRun', 'Open run')
        : t('pelago.restartCheck.action.openWorkflow', 'Open workflow')
    case 'org_department':
      return t('pelago.restartCheck.action.openTeam', 'Open team')
    case 'org_employee':
      return t('pelago.restartCheck.action.openEmployee', 'Open employee')
    case 'storage_settings':
      return t('pelago.restartCheck.action.openSettings', 'Open settings')
  }
}

export function formatRestartCheckFindingCopy(
  finding: PelagoRestartCheckFinding,
  t: Translate
): RestartCheckFindingCopy {
  const name = finding.subjectName
  const step = finding.stepName ?? ''
  const actionLabel = actionLabelFor(finding.actionTarget, t)

  switch (finding.kind) {
    case 'event_rule_missing_employee':
      return {
        subject: t('pelago.restartCheck.subject.eventRule', 'Event rule “{{name}}”', { name }),
        problem: t(
          'pelago.restartCheck.problem.eventRuleMissingEmployee',
          'The assigned employee is gone, so nobody will handle it when triggered.'
        ),
        actionLabel
      }
    case 'event_rule_missing_department':
      return {
        subject: t('pelago.restartCheck.subject.eventRule', 'Event rule “{{name}}”', { name }),
        problem: t(
          'pelago.restartCheck.problem.eventRuleMissingDepartment',
          'The target department is gone, so it cannot route to anyone when triggered.'
        ),
        actionLabel
      }
    case 'event_rule_missing_workflow':
      return {
        subject: t('pelago.restartCheck.subject.eventRule', 'Event rule “{{name}}”', { name }),
        problem: t(
          'pelago.restartCheck.problem.eventRuleMissingWorkflow',
          'The workflow it starts is gone, so triggering it will fail.'
        ),
        actionLabel
      }
    case 'event_rule_missing_automation':
      return {
        subject: t('pelago.restartCheck.subject.eventRule', 'Event rule “{{name}}”', { name }),
        problem: t(
          'pelago.restartCheck.problem.eventRuleMissingAutomation',
          'The task it starts is gone, so triggering it will fail.'
        ),
        actionLabel
      }
    case 'automation_missing_employee':
      return {
        subject: t('pelago.restartCheck.subject.automation', 'Automation “{{name}}”', { name }),
        problem: t(
          'pelago.restartCheck.problem.automationMissingEmployee',
          'The employee assigned to run it is gone, so it will not run.'
        ),
        actionLabel
      }
    case 'scheduled_task_missing_employee':
      return {
        subject: t('pelago.restartCheck.subject.scheduledTask', 'Scheduled task “{{name}}”', { name }),
        problem: t(
          'pelago.restartCheck.problem.scheduledTaskMissingEmployee',
          'The employee assigned to run it is gone, so it will not run on schedule.'
        ),
        actionLabel
      }
    case 'workflow_step_missing_employee':
      return {
        subject: t('pelago.restartCheck.subject.workflow', 'Workflow “{{name}}”', { name }),
        problem: t(
          'pelago.restartCheck.problem.workflowStepMissingEmployee',
          'Step “{{step}}” points to an employee who is gone, so the workflow will stop there.',
          { step }
        ),
        actionLabel
      }
    case 'workflow_step_missing_department':
      return {
        subject: t('pelago.restartCheck.subject.workflow', 'Workflow “{{name}}”', { name }),
        problem: t(
          'pelago.restartCheck.problem.workflowStepMissingDepartment',
          'Step “{{step}}” points to a department that is gone, so the workflow will stop there.',
          { step }
        ),
        actionLabel
      }
    case 'workflow_step_missing_workflow':
      return {
        subject: t('pelago.restartCheck.subject.workflow', 'Workflow “{{name}}”', { name }),
        problem: t(
          'pelago.restartCheck.problem.workflowStepMissingWorkflow',
          'Step “{{step}}” calls a sub-workflow that is gone, so the workflow will fail there.',
          { step }
        ),
        actionLabel
      }
    case 'workflow_owner_missing_employee':
      return {
        subject: t('pelago.restartCheck.subject.workflow', 'Workflow “{{name}}”', { name }),
        problem: t(
          'pelago.restartCheck.problem.workflowOwnerMissingEmployee',
          'The workflow owner is gone, so automatic runs may fail to start.'
        ),
        actionLabel
      }
    case 'department_missing_head':
      return {
        subject: t('pelago.restartCheck.subject.department', 'Department “{{name}}”', { name }),
        problem: t(
          'pelago.restartCheck.problem.departmentMissingHead',
          'Its department head is gone, so reports and approvals will no longer go to them.'
        ),
        actionLabel
      }
    case 'department_missing_parent':
      return {
        subject: t('pelago.restartCheck.subject.department', 'Department “{{name}}”', { name }),
        problem: t(
          'pelago.restartCheck.problem.departmentMissingParent',
          'Its parent department is gone, so the team structure needs to be updated.'
        ),
        actionLabel
      }
    case 'reporting_missing_manager':
      return {
        subject: t('pelago.restartCheck.subject.employee', 'Employee “{{name}}”', { name }),
        problem: t(
          'pelago.restartCheck.problem.reportingMissingManager',
          'Their manager is gone, so reports and approvals will come straight to you instead.'
        ),
        actionLabel
      }
    case 'reporting_missing_department':
      return {
        subject: t('pelago.restartCheck.subject.employee', 'Employee “{{name}}”', { name }),
        problem: t(
          'pelago.restartCheck.problem.reportingMissingDepartment',
          'Their department is gone, so they need to be assigned to another department.'
        ),
        actionLabel
      }
    case 'stuck_delegation_missing_session':
      return {
        subject: t('pelago.restartCheck.subject.delegation', 'Delegated task “{{name}}”', { name }),
        problem: t(
          'pelago.restartCheck.problem.stuckDelegationMissingSession',
          'Still marked in progress, but its chat is gone, so it will not move forward on its own.'
        ),
        actionLabel
      }
    case 'stuck_delegation_missing_employee':
      return {
        subject: t('pelago.restartCheck.subject.delegation', 'Delegated task “{{name}}”', { name }),
        problem: t(
          'pelago.restartCheck.problem.stuckDelegationMissingEmployee',
          'Still marked in progress, but the assigned employee was deleted.'
        ),
        actionLabel
      }
    case 'stuck_delegation_paused_employee':
      return {
        subject: t('pelago.restartCheck.subject.delegation', 'Delegated task “{{name}}”', { name }),
        problem: t(
          'pelago.restartCheck.problem.stuckDelegationPausedEmployee',
          'Still marked in progress, but {{employee}} is paused and will not continue until resumed.',
          { employee: finding.relatedName || name }
        ),
        actionLabel
      }
    case 'stuck_workflow_run':
      return {
        subject: t('pelago.restartCheck.subject.workflowRun', 'Workflow run “{{name}}”', { name }),
        problem: t(
          'pelago.restartCheck.problem.stuckWorkflowRun',
          'Still marked running, but nothing is driving it after this restart.'
        ),
        actionLabel
      }
    case 'stale_workflow_gate_approval':
      return {
        subject: t('pelago.restartCheck.subject.approval', 'Approval request “{{name}}”', { name }),
        problem: t(
          'pelago.restartCheck.problem.staleWorkflowGateApproval',
          'This workflow has already ended, so approving this request will have no effect.'
        ),
        actionLabel
      }
    case 'db_integrity_failed':
      return {
        subject: formatRestartCheckDbArea(finding.dbArea, t),
        problem: t(
          'pelago.restartCheck.problem.dbIntegrityFailed',
          'Some saved records appear damaged and may fail to open or save. Back up soon.'
        ),
        actionLabel
      }
    case 'db_foreign_key_failed':
      return {
        subject: formatRestartCheckDbArea(finding.dbArea, t),
        problem: t(
          'pelago.restartCheck.problem.dbForeignKeyFailed',
          'Some linked records no longer match up, so certain lists or actions may fail.'
        ),
        actionLabel
      }
    case 'db_schema_newer':
      return {
        subject: formatRestartCheckDbArea(finding.dbArea, t),
        problem: t(
          'pelago.restartCheck.problem.dbSchemaNewer',
          'This data was created by a newer version of Pelago and may not work properly until you update.'
        ),
        actionLabel
      }
  }
}

export function formatRestartCheckInboxTitle(count: number, t: Translate): string {
  return t('pelago.restartCheck.inboxTitle', 'Found {{count}} item(s) to check after restart', {
    count
  })
}

export function formatRestartCheckInboxSubtitle(
  findings: readonly PelagoRestartCheckFinding[],
  t: Translate
): string {
  const preview = findings
    .slice(0, 2)
    .map((item) => formatRestartCheckFindingCopy(item, t).subject)
    .join(' · ')
  return preview || t('pelago.restartCheck.inboxHint', 'Click to expand details and handle each item')
}
