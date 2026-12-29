// Whether an employee on another engine goes round in circles.
import { isOneRepeatTooMany } from '../pelago-direct/pelago-direct-repeat-guard'
import type { EmployeeActionRequest } from './employee-action'

/** The same count Pelago Direct keeps of its own tools. */
export function isRepeatOfTurn({ sessionId, action }: EmployeeActionRequest): boolean {
  switch (action.kind) {
    case 'command':
      return isOneRepeatTooMany(sessionId, 'run_shell', { command: action.command, cwd: action.cwd })
    case 'read':
      return isOneRepeatTooMany(sessionId, 'read_file', { paths: action.paths })
    case 'fetch':
      return isOneRepeatTooMany(sessionId, 'web_fetch', { url: action.url })
    case 'search':
      return isOneRepeatTooMany(sessionId, 'web_search', { query: action.query })
    default:
      return isOneRepeatTooMany(sessionId, action.kind, {})
  }
}
