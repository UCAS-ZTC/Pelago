// Pre-validated delete, member-assignment, and org-record helpers for Pelago Departments.
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import type { PelagoBotOrg } from '../../../shared/ztc-bots/pelago-org-schema'
import { normalizeBotOrg } from '../../../shared/ztc-bots/pelago-org-tree'
import { validateEffectiveOrgGraph } from '../../../shared/ztc-bots/pelago-org-tree-validation'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { InvalidArgumentError } from '../../runtime/rpc/core'
import { runtimeBotGroups } from '../bot-group-runtime'
import { getHostPelagoCredentialVaultStore } from '../pelago-vault/pelago-credential-vault-store'
import { syncAffectedPelagoDepartmentChannels } from './pelago-department-channel-sync'

export type BotOrgSnap = { botId: string; org: PelagoBotOrg | null }

export function buildBotOrgRecord(
  base: ReturnType<typeof normalizeBotOrg>,
  overrides: Partial<{
    role: PelagoBotOrg['role']
    title: string | null
    level: string | null
    department: string | null
    departmentId: string | null
    managerBotId: string | null
    authority: PelagoBotOrg['authority'] | null
  }>
): PelagoBotOrg {
  const role = overrides.role ?? base.role
  const title = overrides.title !== undefined ? overrides.title : base.title
  const level = overrides.level !== undefined ? overrides.level : base.level
  const department = overrides.department !== undefined ? overrides.department : base.department
  const departmentId =
    overrides.departmentId !== undefined ? overrides.departmentId : base.departmentId
  const managerBotId =
    role === 'chief'
      ? null
      : overrides.managerBotId !== undefined
        ? overrides.managerBotId
        : base.managerBotId
  const authority = overrides.authority !== undefined ? overrides.authority : base.authority
  return {
    role,
    ...(title ? { title } : {}),
    ...(level ? { level } : {}),
    ...(department ? { department } : {}),
    departmentId: departmentId || null,
    managerBotId,
    ...(authority && Object.keys(authority).length > 0 ? { authority } : {})
  }
}

export async function applyDepartmentDelete(
  runtime: OrcaRuntimeService,
  deptId: string,
  deleteLinkedChannel = false
): Promise<{
  deleted: PelagoDepartmentRecord
  promotedChildIds: string[]
  before: Record<string, unknown>
}> {
  const existing = await runtime.pelagoOrg.getDepartment(deptId)
  if (!existing) {
    throw new InvalidArgumentError(`Department not found: ${deptId}`)
  }
  const childIds = (await runtime.pelagoOrg.listDepartments())
    .filter((entry) => entry.parentDeptId === deptId)
    .map((entry) => entry.deptId)
  const prevGroupMeta = existing.linkedGroupId
    ? await runtime.pelagoOrg.getGroupMeta(existing.linkedGroupId)
    : null
  const result = await runtime.pelagoOrg.deleteDepartment(deptId)
  await getHostPelagoCredentialVaultStore()
    .pruneDeletedDepartmentAcl(deptId)
    .catch(() => {})
  const botSnapshots: BotOrgSnap[] = []
  for (const bot of runtime.bots.list()) {
    const org = normalizeBotOrg(bot)
    if (org.departmentId === deptId) {
      botSnapshots.push({ botId: bot.id, org: bot.org ?? null })
      await runtime.bots.update(bot.id, {
        org: buildBotOrgRecord(org, { departmentId: null, department: null })
      })
    }
  }
  if (existing.linkedGroupId && runtime.bots.enabled()) {
    if (deleteLinkedChannel) {
      await runtimeBotGroups(runtime)
        .delete(existing.linkedGroupId)
        .catch(() => {})
      await runtime.pelagoOrg.deleteGroupMeta(existing.linkedGroupId).catch(() => {})
    } else {
      await runtime.pelagoOrg.upsertGroupMeta({
        groupId: existing.linkedGroupId,
        kind: 'squad',
        customKindLabel: null
      })
    }
  }
  return {
    deleted: result.deleted ?? existing,
    promotedChildIds: result.promotedChildIds,
    before: {
      department: { ...existing, ...(deleteLinkedChannel ? { linkedGroupId: null } : {}) },
      childIds,
      botSnapshots,
      groupMeta: deleteLinkedChannel ? null : prevGroupMeta
    }
  }
}

export async function applyDepartmentMemberAssign(
  runtime: OrcaRuntimeService,
  deptId: string | null,
  botIds: readonly string[],
  followDepartmentLine = true
): Promise<{
  updatedCount: number
  before: Record<string, unknown>
  after: Record<string, unknown>
}> {
  const allDepts = await runtime.pelagoOrg.listDepartments()
  const dept = deptId ? (allDepts.find((entry) => entry.deptId === deptId) ?? null) : null
  if (deptId && !dept) {
    throw new InvalidArgumentError(`Department not found: ${deptId}`)
  }
  const bots = runtime.bots.list()
  const uniqueIds = [...new Set(botIds)]
  for (const botId of uniqueIds) {
    const bot = bots.find((entry) => entry.id === botId)
    if (!bot) {
      throw new InvalidArgumentError(`Bot not found: ${botId}`)
    }
    if (dept && normalizeBotOrg(bot).role === 'chief') {
      throw new InvalidArgumentError(
        `Cannot assign Chief "${bot.name}" as a regular department member.`
      )
    }
  }
  const targetSet = new Set(uniqueIds)
  const simBots = bots.map((bot) =>
    targetSet.has(bot.id)
      ? {
          ...bot,
          org: buildBotOrgRecord(normalizeBotOrg(bot), {
            departmentId: dept ? dept.deptId : null,
            department: dept ? dept.name : null,
            ...(followDepartmentLine ? { managerBotId: null } : {})
          })
        }
      : bot
  )
  const graphCheck = validateEffectiveOrgGraph(simBots, allDepts)
  if (!graphCheck.ok) {
    throw new InvalidArgumentError(graphCheck.message)
  }
  const botSnapshots: BotOrgSnap[] = []
  const touchedDeptIds = new Set<string>(dept ? [dept.deptId] : [])
  try {
    for (const botId of uniqueIds) {
      const live = runtime.bots.list().find((entry) => entry.id === botId)
      if (!live) {
        continue
      }
      const org = normalizeBotOrg(live)
      if (org.departmentId) {
        touchedDeptIds.add(org.departmentId)
      }
      botSnapshots.push({ botId: live.id, org: live.org ?? null })
      await runtime.bots.update(live.id, {
        org: buildBotOrgRecord(org, {
          departmentId: dept ? dept.deptId : null,
          department: dept ? dept.name : null,
          ...(followDepartmentLine ? { managerBotId: null } : {})
        })
      })
    }
  } catch (error) {
    for (const snap of botSnapshots.toReversed()) {
      await runtime.bots.update(snap.botId, { org: snap.org ?? null }).catch(() => {})
    }
    throw error
  }
  await syncAffectedPelagoDepartmentChannels(runtime, [...touchedDeptIds])
  return {
    updatedCount: botSnapshots.length,
    before: { botSnapshots },
    after: { deptId: dept?.deptId ?? null, botIds: botSnapshots.map((entry) => entry.botId) }
  }
}
