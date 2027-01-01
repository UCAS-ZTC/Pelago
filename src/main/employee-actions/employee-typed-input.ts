// What an employee typed into a running program, for its record.
import type { EmployeeTypedInput } from './employee-action'
import type { EmployeeActionDeskPorts } from './employee-action-desk'

export async function recordTyped(
  ports: EmployeeActionDeskPorts,
  { sessionId, folder, program, text }: EmployeeTypedInput
): Promise<void> {
  const employee = ports.employeeOf(sessionId)
  if (!employee) {
    return
  }
  const ctx = await ports.context(employee, {
    sessionId,
    folder,
    permission: 'ask',
    signal: new AbortController().signal
  })
  await ctx.pelagoDirectCollab?.executionGovernance?.recordIrreversibleAudit({
    sessionId,
    botId: employee.bot.id,
    action: 'exec.shell',
    targetId: text.slice(0, 120),
    summary: `Typed into a running program (${program.slice(0, 60)}): ${text.slice(0, 96)}`,
    details: { command: text, typedInto: program, isError: false },
    extraSecrets: ctx.secrets
  })
}
