// Zod-validated approval proposal execution and 1-click audit rollback for department & group-meta actions.
import {
  PelagoDepartmentAssignParams,
  PelagoDepartmentDeleteParams,
  PelagoDepartmentMemorySaveParams,
  PelagoDepartmentUpsertParams,
  PelagoGroupMetaSetParams,
  type PelagoDepartmentRecord,
  type PelagoGroupMetaRecord
} from '../../../shared/ztc-bots/pelago-department-schema'
import { validateDepartmentUpsert } from '../../../shared/ztc-bots/pelago-department-tree'
import type {
  PelagoGovernanceAction,
  PelagoGovernanceAuditRecord
} from '../../../shared/ztc-bots/pelago-governance-contract'
import { normalizeBotOrg } from '../../../shared/ztc-bots/pelago-org-tree'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { InvalidArgumentError } from '../../runtime/rpc/core'
import { runtimeBotGroups } from '../bot-group-runtime'
import { syncAffectedPelagoDepartmentChannels } from './pelago-department-channel-sync'
import { applyDepartmentUpsert } from './pelago-department-governance'
import {
  applyDepartmentDelete,
  applyDepartmentMemberAssign,
  buildBotOrgRecord,
  restoreDepartmentVaultAcl,
  type BotOrgSnap
} from './pelago-department-mutations'
import { botMemoryDate } from '../../../shared/bot-memory-lines'
import {
  readPelagoDepartmentMemory,
  withPelagoDepartmentMemoryLock,
  writePelagoDepartmentMemory
} from './pelago-department-memory'

const hasLiveGroup = (runtime: OrcaRuntimeService, groupId: string) =>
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
      beforeJson: JSON.stringify(res.before),
      afterJson: JSON.stringify(res.after),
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
      beforeJson: JSON.stringify(res.before),
      afterJson: JSON.stringify({ deleted: true, promotedChildIds: res.promotedChildIds }),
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
      beforeJson: JSON.stringify(res.before),
      afterJson: JSON.stringify(res.after),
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
      if (!rawText || rawText.length > 2_000) {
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
        const alreadyPresent = prev
          .split(/\r?\n/)
          .some((line) => line.toLowerCase().includes(cleanLine.toLowerCase()))
        const nextText = alreadyPresent
          ? prev
          : prev.trimEnd()
            ? `${prev.trimEnd()}\n${formatted}\n`
            : `${formatted}\n`
        if (!alreadyPresent) {
          await writePelagoDepartmentMemory(rawDeptId, nextText)
        }
        return {
          beforeJson: JSON.stringify({
            deptId: rawDeptId,
            op: 'append',
            addedLine: alreadyPresent ? null : formatted
          }),
          afterJson: JSON.stringify({
            deptId: rawDeptId,
            op: 'append',
            addedLine: formatted,
            alreadyPresent
          }),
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
      const next = await writePelagoDepartmentMemory(parsed.deptId, parsed.text)
      return {
        beforeJson: JSON.stringify({ deptId: parsed.deptId, text: prev }),
        afterJson: JSON.stringify({ deptId: parsed.deptId, text: next }),
        auditTargetId: parsed.deptId
      }
    })
  }
  const parsed = parseOrThrow(
    PelagoGroupMetaSetParams,
    { groupId: targetId, ...payload },
    'group_meta.set'
  )
  if (!hasLiveGroup(runtime, parsed.groupId)) {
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
    beforeJson: JSON.stringify({ groupMeta: prevMeta }),
    afterJson: JSON.stringify({ groupMeta: saved }),
    auditTargetId: parsed.groupId
  }
}

function sanitizeDeptSnapshotForRestore(
  runtime: OrcaRuntimeService,
  snap: PelagoDepartmentRecord,
  liveDepts: readonly PelagoDepartmentRecord[]
): PelagoDepartmentRecord {
  const bots = runtime.bots.list()
  const parentExists = snap.parentDeptId
    ? liveDepts.some((entry) => entry.deptId === snap.parentDeptId && entry.deptId !== snap.deptId)
    : false
  const headExists = snap.headBotId ? bots.some((bot) => bot.id === snap.headBotId) : false
  const groupExists =
    snap.linkedGroupId && runtime.bots.enabled()
      ? runtimeBotGroups(runtime)
          .store.listing()
          .some((group) => group.id === snap.linkedGroupId) &&
        !liveDepts.some(
          (entry) => entry.linkedGroupId === snap.linkedGroupId && entry.deptId !== snap.deptId
        )
      : false
  return {
    ...snap,
    parentDeptId: parentExists ? snap.parentDeptId : null,
    headBotId: headExists ? snap.headBotId : null,
    linkedGroupId: groupExists ? snap.linkedGroupId : null
  }
}

