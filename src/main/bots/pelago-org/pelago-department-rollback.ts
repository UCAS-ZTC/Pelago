// 1-click audit rollback for department & group-meta governance actions.
import type {
  PelagoDepartmentRecord,
  PelagoGroupMetaRecord
} from '../../../shared/ztc-bots/pelago-department-schema'
import { validateDepartmentUpsert } from '../../../shared/ztc-bots/pelago-department-tree'
import type { PelagoGovernanceAuditRecord } from '../../../shared/ztc-bots/pelago-governance-contract'
import { normalizeBotOrg } from '../../../shared/ztc-bots/pelago-org-tree'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { InvalidArgumentError } from '../../runtime/rpc/core'
import { runtimeBotGroups } from '../bot-group-runtime'
import { syncAffectedPelagoDepartmentChannels } from './pelago-department-channel-sync'
import {
  readPelagoDepartmentMemory,
  withPelagoDepartmentMemoryLock,
  writePelagoDepartmentMemory
} from './pelago-department-memory'
import {
  buildBotOrgRecord,
  restoreDepartmentVaultAcl,
  type BotOrgSnap
} from './pelago-department-mutations'
import { hasLiveDepartmentGroup } from './pelago-department-proposal-apply'
import { rolledBackMemoryText } from './pelago-shared-memory-rollback'

export {
  applyApprovedDepartmentProposal,
  isDepartmentGovernanceAction
} from './pelago-department-proposal-apply'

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
  before: Record<string, unknown>,
  after: Record<string, unknown> = {}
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
      // One approval may have added several lines.
      const added = typeof before.addedLine === 'string' ? before.addedLine.split('\n') : []
      const addedLines = new Set(added.map((line) => line.trim()).filter(Boolean))
      if (addedLines.size === 0) {
        return
      }
      await withPelagoDepartmentMemoryLock(deptId, async () => {
        const current = await readPelagoDepartmentMemory(deptId)
        const filtered = current
          .split(/\r?\n/)
          .filter((line) => !addedLines.has(line.trim()))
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
    const changedTo = after.text
    await withPelagoDepartmentMemoryLock(deptId, async () => {
      await writePelagoDepartmentMemory(
        deptId,
        typeof changedTo === 'string'
          ? rolledBackMemoryText(await readPelagoDepartmentMemory(deptId), {
              before: priorText,
              after: changedTo
            })
          : priorText
      )
    })
    return
  }
  if (audit.action === 'group_meta.set') {
    const prevMeta = (before.groupMeta ?? null) as PelagoGroupMetaRecord | null
    if (prevMeta && !hasLiveDepartmentGroup(runtime, prevMeta.groupId)) {
      throw new InvalidArgumentError(`Channel/group no longer exists: ${prevMeta.groupId}`)
    }
    await (prevMeta
      ? runtime.pelagoOrg.upsertGroupMeta(prevMeta)
      : runtime.pelagoOrg.deleteGroupMeta(audit.targetId))
  }
}
