// Zod-validated approval proposal execution for department & group-meta governance actions.
import { botMemoryDate } from '../../../shared/bot-memory-lines'
import {
  PelagoDepartmentAssignParams,
  PelagoDepartmentDeleteParams,
  PelagoDepartmentMemorySaveParams,
  PelagoDepartmentUpsertParams,
  PelagoGroupMetaSetParams
} from '../../../shared/ztc-bots/pelago-department-schema'
import type { PelagoGovernanceAction } from '../../../shared/ztc-bots/pelago-governance-contract'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { InvalidArgumentError } from '../../runtime/rpc/core'
import { runtimeBotGroups } from '../bot-group-runtime'
import { applyDepartmentUpsert } from './pelago-department-governance'
import {
  readPelagoDepartmentMemory,
  withPelagoDepartmentMemoryLock,
  writePelagoDepartmentMemory,
  writePelagoDepartmentMemoryChecked
} from './pelago-department-memory'
import {
  DEPARTMENT_MEMORY_APPEND_MAX_CHARS,
  departmentMemoryStates
} from './pelago-department-memory-proposal'
import {
  departmentMemorySnapshot,
  serializeDepartmentMemoryAppend
} from './pelago-department-memory-snapshot'
import { applyDepartmentDelete, applyDepartmentMemberAssign } from './pelago-department-mutations'
import { departmentMemoryChangedText } from './pelago-governance-refusal-copy'
import { serializeScrubbedAuditSnapshot } from './pelago-shared-hub-governance'

export const hasLiveDepartmentGroup = (runtime: OrcaRuntimeService, groupId: string): boolean =>
  !runtime.bots.enabled() ||
  runtimeBotGroups(runtime)
    .store.listing()
    .some((group) => group.id === groupId)

function parseOrThrow<T>(
  schema: {
    safeParse: (
      v: unknown
    ) => { success: true; data: T } | { success: false; error: { message: string } }
  },
  raw: unknown,
  label: string
): T {
  const parsed = schema.safeParse(raw)
  if (!parsed.success) {
    throw new InvalidArgumentError(`Invalid ${label} proposal payload: ${parsed.error.message}`)
  }
  return parsed.data
}

export function isDepartmentGovernanceAction(action: PelagoGovernanceAction): boolean {
  return (
    action === 'department.upsert' ||
    action === 'department.delete' ||
    action === 'department.assign' ||
    action === 'department.memory.set' ||
    action === 'group_meta.set'
  )
}

