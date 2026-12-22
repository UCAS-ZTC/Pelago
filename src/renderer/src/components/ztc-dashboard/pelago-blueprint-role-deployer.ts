// Optional idempotent starter-employee deployer for Company Blueprints (zero auto-greeting token burn).
import { createBot } from '@/lib/bot-catalog'
import { botHostTarget } from '@/lib/bot-hosts'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { isBotAgent, type Bot, type BotAgent } from '../../../../shared/bot-types'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { sliceAtCodeUnitLimit } from '../../../../shared/text/surrogate-safe-text-slice'
import type { PelagoDepartmentRecord } from '../../../../shared/ztc-bots/pelago-department-schema'
import { findChiefBot, normalizeBotOrg } from '../../../../shared/ztc-bots/pelago-org-tree'
import {
  assignPelagoBotOrg,
  upsertPelagoDepartment,
  type PelagoOrgRpcTarget
} from '../pelago-org/pelago-org-client'
import {
  BLUEPRINT_STARTER_ROLES,
  type BlueprintStarterRoleSpec
} from './pelago-blueprint-starter-roles'
import type { PelagoCompanyBlueprint } from './pelago-company-blueprints'
import { resolvePelagoBotLanguage, type PelagoBotLanguage } from './pelago-welcome-starter-options'

export type BlueprintTranslateFn = (
  key: string,
  fallback: string,
  params?: Record<string, string | number>
) => string

const STARTER_NAME_MAX = 60
const STARTER_TITLE_MAX = 48

function formatStarterName(raw: string): string {
  return sliceAtCodeUnitLimit(raw.trim(), STARTER_NAME_MAX).trim()
}

function formatStarterTitle(raw: string): string {
  return sliceAtCodeUnitLimit(raw.trim(), STARTER_TITLE_MAX).trim()
}

export function findMatchingStarterBot(
  spec: BlueprintStarterRoleSpec,
  resolvedDeptId: string | null,
  existingBots: readonly Bot[],
  t: BlueprintTranslateFn
): Bot | null {
  const localizedName = formatStarterName(t(spec.nameKey, spec.nameFallback)).toLowerCase()
  const fallbackName = formatStarterName(spec.nameFallback).toLowerCase()
  const localizedTitle = formatStarterTitle(t(spec.titleKey, spec.titleFallback)).toLowerCase()
  const fallbackTitle = formatStarterTitle(spec.titleFallback).toLowerCase()
  return (
    existingBots.find((bot) => {
      const botName = bot.name.trim().toLowerCase()
      if (botName === localizedName || botName === fallbackName) {
        return true
      }
      if (resolvedDeptId && bot.org?.departmentId === resolvedDeptId) {
        const botTitle = bot.org.title?.trim().toLowerCase()
        if (botTitle && (botTitle === localizedTitle || botTitle === fallbackTitle)) {
          return true
        }
      }
      return false
    }) ?? null
  )
}

export function isStarterRoleAlreadyPresent(
  spec: BlueprintStarterRoleSpec,
  resolvedDeptId: string | null,
  existingBots: readonly Bot[],
  t: BlueprintTranslateFn
): boolean {
  return findMatchingStarterBot(spec, resolvedDeptId, existingBots, t) !== null
}

async function backfillDepartmentHead(
  deptId: string,
  botId: string,
  existingById: Map<string, PelagoDepartmentRecord>,
  target: PelagoOrgRpcTarget,
  promoteHeadToLead = false
): Promise<void> {
  const dept = existingById.get(deptId)
  if (!dept || dept.headBotId) {
    return
  }
  try {
    const updated = await upsertPelagoDepartment(
      { deptId: dept.deptId, name: dept.name, headBotId: botId, promoteHeadToLead },
      target
    )
    if (updated.department) {
      existingById.set(dept.deptId, updated.department)
    }
  } catch {
    // Non-fatal: employee creation already succeeded.
  }
}

async function resolveStarterDefaultAgent(hostId: ExecutionHostId): Promise<BotAgent | undefined> {
  try {
    const res = await callRuntimeRpc<{ defaultAgent?: unknown }>(
      botHostTarget(hostId),
      'bots.agentChoices'
    )
    return typeof res.defaultAgent === 'string' && isBotAgent(res.defaultAgent)
      ? res.defaultAgent
      : undefined
  } catch {
    return undefined
  }
}