export async function rollbackDepartmentAudit(
  runtime: OrcaRuntimeService,
  audit: PelagoGovernanceAuditRecord,
  before: Record<string, unknown>
): Promise<void> {
  const restoreBots = async (snaps: unknown) => {
    if (!Array.isArray(snaps)) {
      return
    }
    const liveDepts = new Set((await runtime.pelagoOrg.listDepartments()).map((d) => d.deptId))
    const touched: (string | null | undefined)[] = []
    for (const entry of snaps as BotOrgSnap[]) {
      const live = runtime.bots.list().find((bot) => bot.id === entry.botId)
      if (!live) {
        continue
      }
      touched.push(live.org?.departmentId, entry.org?.departmentId)
      const safeOrg =
        entry.org?.departmentId && !liveDepts.has(entry.org.departmentId)
          ? buildBotOrgRecord(normalizeBotOrg({ org: entry.org }), {
              departmentId: null,
              department: null
            })
          : (entry.org ?? null)
      await runtime.bots.update(entry.botId, { org: safeOrg })
    }
    await syncAffectedPelagoDepartmentChannels(runtime, touched)
  }

  if (audit.action === 'department.upsert') {
    const prevDept = (before.department ?? null) as PelagoDepartmentRecord | null
    if (prevDept) {
      const liveDepts = await runtime.pelagoOrg.listDepartments()
      const safe = sanitizeDeptSnapshotForRestore(runtime, prevDept, liveDepts)
      const check = validateDepartmentUpsert(liveDepts, runtime.bots.list(), safe)
      if (!check.ok) {
        throw new InvalidArgumentError(`Cannot roll back department: ${check.message}`)
      }
      await runtime.pelagoOrg.upsertDepartment(safe)
      await restoreBots(before.botSnapshots)
      await syncAffectedPelagoDepartmentChannels(runtime, [safe.deptId])
    } else {
      // Clear any bots attached after department creation before removing the created record.
      for (const bot of runtime.bots.list()) {
        const org = normalizeBotOrg(bot)
        if (org.departmentId === audit.targetId) {
          await runtime.bots.update(bot.id, {
            org: buildBotOrgRecord(org, { departmentId: null, department: null })
          })
        }
      }
      const createdDept = await runtime.pelagoOrg.getDepartment(audit.targetId)
      await runtime.pelagoOrg.deleteDepartment(audit.targetId)
      if (createdDept?.linkedGroupId) {
        await runtime.pelagoOrg.upsertGroupMeta({
          groupId: createdDept.linkedGroupId,
          kind: 'squad',
          customKindLabel: null
        })
      }
      await restoreBots(before.botSnapshots)
    }
    return
  }
  if (audit.action === 'department.delete') {
    const prevDept = (before.department ?? null) as PelagoDepartmentRecord | null
    if (!prevDept) {
      throw new InvalidArgumentError('No department snapshot available to roll back.')
    }
    const liveDepts = await runtime.pelagoOrg.listDepartments()
    const safe = sanitizeDeptSnapshotForRestore(runtime, prevDept, liveDepts)
    await runtime.pelagoOrg.upsertDepartment(safe)
    const afterRestore = await runtime.pelagoOrg.listDepartments()
    if (Array.isArray(before.childIds)) {
      for (const childId of before.childIds.map(String)) {
        const child = afterRestore.find((entry) => entry.deptId === childId)
        if (
          child &&
          validateDepartmentUpsert(afterRestore, runtime.bots.list(), {
            deptId: child.deptId,
            name: child.name,
            parentDeptId: safe.deptId
          }).ok
        ) {
          await runtime.pelagoOrg.upsertDepartment({
            deptId: child.deptId,
            name: child.name,
            parentDeptId: safe.deptId
          })
        }
      }
    }
    const prevMeta = (before.groupMeta ?? null) as PelagoGroupMetaRecord | null
    if (prevMeta && safe.linkedGroupId === prevMeta.groupId) {
      await runtime.pelagoOrg.upsertGroupMeta(prevMeta)
    }
    if (typeof before.departmentMemory === 'string' && before.departmentMemory.length > 0) {
      await writePelagoDepartmentMemory(safe.deptId, before.departmentMemory)
    }
    await restoreDepartmentVaultAcl(safe.deptId, before.vaultAclSnapshots)
    await restoreBots(before.botSnapshots)
    await syncAffectedPelagoDepartmentChannels(runtime, [safe.deptId])
    return
  }
  if (audit.action === 'department.assign') {
    await restoreBots(before.botSnapshots)
    return
  }
  if (audit.action === 'department.memory.set') {
    const deptId = String(before.deptId ?? audit.targetId)
    if (!(await runtime.pelagoOrg.getDepartment(deptId))) {
      throw new InvalidArgumentError(`Department no longer exists: ${deptId}`)
    }
    if (before.op === 'append') {
      const addedLine = typeof before.addedLine === 'string' ? before.addedLine.trim() : null
      if (!addedLine) {
        return
      }
      await withPelagoDepartmentMemoryLock(deptId, async () => {
        const current = await readPelagoDepartmentMemory(deptId)
        const filtered = current
          .split(/\r?\n/)
          .filter((line) => line.trim() !== addedLine)
          .join('\n')
        const normalized = filtered.trim() ? `${filtered.trimEnd()}\n` : ''
        await writePelagoDepartmentMemory(deptId, normalized)
      })
      return
    }
    if (typeof before.text !== 'string') {
      throw new InvalidArgumentError('No previous department memory snapshot to roll back.')
    }
    const priorText = before.text
    await withPelagoDepartmentMemoryLock(deptId, async () => {
      await writePelagoDepartmentMemory(deptId, priorText)
    })
    return
  }
  if (audit.action === 'group_meta.set') {
    const prevMeta = (before.groupMeta ?? null) as PelagoGroupMetaRecord | null
    if (prevMeta && !hasLiveGroup(runtime, prevMeta.groupId)) {
      throw new InvalidArgumentError(`Channel/group no longer exists: ${prevMeta.groupId}`)
    }
    await (prevMeta
      ? runtime.pelagoOrg.upsertGroupMeta(prevMeta)
      : runtime.pelagoOrg.deleteGroupMeta(audit.targetId))
  }
}