export async function applyApprovedDepartmentProposal(
  runtime: OrcaRuntimeService,
  action: PelagoGovernanceAction,
  targetId: string,
  payload: Record<string, unknown>
): Promise<{ beforeJson: string; afterJson: string; auditTargetId: string }> {
  if (action === 'department.upsert') {
    const parsed = parseOrThrow(PelagoDepartmentUpsertParams, payload, 'department.upsert')
    const res = await applyDepartmentUpsert(runtime, parsed)
    return {
      beforeJson: await serializeScrubbedAuditSnapshot(res.before),
      afterJson: await serializeScrubbedAuditSnapshot(res.after),
      auditTargetId: res.department.deptId
    }
  }
  if (action === 'department.delete') {
    const parsed = parseOrThrow(
      PelagoDepartmentDeleteParams,
      { deptId: targetId, ...payload },
      'department.delete'
    )
    const res = await applyDepartmentDelete(
      runtime,
      parsed.deptId,
      Boolean(parsed.deleteLinkedChannel)
    )
    return {
      beforeJson: await serializeScrubbedAuditSnapshot(res.before),
      afterJson: await serializeScrubbedAuditSnapshot({
        deleted: true,
        promotedChildIds: res.promotedChildIds
      }),
      auditTargetId: parsed.deptId
    }
  }
  if (action === 'department.assign') {
    const parsed = parseOrThrow(PelagoDepartmentAssignParams, payload, 'department.assign')
    const res = await applyDepartmentMemberAssign(
      runtime,
      parsed.deptId,
      parsed.botIds,
      parsed.followDepartmentLine !== false
    )
    return {
      beforeJson: await serializeScrubbedAuditSnapshot(res.before),
      afterJson: await serializeScrubbedAuditSnapshot(res.after),
      auditTargetId: parsed.deptId ?? 'unassigned'
    }
  }
  if (action === 'department.memory.set') {
    const rawDeptId =
      typeof payload.deptId === 'string' && payload.deptId.trim() ? payload.deptId.trim() : targetId
    const op = payload.op === 'append' ? 'append' : 'replace'
    const dept = await runtime.pelagoOrg.getDepartment(rawDeptId)
    if (!dept) {
      throw new InvalidArgumentError(`Department no longer exists: ${rawDeptId}`)
    }
    if (op === 'append') {
      const rawText = typeof payload.text === 'string' ? payload.text.trim() : ''
      if (!rawText || rawText.length > DEPARTMENT_MEMORY_APPEND_MAX_CHARS) {
        throw new InvalidArgumentError('Invalid department.memory.set append text.')
      }
      const cleanLine = rawText.replace(/\r?\n+/g, ' ').replace(/^[-*]\s+/, '').trim()
      if (!cleanLine) {
        throw new InvalidArgumentError('Invalid department.memory.set append text.')
      }
      const sourceLabel =
        typeof payload.sourceLabel === 'string' && payload.sourceLabel.trim()
          ? payload.sourceLabel.replace(/[\r\n]+/g, ' ').trim().slice(0, 80)
          : ''
      const formatted = `- [${botMemoryDate(new Date())}] ${cleanLine}${sourceLabel ? ` · from: ${sourceLabel}` : ''}`
      return withPelagoDepartmentMemoryLock(rawDeptId, async () => {
        const prev = await readPelagoDepartmentMemory(rawDeptId)
        const alreadyPresent = departmentMemoryStates(prev, cleanLine)
        const nextText = alreadyPresent
          ? prev
          : prev.trimEnd()
            ? `${prev.trimEnd()}\n${formatted}\n`
            : `${formatted}\n`
        if (!alreadyPresent) {
          await writePelagoDepartmentMemory(rawDeptId, nextText)
        }
        return {
          beforeJson: await serializeDepartmentMemoryAppend(
            { deptId: rawDeptId, addedLine: alreadyPresent ? null : formatted },
            prev
          ),
          afterJson: await serializeDepartmentMemoryAppend(
            { deptId: rawDeptId, addedLine: formatted, alreadyPresent },
            nextText
          ),
          auditTargetId: rawDeptId
        }
      })
    }
    const parsed = parseOrThrow(
      PelagoDepartmentMemorySaveParams,
      { deptId: targetId, ...payload },
      'department.memory.set'
    )
    return withPelagoDepartmentMemoryLock(parsed.deptId, async () => {
      const prev = await readPelagoDepartmentMemory(parsed.deptId)
      // A request queued before signatures were kept has none and applies as it always did.
      const saved = await writePelagoDepartmentMemoryChecked(
        parsed.deptId,
        parsed.text,
        parsed.expectedSignature
      )
      if (!saved.ok) {
        throw new InvalidArgumentError(departmentMemoryChangedText())
      }
      return {
        beforeJson: await serializeScrubbedAuditSnapshot(
          departmentMemorySnapshot(parsed.deptId, prev)
        ),
        afterJson: await serializeScrubbedAuditSnapshot(
          departmentMemorySnapshot(parsed.deptId, saved.text)
        ),
        auditTargetId: parsed.deptId
      }
    })
  }
  const parsed = parseOrThrow(
    PelagoGroupMetaSetParams,
    { groupId: targetId, ...payload },
    'group_meta.set'
  )
  if (!hasLiveDepartmentGroup(runtime, parsed.groupId)) {
    throw new InvalidArgumentError(`Channel/group no longer exists: ${parsed.groupId}`)
  }
  if (parsed.leaderBotId && !runtime.bots.list().some((bot) => bot.id === parsed.leaderBotId)) {
    throw new InvalidArgumentError(`Leader bot no longer exists: ${parsed.leaderBotId}`)
  }
  const prevMeta = await runtime.pelagoOrg.getGroupMeta(parsed.groupId)
  const saved = await runtime.pelagoOrg.upsertGroupMeta({
    groupId: parsed.groupId,
    kind: parsed.kind,
    customKindLabel: parsed.customKindLabel,
    leaderBotId: parsed.leaderBotId,
    purpose: parsed.purpose
  })
  return {
    beforeJson: await serializeScrubbedAuditSnapshot({ groupMeta: prevMeta }),
    afterJson: await serializeScrubbedAuditSnapshot({ groupMeta: saved }),
    auditTargetId: parsed.groupId
  }
}
