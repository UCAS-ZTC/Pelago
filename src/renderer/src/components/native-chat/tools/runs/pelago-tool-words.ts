// What a running call of one of Pelago's own tools is called in the chat; null for every other tool.
import type { Translate } from '@/i18n/use-translate'
import {
  cardToolWordEntries,
  mergeOrderedRecord,
  type PelagoToolWordsSpec
} from '../../../../../../shared/pelago-tools'

export const HANDWRITTEN_PELAGO_TOOL_WORDS: Readonly<Record<string, PelagoToolWordsSpec>> = {
  undo_file_change: { key: 'pelago.toolWords.undoFileChange', defaultValue: 'Restore an earlier file' },
  im_send_file: { key: 'pelago.toolWords.imSendFile', defaultValue: 'Send a file to a chat app' },
  vault_list_credentials: { key: 'pelago.toolWords.vaultListCredentials', defaultValue: 'See which keys are saved' },
  web_fetch: { key: 'pelago.toolWords.webFetch', defaultValue: 'Open a web page' },
  workspace_list: { key: 'pelago.toolWords.workspaceList', defaultValue: 'Look at the workspaces' },
  code_task_start: { key: 'pelago.toolWords.codeTaskStart', defaultValue: 'Start a separate coding task' },
  code_branch_inspect: { key: 'pelago.toolWords.codeBranchInspect', defaultValue: 'Look at the changes on a branch' },
  artifact_inspect: { key: 'pelago.toolWords.artifactInspect', defaultValue: 'Look at a delivered file' },
  delegation_report: { key: 'pelago.toolWords.delegationReport', defaultValue: 'Report on a task' },
  delegation_ask: { key: 'pelago.toolWords.delegationAsk', defaultValue: 'Ask a question on the task' },
  delegation_answer: { key: 'pelago.toolWords.delegationAnswer', defaultValue: 'Answer a task question' },
  delegation_progress: { key: 'pelago.toolWords.delegationProgress', defaultValue: 'Note task progress' },
  run_result: { key: 'pelago.toolWords.runResult', defaultValue: 'Report scheduled run outcome' },
  automation_create: { key: 'pelago.toolWords.automationCreate', defaultValue: 'Create a scheduled task' },
  automation_edit: { key: 'pelago.toolWords.automationEdit', defaultValue: 'Edit a scheduled task' },
  automation_trial_accept: { key: 'pelago.toolWords.automationTrialAccept', defaultValue: 'Enable a trialed task' },
  run_history: { key: 'pelago.toolWords.runHistory', defaultValue: 'Look at automatic run history' },
  automation_emergency_stop: { key: 'pelago.toolWords.automationEmergencyStop', defaultValue: 'Stop or resume automatic runs' },
  delegation_action: { key: 'pelago.toolWords.delegationAction', defaultValue: 'Review a report' },
  approval_decide: { key: 'pelago.toolWords.approvalDecide', defaultValue: 'Answer an approval request' },
  delegation_list: { key: 'pelago.toolWords.delegationList', defaultValue: 'Look at assigned tasks' },
  a2a_list_peers: { key: 'pelago.toolWords.a2aListPeers', defaultValue: 'Look at outside teams' },
  a2a_delegate: { key: 'pelago.toolWords.a2aDelegate', defaultValue: 'Assign a task to an outside team' }
}

const PELAGO_TOOL_WORDS_BY_NAME: Readonly<Record<string, PelagoToolWordsSpec>> = mergeOrderedRecord({
  tableName: 'PELAGO_TOOL_WORDS_BY_NAME',
  generated: cardToolWordEntries(),
  handwritten: Object.entries(HANDWRITTEN_PELAGO_TOOL_WORDS),
  insertBefore: {
    vault_http_request: 'vault_list_credentials',
    web_search: 'web_fetch',
    delegation_dispatch: 'delegation_report'
  }
})

export function pelagoToolWords(toolName: string, t: Translate): string | null {
  const name = toolName.trim().toLowerCase()
  const entry = Object.hasOwn(PELAGO_TOOL_WORDS_BY_NAME, name) ? PELAGO_TOOL_WORDS_BY_NAME[name] : undefined
  return entry ? t(entry.key, entry.defaultValue) : null
}
