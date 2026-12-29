// What an employee on Antigravity or Codex has for each tool built into Pelago Direct. A new built-in tool must be
// added here, with its counterpart or the reason why there is none; `employee-tool-parity.test.ts` holds it.
import { PELAGO_NATIVE_TOOL_COMMANDS } from '../../shared/ztc-bots/pelago-native-tool-commands'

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

const MAPPED_COMMANDS: Record<string, ToolCounterpart> = Object.fromEntries(
  Object.entries(PELAGO_NATIVE_TOOL_COMMANDS).map(([tool, cmd]) => [tool, command(cmd)])
)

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
  ...MAPPED_COMMANDS,
  browser_open: command('goto', OPEN_BROWSER),
  browser_snapshot: command('snapshot', OPEN_BROWSER),
  browser_click: command('click', OPEN_BROWSER),
  browser_type: command('type', OPEN_BROWSER),
  browser_scroll: command('scroll', OPEN_BROWSER),
  browser_screenshot: command('screenshot', OPEN_BROWSER)
}
