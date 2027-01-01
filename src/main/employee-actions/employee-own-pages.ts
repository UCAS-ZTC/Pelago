// A page an employee on another engine shows on this computer: its start is remembered, and looking at it needs nobody.
import type { PelagoGovernancePolicy } from '../../shared/ztc-bots/pelago-org-schema'
import { judgeOwnPageLook, noteServerStart } from '../pelago-direct/pelago-direct-own-page'
import type { EmployeeAction, EmployeeActionAnswer, EmployeeActionRequest } from './employee-action'
import type { EmployeeActionVerdict } from './employee-action-rules'
import type { EmployeeSession } from './employee-tool-context'

/** The verdict on a look at the employee's own page; null for everything else. */
export async function ownPageVerdicts(
  action: EmployeeAction,
  { bot }: EmployeeSession,
  governancePolicy: PelagoGovernancePolicy
): Promise<readonly EmployeeActionVerdict[] | null> {
  if (action.kind !== 'command' || governancePolicy !== 'balanced') {
    return null
  }
  const look = await judgeOwnPageLook(bot.id, action.command)
  const { command, cwd } = action
  return look === null
    ? null
    : look.kind === 'write-again'
      ? [{ answer: 'refuse', reason: look.reason }]
      : [{ answer: 'pass', opens: [], call: { tool: 'run_shell', args: { command, ...(cwd ? { cwd } : {}) } } }]
}

/** Passes the answer on; a server that may start now is the employee's from here on. */
export function noteOwnServer(
  answer: EmployeeActionAnswer,
  { action, folder }: EmployeeActionRequest,
  employee: EmployeeSession | null
): EmployeeActionAnswer {
  if (answer.kind !== 'refuse' && employee && action.kind === 'command') {
    noteServerStart(employee.bot.id, action.command, action.cwd, folder)
  }
  return answer
}