async function createStarterBotWithFallback(params: {
  hostId: ExecutionHostId
  target: PelagoOrgRpcTarget
  agent?: BotAgent
  botLanguage?: PelagoBotLanguage
  name: string
  role: 'chief' | 'lead' | 'member'
  title: string
  resolvedDeptId: string | null
  managerBotId?: string | null
  seed: { purpose: string; does: string; reports: string }
}): Promise<{ bot: Bot; acceptedChief: boolean }> {
  // Chief sits at the top-level org root with no regular department membership.
  const effectiveDeptId = params.role === 'chief' ? null : params.resolvedDeptId
  const effectiveManagerBotId = params.role === 'chief' ? null : (params.managerBotId ?? null)
  const org = {
    role: params.role,
    title: params.title,
    departmentId: effectiveDeptId,
    ...(effectiveManagerBotId ? { managerBotId: effectiveManagerBotId } : {})
  }
  const agentField = params.agent ? { agent: params.agent } : {}
  const languageField = params.botLanguage ? { botLanguage: params.botLanguage } : {}
  let created: Bot
  try {
    created = await createBot(params.hostId, {
      ...agentField,
      ...languageField,
      name: params.name,
      takingOver: true,
      skipFirstRun: true,
      seed: params.seed,
      org
    })
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error)
    if (/org|skipFirstRun|botLanguage|unrecognized_key|invalid_argument/i.test(msg)) {
      created = await createBot(params.hostId, {
        ...agentField,
        name: params.name,
        takingOver: true,
        seed: params.seed
      })
    } else {
      throw error
    }
  }

  const orgMissing =
    created.org?.role !== params.role ||
    (params.title.length > 0 && created.org?.title !== params.title) ||
    (effectiveDeptId !== null && created.org?.departmentId !== effectiveDeptId) ||
    (effectiveManagerBotId !== null && created.org?.managerBotId !== effectiveManagerBotId)
  let acceptedChief = created.org?.role === 'chief'
  if (orgMissing) {
    try {
      await assignPelagoBotOrg(
        {
          botId: created.id,
          role: params.role,
          title: params.title,
          departmentId: effectiveDeptId,
          ...(effectiveManagerBotId ? { managerBotId: effectiveManagerBotId } : {})
        },
        params.target
      )
      acceptedChief = params.role === 'chief'
    } catch {
      // Older remote host may omit departmentId; avoid falsely assuming Chief was accepted.
    }
  }
  return { bot: created, acceptedChief }
}

export async function deployBlueprintStarterRoles(params: {
  blueprint: PelagoCompanyBlueprint
  hostId: ExecutionHostId
  target: PelagoOrgRpcTarget
  serverBots: readonly Bot[]
  idBySpecId: ReadonlyMap<string, string>
  existingById: Map<string, PelagoDepartmentRecord>
  t: BlueprintTranslateFn
  isSameHost: () => boolean
}): Promise<{
  createdBotsCount: number
  skippedBotsCount: number
  botIdByRoleId: Record<string, string>
  liveBots: Bot[]
}> {
  const specs = BLUEPRINT_STARTER_ROLES[params.blueprint.id] ?? []
  const liveBots: Bot[] = [...params.serverBots]
  const botIdByRoleId: Record<string, string> = {}
  if (specs.length === 0) {
    return { createdBotsCount: 0, skippedBotsCount: 0, botIdByRoleId, liveBots }
  }
  const defaultAgent = await resolveStarterDefaultAgent(params.hostId)
  const botLanguage = resolvePelagoBotLanguage(params.t)
  let chiefBotId = findChiefBot(liveBots, { activeOnly: false })?.id ?? null
  let createdBotsCount = 0
  let skippedBotsCount = 0

  for (const spec of specs) {
    if (!params.isSameHost()) {
      break
    }
    const role = spec.role === 'chief' && chiefBotId !== null ? 'lead' : spec.role
    const targetSpecDeptId = role === 'chief' ? null : (spec.deptId ?? spec.fallbackDeptId ?? null)
    const resolvedDeptId = targetSpecDeptId ? (params.idBySpecId.get(targetSpecDeptId) ?? null) : null
    const shouldSetHead =
      role !== 'chief' &&
      resolvedDeptId !== null &&
      Boolean(spec.setAsDeptHead || (spec.role === 'chief' && spec.fallbackDeptId))
    const existing = findMatchingStarterBot(spec, resolvedDeptId, liveBots, params.t)
    if (existing) {
      botIdByRoleId[spec.roleId] = existing.id
      if (shouldSetHead && resolvedDeptId && normalizeBotOrg(existing).role !== 'chief') {
        await backfillDepartmentHead(
          resolvedDeptId,
          existing.id,
          params.existingById,
          params.target,
          normalizeBotOrg(existing).role === 'member'
        )
      }
      skippedBotsCount += 1
      continue
    }
    const targetDept = resolvedDeptId ? params.existingById.get(resolvedDeptId) : undefined
    const parentDept =
      targetDept?.parentDeptId ? params.existingById.get(targetDept.parentDeptId) : undefined
    const managerBotId =
      role === 'chief'
        ? null
        : role === 'member' && targetDept?.headBotId
          ? targetDept.headBotId
          : shouldSetHead && parentDept?.headBotId
            ? parentDept.headBotId
            : chiefBotId
    const name = formatStarterName(params.t(spec.nameKey, spec.nameFallback))
    const title = formatStarterTitle(params.t(spec.titleKey, spec.titleFallback))
    const seed = {
      purpose: sliceAtCodeUnitLimit(params.t(spec.purposeKey, spec.purposeFallback).trim(), 195),
      does: sliceAtCodeUnitLimit(params.t(spec.doesKey, spec.doesFallback).trim(), 480),
      reports: sliceAtCodeUnitLimit(params.t(spec.reportsKey, spec.reportsFallback).trim(), 195)
    }
    const { bot: created, acceptedChief } = await createStarterBotWithFallback({
      hostId: params.hostId,
      target: params.target,
      ...(defaultAgent ? { agent: defaultAgent } : {}),
      botLanguage,
      name,
      role,
      title,
      resolvedDeptId,
      managerBotId,
      seed
    })
    liveBots.push(created)
    botIdByRoleId[spec.roleId] = created.id
    if (acceptedChief) {
      chiefBotId = created.id
    }
    createdBotsCount += 1
    if (shouldSetHead && resolvedDeptId) {
      await backfillDepartmentHead(
        resolvedDeptId,
        created.id,
        params.existingById,
        params.target,
        role === 'member'
      )
    }
  }
  return { createdBotsCount, skippedBotsCount, botIdByRoleId, liveBots }
}
