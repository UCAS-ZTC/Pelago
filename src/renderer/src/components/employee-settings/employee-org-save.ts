// Sends an employee's place in the company to their host: only what changed, and never a department left with a head
// who moved away.
import {
  assignPelagoBotOrg,
  upsertPelagoDepartment,
  type PelagoOrgRpcTarget
} from '@/components/pelago-org/pelago-org-client'
import type { PelagoDepartmentRecord } from '../../../../shared/ztc-bots/pelago-department-schema'
import type { EmployeeProfile, EmployeeProfileDraft } from './employee-settings-drafts'

type OrgChanges = Omit<Parameters<typeof assignPelagoBotOrg>[0], 'botId' | 'authority'>

/**
 * The organization part of the changed Profile fields; null when only the name changed. `managerBotId` is the reporting
 * line that fits the new position and department, null for the automatic one.
 */
export function employeeOrgChanges(
  changed: EmployeeProfileDraft,
  saved: EmployeeProfile,
  managerBotId: string | null
): OrgChanges | null {
  const changes: OrgChanges = {
    ...(changed.role === undefined ? {} : { role: changed.role }),
    ...(changed.title === undefined ? {} : { title: changed.title.trim() || null }),
    ...(changed.level === undefined ? {} : { level: changed.level.trim() || null }),
    ...(changed.department === undefined ? {} : { department: changed.department.trim() || null })
  }
  if (changed.role === 'chief') {
    return { ...changes, departmentId: null, managerBotId: null, demoteExistingChief: true }
  }
  const moved =
    changed.role !== undefined ||
    changed.departmentId !== undefined ||
    changed.managerBotId !== undefined
  if (changed.departmentId !== undefined) {
    changes.departmentId = changed.departmentId
  }
  if (moved && managerBotId !== saved.managerBotId) {
    changes.managerBotId = managerBotId
  }
  return Object.keys(changes).length > 0 ? changes : null
}

export async function saveEmployeeOrg(
  botId: string,
  changes: OrgChanges,
  departments: readonly PelagoDepartmentRecord[],
  target: PelagoOrgRpcTarget
): Promise<void> {
  // Clear a stale head when one is moved out of their department.
  if (changes.role !== 'chief' && changes.departmentId !== undefined) {
    for (const dept of departments) {
      if (dept.headBotId === botId && dept.deptId !== changes.departmentId) {
        await upsertPelagoDepartment(
          { deptId: dept.deptId, name: dept.name, headBotId: null },
          target
        )
      }
    }
  }
  await assignPelagoBotOrg({ botId, ...changes }, target)
}
