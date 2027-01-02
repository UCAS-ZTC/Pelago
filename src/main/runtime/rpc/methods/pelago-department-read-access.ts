// Which departments' MEMORY.md an employee may read, for the file itself and for its history.
import type { PelagoDepartmentRecord } from '../../../../shared/ztc-bots/pelago-department-schema'
import { collectAuthorizedDepartmentsForDeliverables } from '../../../bots/pelago-shared-deliverables'
import { resolveBotForZtcEventSession } from '../../../bots/ztc-events/ztc-event-producers'
import { InvalidArgumentError, type RpcContext } from '../core'
import { getContextBotCliAuth } from '../server/bot-cli-auth-tokens'

/** Nobody known to be an employee reads none; the owner's own windows do not ask here. */
export function departmentsReadableByCallerBot(
  context: Pick<RpcContext, 'runtime' | 'pairedDeviceId'>,
  departments: readonly PelagoDepartmentRecord[]
): ReadonlySet<string> {
  const auth = getContextBotCliAuth(context)
  const bot =
    auth?.kind === 'session'
      ? resolveBotForZtcEventSession(context.runtime, auth.sessionId, context.pairedDeviceId)
      : null
  return new Set(
    bot
      ? collectAuthorizedDepartmentsForDeliverables(bot, departments).map(({ deptId }) => deptId)
      : []
  )
}

/** An employee's command reads only the departments open to them; the owner reads all. */
export async function assertMayReadDepartmentMemory(context: RpcContext, deptId: string): Promise<void> {
  if (getContextBotCliAuth(context) === null) {
    return
  }
  const departments = await context.runtime.pelagoOrg.listDepartments().catch(() => [])
  if (!departmentsReadableByCallerBot(context, departments).has(deptId)) {
    throw new InvalidArgumentError(`Not authorized to read department MEMORY.md for ${deptId}.`)
  }
}
