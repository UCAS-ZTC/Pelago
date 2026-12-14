// Safe department head restoration after `.pelago.json` snapshot bot import (prevents cross-department hijacking).
import type { Bot } from '../../../../shared/bot-types'
import type {
  PelagoCompanySnapshot,
  PelagoSnapshotImportMode
} from '../../../../shared/ztc-bots/pelago-company-snapshot-schema'
import { listLiveHostBotsForSnapshot } from './pelago-company-snapshot-bots-topics'
import { isLegacySnapshotRpcError } from './pelago-company-snapshot-fabric-import'
import {
  fetchPelagoOrgState,
  upsertPelagoDepartment,
  type PelagoOrgRpcTarget
} from './pelago-org-client'

function pickUniqueCandidate(
  candidates: readonly Bot[],
  liveDeptId: string,
  preExistingBotIds: ReadonlySet<string>,
  preferredHeadBotId: string | null | undefined
): Bot | null {
  if (candidates.length === 0) {
    return null
  }
  if (candidates.length === 1) {
    return candidates[0]!
  }
  const inDept = candidates.filter((bot) => bot.org?.departmentId === liveDeptId)
  if (inDept.length === 1) {
    return inDept[0]!
  }
  const narrowed = inDept.length > 1 ? inDept : candidates
  const importedOnly = narrowed.filter((bot) => !preExistingBotIds.has(bot.id))
  if (importedOnly.length === 1) {
    return importedOnly[0]!
  }
  const finalPool = importedOnly.length > 1 ? importedOnly : narrowed
  if (preferredHeadBotId) {
    const idMatch = finalPool.filter((bot) => bot.id === preferredHeadBotId)
    if (idMatch.length === 1) {
      return idMatch[0]!
    }
  }
  return null
}

/** Restores department `headBotId` bindings after bots are created/mapped without hijacking other departments' bots. */
export async function restoreSnapshotDepartmentHeads(params: {
  incoming: PelagoCompanySnapshot
  snapshotIdToLiveId: ReadonlyMap<string, string>
  mode: PelagoSnapshotImportMode
  target: PelagoOrgRpcTarget
  preExistingBotIds?: ReadonlySet<string>
}): Promise<number> {
  const deptsWithHeadSpec = (params.incoming.departments ?? []).filter(
    (dept) => dept.headBotId !== undefined || dept.headBotName !== undefined
  )
  if (deptsWithHeadSpec.length === 0) {
    return 0
  }
  const [freshOrg, liveBots] = await Promise.all([
    fetchPelagoOrgState(params.target),
    listLiveHostBotsForSnapshot(params.target)
  ])
  const preExistingBotIds = params.preExistingBotIds ?? new Set<string>()
  const liveDeptById = new Map((freshOrg.departments ?? []).map((dept) => [dept.deptId, dept]))
  const liveHeadByDeptId = new Map(
    (freshOrg.departments ?? []).map((dept) => [dept.deptId, dept.headBotId])
  )
  const liveBotById = new Map(liveBots.map((bot) => [bot.id, bot]))
  const liveBotsByLowerName = new Map<string, Bot[]>()
  for (const bot of liveBots) {
    const key = bot.name.trim().toLowerCase()
    const bucket = liveBotsByLowerName.get(key)
    if (bucket) {
      bucket.push(bot)
    } else {
      liveBotsByLowerName.set(key, [bot])
    }
  }

  const isHeadingOtherDept = (botId: string, targetDeptId: string): boolean => {
    for (const [deptId, headId] of liveHeadByDeptId.entries()) {
      if (deptId !== targetDeptId && headId === botId) {
        return true
      }
    }
    return false
  }

  const isEligibleMergeHead = (bot: Bot, targetDeptId: string): boolean => {
    if (isHeadingOtherDept(bot.id, targetDeptId)) {
      return false
    }
    const botDeptId = bot.org?.departmentId ?? null
    return botDeptId === null || botDeptId === targetDeptId
  }

  let restoredCount = 0
  for (const spec of deptsWithHeadSpec) {
    const liveDeptId = params.snapshotIdToLiveId.get(spec.deptId) ?? spec.deptId
    const liveDept = liveDeptById.get(liveDeptId)
    if (!liveDept) {
      continue
    }
    const currentHeadId = liveHeadByDeptId.get(liveDeptId) ?? null
    const rawNameMatches = spec.headBotName
      ? (liveBotsByLowerName.get(spec.headBotName.trim().toLowerCase()) ?? [])
      : []
    const eligibleNameMatches =
      params.mode === 'merge'
        ? rawNameMatches.filter((bot) => isEligibleMergeHead(bot, liveDeptId))
        : rawNameMatches
    const nameCandidate = pickUniqueCandidate(
      eligibleNameMatches,
      liveDeptId,
      preExistingBotIds,
      spec.headBotId
    )
    const rawIdCandidate =
      rawNameMatches.length === 0 && spec.headBotId ? liveBotById.get(spec.headBotId) : undefined
    const idCandidate =
      rawIdCandidate && (params.mode !== 'merge' || isEligibleMergeHead(rawIdCandidate, liveDeptId))
        ? rawIdCandidate
        : null
    const resolvedHeadId = nameCandidate?.id ?? idCandidate?.id ?? null

    let desiredHeadId: string | null | undefined
    if (params.mode === 'merge') {
      const hasValidLiveHead = Boolean(currentHeadId && liveBotById.has(currentHeadId))
      if (hasValidLiveHead || !resolvedHeadId) {
        continue
      }
      desiredHeadId = resolvedHeadId
    } else if (spec.headBotId === null && !spec.headBotName) {
      desiredHeadId = null
    } else if (resolvedHeadId) {
      desiredHeadId = resolvedHeadId
    } else {
      continue
    }

    if (desiredHeadId === currentHeadId) {
      continue
    }
    await upsertPelagoDepartment(
      {
        deptId: liveDept.deptId,
        name: liveDept.name,
        headBotId: desiredHeadId,
        promoteHeadToLead: false
      },
      params.target
    ).catch((err: unknown) => {
      if (!isLegacySnapshotRpcError(err)) {
        throw err
      }
    })
    liveHeadByDeptId.set(liveDeptId, desiredHeadId)
    restoredCount += 1
  }
  return restoredCount
}
