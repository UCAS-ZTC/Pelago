// Whose quota is worth showing: programs switched on in settings, and programs an employee works with on that
// program's own account. An employee on a model of the routing center uses up none of the program's quota.
import { isExternalIdeAgent, normalizePelagoEnabledExternalAgents } from './pelago-external-agent-policy'
import type { TuiAgent } from './tui-agent'

type EmployeeOnProgram = { agent: TuiAgent; paused: boolean; modelFabric?: unknown }

export function quotaAgents(
  enabledExternalAgents: readonly TuiAgent[] | null | undefined,
  employees: readonly EmployeeOnProgram[]
): TuiAgent[] {
  const inUse = employees.flatMap((employee) =>
    employee.paused || employee.modelFabric || !isExternalIdeAgent(employee.agent)
      ? []
      : [employee.agent]
  )
  return [...new Set([...normalizePelagoEnabledExternalAgents(enabledExternalAgents), ...inUse])]
}
