// Shared proposal/audit helpers and RPC methods for Pelago Department Memory & Group-Channel Metadata.
import { getDiskBaselineSignature } from '../../../../shared/file-write/disk-baseline-signature'
import {
  PelagoDepartmentMemoryGetParams,
  PelagoDepartmentMemorySaveParams,
  PelagoGroupMetaSetParams
} from '../../../../shared/ztc-bots/pelago-department-schema'
import { PelagoDepartmentGenerateCharterParams } from '../../../../shared/ztc-bots/pelago-department-charter-defaults'
import type { PelagoGovernanceAction } from '../../../../shared/ztc-bots/pelago-governance-contract'
import { runtimeBotGroups } from '../../../bots/bot-group-runtime'
import { generatePelagoDepartmentCharter } from '../../../bots/pelago-org/pelago-department-charter-ai'
import {
  departmentMemoryProposalPayload,
  type DepartmentMemoryEdit
} from '../../../bots/pelago-org/pelago-department-memory-proposal'
import {
  readPelagoDepartmentMemory,
  withPelagoDepartmentMemoryLock,
  writePelagoDepartmentMemoryChecked
} from '../../../bots/pelago-org/pelago-department-memory'
import { authorizePelagoGovernance } from '../../../bots/pelago-org/pelago-governance-runtime-auth'
import { serializeScrubbedAuditSnapshot } from '../../../bots/pelago-org/pelago-shared-hub-governance'
import { assertNoSecretsInStagedWrite } from '../../../bots/pelago-org/pelago-subordinate-fs-safe'
import type { OrcaRuntimeService } from '../../orca-runtime'
import { defineMethod, InvalidArgumentError } from '../core'
import { getContextBotCliAuth } from '../server/bot-cli-auth-tokens'
import { localDesktopOwnerOnly } from './bots-caller-gates'
import { collectAuthorizedDepartmentsForDeliverables } from '../../../bots/pelago-shared-deliverables'
import { resolveBotForZtcEventSession } from '../../../bots/ztc-events/ztc-event-producers'

export type DeptGate = Awaited<ReturnType<typeof authorizePelagoGovernance>>
export type BotDeptGate = Extract<DeptGate, { actorKind: 'bot' }>

/** Strips live bot caller auth tokens before persisting a proposal payload to SQLite. */
export function stripPelagoCaller<
  T extends { callerSessionId?: string; botToken?: string; reason?: string }
>(params: T): Omit<T, 'callerSessionId' | 'botToken' | 'reason'> {
  const { callerSessionId: _s, botToken: _t, reason: _r, ...safe } = params
  return safe
}

export const queueDepartmentProposal = async (
  runtime: OrcaRuntimeService,
  gate: BotDeptGate,
  action: PelagoGovernanceAction,
  targetId: string,
  summary: string,
  reason: string | undefined,
  payload: unknown
) =>
  runtime.pelagoOrg
    .createProposal({
      actorBotId: gate.actorBot.id,
      actorBotName: gate.actorBot.name,
      authorizedByBotId: gate.authorizedByBotId,
      delegationId: gate.delegationId,
      action,
      targetId,
      summary,
      reason: reason ?? null,
      payloadJson: JSON.stringify(
        action === 'department.memory.set'
          ? await departmentMemoryProposalPayload(targetId, payload as DepartmentMemoryEdit)
          : payload
      )
    })
    .then((proposal) => ({ pendingApproval: true as const, proposal }))

export const recordDepartmentAudit = async (
  runtime: OrcaRuntimeService,
  gate: DeptGate,
  action: PelagoGovernanceAction,
  targetId: string,
  summary: string,
  reason: string | undefined,
  before: unknown,
  after: unknown
) =>
  runtime.pelagoOrg.recordAudit({
    actorKind: gate.actorKind,
    actorBotId: gate.actorBot?.id ?? null,
    actorBotName: gate.actorBot?.name ?? null,
    authorizedByBotId: gate.authorizedByBotId,
    delegationId: gate.delegationId,
    action,
    targetId,
    summary,
    reason: reason ?? null,
    beforeJson: await serializeScrubbedAuditSnapshot(before),
    afterJson: await serializeScrubbedAuditSnapshot(after)
  })

