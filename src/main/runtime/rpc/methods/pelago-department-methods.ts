// RPC methods for Pelago Department upsert, delete, member assignment, and channel sync.
import {
  PelagoDepartmentAssignParams,
  PelagoDepartmentDeleteParams,
  PelagoDepartmentSyncChannelParams,
  PelagoDepartmentUpsertParams
} from '../../../../shared/ztc-bots/pelago-department-schema'
import {
  assertBotDepartmentTransferPolicyGuard,
  hasInheritBreakInDepartmentLineage,
  hasPolicyInDepartmentLineage
} from '../../../bots/pelago-org/pelago-department-policy-guard'
import { syncPelagoDepartmentChannel } from '../../../bots/pelago-org/pelago-department-channel-sync'
import { applyDepartmentUpsert } from '../../../bots/pelago-org/pelago-department-governance'
import {
  applyDepartmentDelete,
  applyDepartmentMemberAssign
} from '../../../bots/pelago-org/pelago-department-mutations'
import { authorizePelagoGovernance } from '../../../bots/pelago-org/pelago-governance-runtime-auth'
import { defineMethod, InvalidArgumentError } from '../core'
import { assertBotManagementOwner } from './bots-caller-gates'
import {
  PELAGO_DEPARTMENT_AUX_METHODS,
  queueDepartmentProposal,
  recordDepartmentAudit,
  stripPelagoCaller
} from './pelago-department-aux-methods'
import { PELAGO_DEPARTMENT_MEMORY_FORGET_METHOD } from './pelago-department-memory-forget-method'

