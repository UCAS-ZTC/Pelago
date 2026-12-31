// What a running call of one of Pelago's own tools is called in the chat; null for every other tool.
import type { Translate } from '@/i18n/use-translate'
import {
  cardToolWordEntries,
  mergeOrderedRecord,
  type PelagoToolWordsSpec
} from '../../../../../../shared/pelago-tools'

export const HANDWRITTEN_PELAGO_TOOL_WORDS: Readonly<Record<string, PelagoToolWordsSpec>> = {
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
  delegation_action: { key: 'pelago.toolWords.delegationAction', defaultValue: 'Review a report' },
  delegation_list: { key: 'pelago.toolWords.delegationList', defaultValue: 'Look at assigned tasks' }
}

const PELAGO_TOOL_WORDS_BY_NAME: Readonly<Record<string, PelagoToolWordsSpec>> = mergeOrderedRecord({
  tableName: 'PELAGO_TOOL_WORDS_BY_NAME',
  generated: cardToolWordEntries(),
  handwritten: Object.entries(HANDWRITTEN_PELAGO_TOOL_WORDS),
  insertBefore: {
    undo_file_change: 'im_send_file',
    im_send_file: 'vault_http_request',
    vault_http_request: 'vault_list_credentials',
    vault_list_credentials: 'web_search',
    web_search: 'workspace_list',
    web_fetch: 'workspace_list',
    delegation_dispatch: 'delegation_report',
    run_history: 'delegation_action',
    automation_emergency_stop: 'delegation_action',
    approval_decide: 'delegation_list'
  }
})

export function pelagoToolWords(toolName: string, t: Translate): string | null {
  const name = toolName.trim().toLowerCase()
  const entry = Object.hasOwn(PELAGO_TOOL_WORDS_BY_NAME, name) ? PELAGO_TOOL_WORDS_BY_NAME[name] : undefined
  return entry ? t(entry.key, entry.defaultValue) : null
}
