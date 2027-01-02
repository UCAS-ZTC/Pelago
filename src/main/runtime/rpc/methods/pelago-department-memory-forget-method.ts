// `bots.org.departments.memory.forget`: takes one fact out of a department's memory, or asks the owner to let it. Which
// fact is meant is decided here, by the same rule as for the company's memory.
import { PelagoDepartmentMemoryForgetParams } from '../../../../shared/ztc-bots/pelago-department-schema'
import {
  readPelagoDepartmentMemory,
  withPelagoDepartmentMemoryLock
} from '../../../bots/pelago-org/pelago-department-memory'
import { forgetDepartmentMemoryFact } from '../../../bots/pelago-org/pelago-department-memory-forget'
import { authorizePelagoGovernance } from '../../../bots/pelago-org/pelago-governance-runtime-auth'
import { memoryFactToForget } from '../../../bots/pelago-org/pelago-memory-forget-match'
import { defineMethod, InvalidArgumentError } from '../core'
import { queueDepartmentProposal, recordDepartmentAudit } from './pelago-department-aux-methods'
import { assertMayReadDepartmentMemory } from './pelago-department-read-access'

export const PELAGO_DEPARTMENT_MEMORY_FORGET_METHOD = defineMethod({
  name: 'bots.org.departments.memory.forget',
  permission: 'workspace',
  params: PelagoDepartmentMemoryForgetParams,
  handler: async (params, context) => {
    const { runtime } = context
    const { deptId, reason } = params
    const dept = await runtime.pelagoOrg.getDepartment(deptId)
    if (!dept) {
      throw new InvalidArgumentError(`Department not found: ${deptId}`)
    }
    await assertMayReadDepartmentMemory(context, deptId)
    const gate = await authorizePelagoGovernance(context, params, {
      action: 'department.memory.set',
      targetDepartmentId: deptId
    })
    const find = (memory: string) =>
      memoryFactToForget(memory, params.fact, `the memory of department "${dept.name}"`)
    if (gate.verdict === 'propose') {
      const fact = find(await readPelagoDepartmentMemory(deptId))
      if (!fact) {
        return { forgot: false }
      }
      // The sheet names the whole line, and approving it forgets that line and no other.
      const queued = await queueDepartmentProposal(
        runtime,
        gate,
        'department.memory.set',
        deptId,
        `Forget department memory fact in "${dept.name}": ${fact.raw}`,
        reason,
        { op: 'forget', fact: fact.raw, text: fact.raw }
      )
      return { forgot: false, ...queued }
    }
    return withPelagoDepartmentMemoryLock(deptId, async () => {
      const { fact, before, after } = await forgetDepartmentMemoryFact(deptId, find)
      if (!fact) {
        return { forgot: false }
      }
      await recordDepartmentAudit(
        runtime,
        gate,
        'department.memory.set',
        deptId,
        `Forgot department memory fact in "${dept.name}": ${fact.raw.slice(0, 100)}`,
        reason,
        before,
        after
      )
      return { forgot: true, fact: fact.raw }
    })
  }
})