export const PELAGO_DEPARTMENT_METHODS = [
  defineMethod({
    name: 'bots.org.departments.upsert',
    permission: 'workspace',
    params: PelagoDepartmentUpsertParams,
    handler: async (params, context) => {
      if (params.modelPolicy !== undefined) {
        assertBotManagementOwner(
          context,
          'Only the owner can modify department model routing policies.'
        )
      }
      const allDepts = await context.runtime.pelagoOrg.listDepartments()
      const existingDept = params.deptId
        ? allDepts.find((d) => d.deptId === params.deptId)
        : undefined
      if (
        existingDept &&
        hasPolicyInDepartmentLineage(allDepts, existingDept.deptId) &&
        ((params.parentDeptId !== undefined && params.parentDeptId !== existingDept.parentDeptId) ||
          params.memberBotIds !== undefined ||
          (params.headBotId !== undefined && params.headBotId !== existingDept.headBotId))
      ) {
        assertBotManagementOwner(
          context,
          'Only the owner can reparent or change membership of a department with a model routing policy.'
        )
      }
      if (
        params.parentDeptId &&
        (!existingDept || params.parentDeptId !== existingDept.parentDeptId) &&
        (hasPolicyInDepartmentLineage(allDepts, params.parentDeptId) ||
          hasInheritBreakInDepartmentLineage(allDepts, params.parentDeptId))
      ) {
        assertBotManagementOwner(
          context,
          'Only the owner can attach a department under a lineage carrying a model routing policy.'
        )
      }
      const movedIds = [
        ...(params.memberBotIds ?? []),
        ...(params.headBotId ? [params.headBotId] : [])
      ]
      if (movedIds.length > 0) {
        assertBotDepartmentTransferPolicyGuard(
          context,
          allDepts,
          context.runtime.bots.list(),
          movedIds,
          params.deptId ?? null
        )
      }
      const gate = await authorizePelagoGovernance(context, params, {
        action: 'department.upsert',
        targetDepartmentId: params.deptId ?? null,
        promotesHeadBotId:
          params.headBotId && params.promoteHeadToLead !== false ? params.headBotId : null,
        mutatesDepartmentMembers: params.memberBotIds !== undefined
      })
      const clean = stripPelagoCaller(params)
      if (gate.verdict === 'propose') {
        return queueDepartmentProposal(
          context.runtime,
          gate,
          'department.upsert',
          params.deptId ?? params.name,
          `${params.deptId ? 'Update' : 'Create'} department "${params.name}"`,
          params.reason,
          clean
        )
      }
      const res = await applyDepartmentUpsert(context.runtime, clean)
      if (!res.skipped) {
        await recordDepartmentAudit(
          context.runtime,
          gate,
          'department.upsert',
          res.department.deptId,
          `${params.deptId ? 'Updated' : 'Created'} department "${res.department.name}"`,
          params.reason,
          res.before,
          res.after
        )
      }
      return { department: res.department, channelSync: res.channelSync }
    }
  }),

  defineMethod({
    name: 'bots.org.departments.delete',
    permission: 'workspace',
    params: PelagoDepartmentDeleteParams,
    handler: async (params, context) => {
      const existing = await context.runtime.pelagoOrg.getDepartment(params.deptId)
      if (!existing) {
        throw new InvalidArgumentError(`Department not found: ${params.deptId}`)
      }
      const allDepts = await context.runtime.pelagoOrg.listDepartments()
      if (hasPolicyInDepartmentLineage(allDepts, existing.deptId)) {
        assertBotManagementOwner(
          context,
          'Only the owner can delete a department governed by a model routing policy.'
        )
      }
      const gate = await authorizePelagoGovernance(context, params, {
        action: 'department.delete',
        targetDepartmentId: params.deptId,
        deletesChannel: params.deleteLinkedChannel === true
      })
      const payload = {
        deptId: params.deptId,
        deleteLinkedChannel: Boolean(params.deleteLinkedChannel)
      }
      if (gate.verdict === 'propose') {
        return queueDepartmentProposal(
          context.runtime,
          gate,
          'department.delete',
          params.deptId,
          `Delete department "${existing.name}"`,
          params.reason,
          payload
        )
      }
      const res = await applyDepartmentDelete(
        context.runtime,
        params.deptId,
        payload.deleteLinkedChannel
      )
      await recordDepartmentAudit(
        context.runtime,
        gate,
        'department.delete',
        params.deptId,
        `Deleted department "${res.deleted.name}"`,
        params.reason,
        res.before,
        { deleted: true, promotedChildIds: res.promotedChildIds }
      )
      return { deleted: true, promotedChildIds: res.promotedChildIds }
    }
  }),

  defineMethod({
    name: 'bots.org.departments.assign',
    permission: 'workspace',
    params: PelagoDepartmentAssignParams,
    handler: async (params, context) => {
      const allDepts = await context.runtime.pelagoOrg.listDepartments()
      assertBotDepartmentTransferPolicyGuard(
        context,
        allDepts,
        context.runtime.bots.list(),
        params.botIds,
        params.deptId ?? null
      )
      const gate = await authorizePelagoGovernance(context, params, {
        action: 'department.assign',
        targetDepartmentId: params.deptId ?? null,
        mutatesDepartmentMembers: true
      })
      const targetId = params.deptId ?? 'unassigned'
      const summary = `Assign ${params.botIds.length} bot(s) to ${params.deptId ?? 'unassigned pool'}`
      if (gate.verdict === 'propose') {
        return queueDepartmentProposal(
          context.runtime,
          gate,
          'department.assign',
          targetId,
          summary,
          params.reason,
          stripPelagoCaller(params)
        )
      }
      const res = await applyDepartmentMemberAssign(
        context.runtime,
        params.deptId,
        params.botIds,
        params.followDepartmentLine !== false
      )
      await recordDepartmentAudit(
        context.runtime,
        gate,
        'department.assign',
        targetId,
        summary,
        params.reason,
        res.before,
        res.after
      )
      return { updatedCount: res.updatedCount }
    }
  }),

  defineMethod({
    name: 'bots.org.departments.syncChannel',
    permission: 'workspace',
    params: PelagoDepartmentSyncChannelParams,
    handler: async (params, context) => {
      const dept = await context.runtime.pelagoOrg.getDepartment(params.deptId)
      if (!dept) {
        throw new InvalidArgumentError(`Department not found: ${params.deptId}`)
      }
      const gate = await authorizePelagoGovernance(context, params, {
        action: 'department.upsert',
        targetDepartmentId: params.deptId
      })
      if (gate.verdict === 'propose') {
        return queueDepartmentProposal(
          context.runtime,
          gate,
          'department.upsert',
          dept.deptId,
          `Sync channel for department "${dept.name}"`,
          undefined,
          { op: 'sync_channel', deptId: dept.deptId, name: dept.name }
        )
      }
      const channelSync = await syncPelagoDepartmentChannel(context.runtime, dept, { force: true })
      const refreshed = (await context.runtime.pelagoOrg.getDepartment(dept.deptId)) ?? dept
      await recordDepartmentAudit(
        context.runtime,
        gate,
        'department.upsert',
        dept.deptId,
        `Synced channel for department "${dept.name}"`,
        undefined,
        { department: dept },
        { department: refreshed, channelSync }
      )
      return { channelSync }
    }
  }),

  ...PELAGO_DEPARTMENT_AUX_METHODS,
  PELAGO_DEPARTMENT_MEMORY_FORGET_METHOD
] as const
