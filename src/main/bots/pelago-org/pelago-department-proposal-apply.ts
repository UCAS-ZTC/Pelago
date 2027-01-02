// Zod-validated approval proposal execution for department & group-meta governance actions.
import { botMemoryDate } from '../../../shared/bot-memory-lines'
import { factWithoutLineStart } from '../../../shared/bot-memory-quick-add'
import {
  PelagoDepartmentAssignParams,
  PelagoDepartmentDeleteParams,
  PelagoDepartmentMemorySaveParams,
  PelagoDepartmentUpsertParams,
  PelagoGroupMetaSetParams
} from '../../../shared/ztc-bots/pelago-department-schema'
import type { PelagoGovernanceAction } from '../../../shared/ztc-bots/pelago-governance-contract'
import {
  keptMemoryNotes,
  memoryNotesOf,
  type PelagoMemoryNote
} from '../../../shared/ztc-bots/pelago-memory-notes'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { InvalidArgumentError } from '../../runtime/rpc/core'
import { runtimeBotGroups } from '../bot-group-runtime'
import { syncPelagoDepartmentChannel } from './pelago-department-channel-sync'
import { applyDepartmentUpsert } from './pelago-department-governance'
import {
  readPelagoDepartmentMemory,
  withPelagoDepartmentMemoryLock,
  writePelagoDepartmentMemory,
  writePelagoDepartmentMemoryChecked
} from './pelago-department-memory'
import { forgetDepartmentMemoryFact } from './pelago-department-memory-forget'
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
import { exactMemoryFact } from './pelago-memory-forget-match'
import { serializeScrubbedAuditSnapshot } from './pelago-shared-hub-governance'
import { assertNoSecretsInStagedWrite } from './pelago-subordinate-fs-safe'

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

type AddedNote = Pick<PelagoMemoryNote, 'text' | 'sourceLabel'>

/** One note as a line of the memory file. */
function memoryLine({ text, sourceLabel }: AddedNote): { fact: string; line: string } {
  const today = botMemoryDate(new Date())
  const fact = factWithoutLineStart(text.replace(/\r?\n+/g, ' '), today).trim()
  if (!fact || text.trim().length > DEPARTMENT_MEMORY_APPEND_MAX_CHARS) {
    throw new InvalidArgumentError('Invalid department.memory.set append text.')
  }
  const source = sourceLabel?.replace(/[\r\n]+/g, ' ').trim().slice(0, 80)
  return {
    fact,
    line: `- ${today} ${fact}${source ? ` · from: ${source}` : ''}`
  }
}

/** Writes the notes of one approval in one go, so one undo takes them all back. */
function appendToDepartmentMemory(
  deptId: string,
  notes: readonly AddedNote[]
): Promise<{ beforeJson: string; afterJson: string; auditTargetId: string }> {
  const wanted = notes.map(memoryLine)
  return withPelagoDepartmentMemoryLock(deptId, async () => {
    const prev = await readPelagoDepartmentMemory(deptId)
    const added = wanted.filter(({ fact }) => !departmentMemoryStates(prev, fact))
    const alreadyPresent = added.length === 0
    const addedLine = (alreadyPresent ? wanted : added).map(({ line }) => line).join('\n')
    const next = alreadyPresent
      ? prev
      : `${prev.trimEnd() ? `${prev.trimEnd()}\n` : ''}${addedLine}\n`
    if (!alreadyPresent) {
      await writePelagoDepartmentMemory(deptId, next)
    }
    return {
      beforeJson: await serializeDepartmentMemoryAppend(
        { deptId, addedLine: alreadyPresent ? null : addedLine },
        prev
      ),
      afterJson: await serializeDepartmentMemoryAppend({ deptId, addedLine, alreadyPresent }, next),
      auditTargetId: deptId
    }
  })
}

export async function applyApprovedDepartmentProposal(
  runtime: OrcaRuntimeService,
  action: PelagoGovernanceAction,
  targetId: string,
  payload: Record<string, unknown>
): Promise<{ beforeJson: string; afterJson: string; auditTargetId: string }> {
  if (action === 'department.upsert') {
    if (payload.op === 'sync_channel') {
      const deptId =
        typeof payload.deptId === 'string' && payload.deptId.trim()
          ? payload.deptId.trim()
          : targetId
      const dept = await runtime.pelagoOrg.getDepartment(deptId)
      if (!dept) {
        throw new InvalidArgumentError(`Department no longer exists: ${deptId}`)
      }
      const channelSync = await syncPelagoDepartmentChannel(runtime, dept, { force: true })
      const refreshed = (await runtime.pelagoOrg.getDepartment(deptId)) ?? dept
      return {
        beforeJson: await serializeScrubbedAuditSnapshot({ department: dept }),
        afterJson: await serializeScrubbedAuditSnapshot({ department: refreshed, channelSync }),
        auditTargetId: deptId
      }
    }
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
    const dept = await runtime.pelagoOrg.getDepartment(rawDeptId)
    if (!dept) {
      throw new InvalidArgumentError(`Department no longer exists: ${rawDeptId}`)
    }
    if (payload.op === 'forget') {
      const fact = typeof payload.fact === 'string' ? payload.fact.trim() : ''
      if (!fact) {
        throw new InvalidArgumentError('Invalid department.memory.set forget proposal: missing fact.')
      }
      return withPelagoDepartmentMemoryLock(rawDeptId, async () => {
        const { before, after } = await forgetDepartmentMemoryFact(rawDeptId, (memory) =>
          exactMemoryFact(memory, fact)
        )
        return {
          beforeJson: await serializeScrubbedAuditSnapshot(before),
          afterJson: await serializeScrubbedAuditSnapshot(after),
          auditTargetId: rawDeptId
        }
      })
    }
    if (payload.op === 'append') {
      const text = typeof payload.text === 'string' ? payload.text : ''
      const sourceLabel = typeof payload.sourceLabel === 'string' ? payload.sourceLabel : null
      const notes = memoryNotesOf(payload).length > 0 ? keptMemoryNotes(payload) : [{ text, sourceLabel }]
      for (const note of notes) {
        await assertNoSecretsInStagedWrite(`${note.text}\n${note.sourceLabel ?? ''}`, `_departments/${rawDeptId}/MEMORY.md`)
      }
      return appendToDepartmentMemory(rawDeptId, notes)
    }
    const parsed = parseOrThrow(
      PelagoDepartmentMemorySaveParams,
      { deptId: targetId, ...payload },
      'department.memory.set'
    )
    await assertNoSecretsInStagedWrite(parsed.text, `_departments/${parsed.deptId}/MEMORY.md`)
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
