// What an employee on Antigravity or Codex has for each tool built into Pelago Direct. A new built-in tool must be
// added here, with its counterpart or the reason why there is none; `employee-tool-parity.test.ts` holds it.

export type ToolCounterpart =
  /** The engine can do it itself. */
  | { by: 'engine' }
  /** A command of Pelago, as it stands in the CLI. */
  | { by: 'command'; command: string; note?: string }
  | { by: 'none'; why: string }

const engine: ToolCounterpart = { by: 'engine' }
const command = (path: string, note?: string): ToolCounterpart => ({
  by: 'command',
  command: path,
  ...(note ? { note } : {})
})

const OPEN_BROWSER =
  "works in Pelago's own browser tabs, not in the separate browser that Pelago Direct keeps signed in for the owner"

export const TOOL_COUNTERPARTS: Readonly<Record<string, ToolCounterpart>> = {
  read_file: engine,
  list_files: engine,
  grep: engine,
  write_file: engine,
  edit_file: engine,
  delete_file: engine,
  run_shell: engine,
  ask_user_question: engine,
  run_batch_script: {
    by: 'none',
    why: 'it only runs several built-in tools from one script; an engine calls its own tools one after another'
  },
  extract_grounded: command('bot artifact verify'),
  resolve_reference: command('reference find'),
  generate_presentation: command('bot doc write'),
  create_document: command('bot doc write'),
  create_spreadsheet: command('bot doc write'),
  verify_presentation: command('bot doc check'),
  web_search: command('bot web search'),
  web_fetch: command('bot web read'),
  vault_list_credentials: command('bot vault list'),
  vault_http_request: command('bot vault request'),
  company_tool_add: command('bot company-tool add'),
  company_overview: command('bot overview'),
  server_run: command('bot server run'),
  server_copy: command('bot server copy'),
  browser_open: command('goto', OPEN_BROWSER),
  browser_snapshot: command('snapshot', OPEN_BROWSER),
  browser_click: command('click', OPEN_BROWSER),
  browser_type: command('type', OPEN_BROWSER),
  browser_scroll: command('scroll', OPEN_BROWSER),
  browser_screenshot: command('screenshot', OPEN_BROWSER),
  delegation_dispatch: command('bot dispatch'),
  delegation_report: command('bot report'),
  delegation_escalate: command('bot escalate'),
  delegation_action: command('bot delegation accept'),
  delegation_list: command('bot delegation list'),
  approval_decide: command('bot approval decide'),
  teammate_send: command('orchestration send'),
  teammate_reply: command('orchestration reply'),
  dashboard_card_upsert: command('bot card upsert'),
  pipeline_list: command('bot pipeline list'),
  pipeline_create: command('bot pipeline upsert', 'takes a workflow file, and the owner is asked about it'),
  pipeline_run: command('bot pipeline run'),
  pipeline_run_status: command('bot pipeline status'),
  shared_memory_read: command('bot shared-memory search'),
  shared_memory_write: command('bot shared-memory add'),
  im_send_file: command('bot im send-file'),
  draft_email: command('bot email draft'),
  workspace_list: command('repo list'),
  code_task_start: command('orchestration worker-start'),
  code_branch_inspect: command('orchestration worker-show'),
  artifact_inspect: command('bot artifact show'),
  a2a_list_peers: command('bot a2a list'),
  a2a_delegate: command('bot a2a delegate'),
  subordinate_inspect: command('bot inspect'),
  subordinate_write: command('bot memory-write'),
  governance_matrix: command('bot governance matrix')
}
