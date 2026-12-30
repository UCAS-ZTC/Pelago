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

const MAPPED_COMMANDS: Record<string, ToolCounterpart> = Object.fromEntries(
  Object.entries(PELAGO_NATIVE_TOOL_COMMANDS).map(([tool, cmd]) => [tool, command(cmd)])
)

export const TOOL_COUNTERPARTS: Readonly<Record<string, ToolCounterpart>> = {
  read_file: command(
    'bot doc read',
    'engine reads plain text itself; bot doc read reads PDF, Word, Excel and PowerPoint'
  ),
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
  edit_spreadsheet: {
    by: 'none',
    why: 'CLI command bot doc edit is registered in the parallel Word task and switches to command parity on merge'
  },
  ...MAPPED_COMMANDS
}
