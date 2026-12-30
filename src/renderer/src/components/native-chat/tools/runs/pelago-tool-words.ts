// What a running call of one of Pelago's own tools is called in the chat; null for every other tool.
import type { Translate } from '@/i18n/use-translate'

export function pelagoToolWords(toolName: string, t: Translate): string | null {
  switch (toolName.trim().toLowerCase()) {
    case 'undo_file_change':
      return t('pelago.toolWords.undoFileChange', 'Restore an earlier file')
    case 'im_send_file':
      return t('pelago.toolWords.imSendFile', 'Send a file to a chat app')
    case 'vault_http_request':
      return t('pelago.toolWords.vaultHttpRequest', 'Connect with a saved key')
    case 'vault_list_credentials':
      return t('pelago.toolWords.vaultListCredentials', 'See which keys are saved')
    case 'web_search':
      return t('pelago.toolWords.webSearch', 'Search the web')
    case 'web_fetch':
      return t('pelago.toolWords.webFetch', 'Open a web page')
    case 'workspace_list':
      return t('pelago.toolWords.workspaceList', 'Look at the workspaces')
    case 'code_task_start':
      return t('pelago.toolWords.codeTaskStart', 'Start a separate coding task')
    case 'code_branch_inspect':
      return t('pelago.toolWords.codeBranchInspect', 'Look at the changes on a branch')
    case 'artifact_inspect':
      return t('pelago.toolWords.artifactInspect', 'Look at a delivered file')
    case 'delegation_dispatch':
      return t('pelago.toolWords.delegationDispatch', 'Assign a task')
    case 'delegation_report':
      return t('pelago.toolWords.delegationReport', 'Report on a task')
    case 'delegation_ask':
      return t('pelago.toolWords.delegationAsk', 'Ask a question on the task')
    case 'delegation_answer':
      return t('pelago.toolWords.delegationAnswer', 'Answer a task question')
    case 'delegation_progress':
      return t('pelago.toolWords.delegationProgress', 'Note task progress')
    case 'run_result':
      return t('pelago.toolWords.runResult', 'Report scheduled run outcome')
    case 'automation_create':
      return t('pelago.toolWords.automationCreate', 'Create a scheduled task')
    case 'automation_edit':
      return t('pelago.toolWords.automationEdit', 'Edit a scheduled task')
    case 'automation_trial_accept':
      return t('pelago.toolWords.automationTrialAccept', 'Enable a trialed task')
    case 'run_history':
      return t('pelago.toolWords.runHistory', 'Look at automatic run history')
    case 'automation_emergency_stop':
      return t('pelago.toolWords.automationEmergencyStop', 'Stop or resume automatic runs')
    case 'delegation_action':
      return t('pelago.toolWords.delegationAction', 'Review a report')
    case 'approval_decide':
      return t('pelago.toolWords.approvalDecide', 'Answer an approval request')
    case 'delegation_list':
      return t('pelago.toolWords.delegationList', 'Look at assigned tasks')
    case 'a2a_list_peers':
      return t('pelago.toolWords.a2aListPeers', 'Look at outside teams')
    case 'a2a_delegate':
      return t('pelago.toolWords.a2aDelegate', 'Assign a task to an outside team')
    default:
      return null
  }
}
