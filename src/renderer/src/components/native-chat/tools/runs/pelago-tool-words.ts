// What a running call of one of Pelago's own tools is called in the chat; null for every other tool.
import type { Translate } from '@/i18n/use-translate'
import {
  cardToolWordEntries,
  mergeOrderedRecord,
  type PelagoToolWordsSpec
} from '../../../../../../shared/pelago-tools'

export const HANDWRITTEN_PELAGO_TOOL_WORDS: Readonly<Record<string, PelagoToolWordsSpec>> = {}

/** The search for a tool, on Antigravity and Codex and on Pelago Direct; it has no card of its own. */
const SEARCHES_FOR_TOOLS: ReadonlySet<string> = new Set(['find_tools', 'enable_tools'])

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
    workspace_list: 'code_task_start',
    code_task_start: 'artifact_inspect',
    code_branch_inspect: 'artifact_inspect',
    artifact_inspect: 'delegation_dispatch',
    delegation_dispatch: 'automation_create',
    delegation_report: 'automation_create',
    delegation_ask: 'automation_create',
    delegation_answer: 'automation_create',
    delegation_progress: 'automation_create',
    run_result: 'automation_create',
    automation_create: 'run_history',
    automation_edit: 'run_history',
    automation_trial_accept: 'run_history',
    run_history: 'delegation_action',
    automation_emergency_stop: 'delegation_action',
    approval_decide: 'delegation_list'
  }
})

export function pelagoToolWords(toolName: string, t: Translate): string | null {
  const name = toolName.trim().toLowerCase()
  if (SEARCHES_FOR_TOOLS.has(name)) {
    return t('pelago.toolSearch.find', 'Look for a tool')
  }
  const entry = Object.hasOwn(PELAGO_TOOL_WORDS_BY_NAME, name) ? PELAGO_TOOL_WORDS_BY_NAME[name] : undefined
  return entry ? t(entry.key, entry.defaultValue) : null
}
