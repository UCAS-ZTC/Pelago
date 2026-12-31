// Calls at Pelago's own tool entrance, as another engine asks about and reports them. The entrance runs each call
// through Pelago's rules itself, with its own sheet and record, so the desk neither asks nor records a second time.
import { WAIT_COMMAND_REFUSAL } from '../pelago-tools/entrance/tool-entrance-words'
import type { EmployeeAction } from './employee-action'
import { isWaitOnlyCommand } from './employee-wait-commands'

export { WAIT_COMMAND_REFUSAL }

/** `isEntrance` knows the server by the address this chat was given, not by its name alone. */
export function isEntranceCall(
  action: EmployeeAction,
  isEntrance: ((server: string) => boolean) | undefined
): boolean {
  if (!isEntrance || (action.kind !== 'tool' && action.kind !== 'unclear') || !action.server) {
    return false
  }
  return !(action.kind === 'tool' && action.isMaybeOther) && isEntrance(action.server)
}

/** Letting time pass for a result that comes by itself. */
export function isUselessWait(action: EmployeeAction, hasOpenRequest: () => boolean): boolean {
  return action.kind === 'command' && isWaitOnlyCommand(action.command) && hasOpenRequest()
}
