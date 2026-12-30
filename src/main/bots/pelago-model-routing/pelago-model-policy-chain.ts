// The model rules that stand above one employee: company, its departments, its own.
import type { Bot } from '../../../shared/bot-types'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import { ancestorDepartmentsOf } from '../../../shared/ztc-bots/pelago-department-tree'
import type { PelagoModelPolicy } from '../../../shared/ztc-bots/pelago-model-registry-schema'
import { normalizeBotOrg } from '../../../shared/ztc-bots/pelago-org-tree'

/** The model policies above an employee, top department first and its own department last. */
export function departmentPoliciesOf(
  departments: readonly PelagoDepartmentRecord[],
  bot: Bot
): (PelagoModelPolicy | null | undefined)[] {
  const deptId =
    normalizeBotOrg(bot).departmentId ??
    departments.find((d) => d.headBotId === bot.id)?.deptId ??
    null
  if (!deptId) {
    return []
  }
  const own = departments.find((d) => d.deptId === deptId)
  return [...ancestorDepartmentsOf(departments, deptId).toReversed(), ...(own ? [own] : [])].map(
    (d) => d.modelPolicy
  )
}

/** Whether anyone set a highest tier that holds for messages of outside people; unreadable rules count. */
export function outsiderCapWasSet(
  loaded: {
    company: PelagoModelPolicy | null
    departments: readonly PelagoDepartmentRecord[]
    departmentsUnavailable: boolean
  },
  bot: Bot
): boolean {
  return (
    loaded.departmentsUnavailable ||
    [loaded.company, ...departmentPoliciesOf(loaded.departments, bot), bot.modelPolicy].some(
      (policy) => policy?.externalMaxTier !== undefined || policy?.maxTier !== undefined
    )
  )
}