export const PELAGO_DEPARTMENT_AUX_METHODS = [
  defineMethod({
    name: 'bots.org.groupMeta.set',
    permission: 'workspace',
    params: PelagoGroupMetaSetParams,
    handler: async (params, context) => {
      if (
        context.runtime.bots.enabled() &&
        !runtimeBotGroups(context.runtime)
          .store.listing()
          .some((group) => group.id === params.groupId)
      ) {
        throw new InvalidArgumentError(`Channel/group not found: ${params.groupId}`)
      }
      if (
        params.leaderBotId &&
        !context.runtime.bots.list().some((bot) => bot.id === params.leaderBotId)
      ) {
        throw new InvalidArgumentError(`Leader bot not found: ${params.leaderBotId}`)
      }
      const gate = await authorizePelagoGovernance(context, params, { action: 'group_meta.set' })
      const { expectedPurposeSignature, ...clean } = stripPelagoCaller(params)
      if (gate.verdict === 'propose') {
        return queueDepartmentProposal(
          context.runtime,
          gate,
          'group_meta.set',
          params.groupId,
          `Update channel metadata for ${params.groupId}`,
          params.reason,
          clean
        )
      }
      const before = await context.runtime.pelagoOrg.getGroupMeta(params.groupId)
      if (params.purpose !== undefined && expectedPurposeSignature !== undefined) {
        const cas =
          typeof context.runtime.pelagoOrg.upsertGroupMetaWithPurposePrecondition === 'function'
            ? await context.runtime.pelagoOrg.upsertGroupMetaWithPurposePrecondition(
                clean,
                expectedPurposeSignature
              )
            : (() => {
                const currentSig = getDiskBaselineSignature(before?.purpose ?? '')
                return currentSig !== expectedPurposeSignature
                  ? ({
                      ok: false as const,
                      conflict: true as const,
                      groupMeta: before,
                      purposeSignature: currentSig
                    })
                  : null
              })()
        if (cas && !cas.ok) {
          return cas
        }
        const groupMeta = cas ? cas.groupMeta : await context.runtime.pelagoOrg.upsertGroupMeta(clean)
        const purposeSignature = cas
          ? cas.purposeSignature
          : getDiskBaselineSignature(groupMeta.purpose ?? '')
        await recordDepartmentAudit(
          context.runtime,
          gate,
          'group_meta.set',
          params.groupId,
          `Updated channel type/leader for ${params.groupId}`,
          params.reason,
          { groupMeta: before },
          { groupMeta }
        )
        return { ok: true as const, groupMeta, purposeSignature }
      }
      const groupMeta = await context.runtime.pelagoOrg.upsertGroupMeta(clean)
      await recordDepartmentAudit(
        context.runtime,
        gate,
        'group_meta.set',
        params.groupId,
        `Updated channel type/leader for ${params.groupId}`,
        params.reason,
        { groupMeta: before },
        { groupMeta }
      )
      return {
        ok: true as const,
        groupMeta,
        purposeSignature: getDiskBaselineSignature(groupMeta.purpose ?? '')
      }
    }
  }),

  defineMethod({
    name: 'bots.org.departments.memory.get',
    permission: 'workspace',
    params: PelagoDepartmentMemoryGetParams,
    handler: async (params, context) => {
      if (!(await context.runtime.pelagoOrg.getDepartment(params.deptId))) {
        throw new InvalidArgumentError(`Department not found: ${params.deptId}`)
      }
      const botCliAuth = getContextBotCliAuth(context)
      if (botCliAuth !== null) {
        const callerBot =
          botCliAuth.kind === 'session'
            ? resolveBotForZtcEventSession(
                context.runtime,
                botCliAuth.sessionId,
                context.pairedDeviceId
              )
            : null
        const departments = await context.runtime.pelagoOrg.listDepartments().catch(() => [])
        const authorized = callerBot
          ? collectAuthorizedDepartmentsForDeliverables(callerBot, departments)
          : []
        if (!authorized.some((dept) => dept.deptId === params.deptId)) {
          throw new InvalidArgumentError(
            `Not authorized to read department MEMORY.md for ${params.deptId}.`
          )
        }
      }
      const text = await readPelagoDepartmentMemory(params.deptId)
      return { deptId: params.deptId, text, signature: getDiskBaselineSignature(text) }
    }
  }),

  defineMethod({
    name: 'bots.org.departments.memory.save',
    permission: 'workspace',
    params: PelagoDepartmentMemorySaveParams,
    handler: async (params, context) => {
      const dept = await context.runtime.pelagoOrg.getDepartment(params.deptId)
      if (!dept) {
        throw new InvalidArgumentError(`Department not found: ${params.deptId}`)
      }
      const gate = await authorizePelagoGovernance(context, params, {
        action: 'department.memory.set',
        targetDepartmentId: params.deptId
      })
      await assertNoSecretsInStagedWrite(params.text, `_departments/${params.deptId}/MEMORY.md`)
      if (gate.verdict === 'propose') {
        return queueDepartmentProposal(
          context.runtime,
          gate,
          'department.memory.set',
          params.deptId,
          `Update department MEMORY.md for "${dept.name}"`,
          params.reason,
          { text: params.text, expectedSignature: params.expectedSignature }
        )
      }
      return withPelagoDepartmentMemoryLock(params.deptId, async () => {
        const prev = await readPelagoDepartmentMemory(params.deptId)
        const res = await writePelagoDepartmentMemoryChecked(
          params.deptId,
          params.text,
          params.expectedSignature
        )
        if (!res.ok) {
          return {
            ok: false as const,
            conflict: true as const,
            deptId: params.deptId,
            text: res.text,
            signature: res.signature
          }
        }
        await recordDepartmentAudit(
          context.runtime,
          gate,
          'department.memory.set',
          params.deptId,
          `Updated department MEMORY.md for "${dept.name}"`,
          params.reason,
          { deptId: params.deptId, text: prev },
          { deptId: params.deptId, text: res.text }
        )
        return { ok: true as const, deptId: params.deptId, text: res.text, signature: res.signature }
      })
    }
  }),

  defineMethod({
    name: 'bots.org.departments.generateCharter',
    permission: 'workspace',
    params: PelagoDepartmentGenerateCharterParams,
    handler: async (params, context) => {
      localDesktopOwnerOnly(
        context,
        'Only the local desktop owner can generate department charters.'
      )
      return generatePelagoDepartmentCharter(params)
    }
  })
] as const
