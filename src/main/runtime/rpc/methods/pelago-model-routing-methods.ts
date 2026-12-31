// RPC methods for Pelago customizable model classification registry & 3-layer policy.
// Invariant: ALL catalog override & policy write RPCs strictly enforce `assertHostDesktopOwner` + `host-admin`.
import { ancestorDepartmentsOf } from '../../../../shared/ztc-bots/pelago-department-tree'
import {
  clampTier,
  compareRoutableTiers,
  recommendModelPolicyFromCatalog
} from '../../../../shared/ztc-bots/pelago-model-policy-resolution'
import { buildFrontierTierHealthAdvisory, summarizePelagoTierHealth } from '../../../../shared/ztc-bots/pelago-model-tier-health'
import {
  PelagoModelAutoRecommendParams,
  PelagoModelDeleteOverrideParams,
  PelagoModelImportOverridesParams,
  PelagoModelPolicyGetParams,
  PelagoModelPolicySetParams,
  PelagoModelResetOverridesParams,
  PelagoModelSetOverrideParams,
  PelagoModelsCatalogParams
} from '../../../../shared/ztc-bots/pelago-model-routing-rpc-params'
import { buildPelagoModelCatalog } from '../../../bots/pelago-model-routing/pelago-model-catalog-aggregator'
import {
  deleteModelCatalogOverride,
  importModelCatalogOverrides,
  readCompanyModelPolicy,
  readCompanyModelPolicyStrict,
  resetModelCatalogOverrides,
  upsertModelCatalogOverride,
  writeCompanyModelPolicy
} from '../../../bots/pelago-model-routing/pelago-model-registry-store'
import { loadEffectiveModelPolicyForBot } from '../../../bots/pelago-model-routing/pelago-model-router-runtime'
import { effectiveDepartmentIdForBot } from '../../../bots/pelago-org/pelago-department-policy-guard'
import {
  isLocalHumanCliCaller,
  resolveCallerBotFromRpc
} from '../../../bots/pelago-org/pelago-governance-runtime-auth'
import { defineMethod, InvalidArgumentError } from '../core'
import { assertHostDesktopOwner } from './bots-caller-gates'
import { resolvePelagoActsForOwner } from './pelago-acts-for-owner'
import {
  findPelagoBotBySelector,
  PELAGO_MODEL_BOT_ACTION_METHODS
} from './pelago-model-bot-actions-methods'
import { PELAGO_MODEL_SUBRUN_RPC_METHODS } from './pelago-model-subrun-rpc-methods'
import { PELAGO_MODEL_FINOPS_DAILY_METHOD } from './pelago-model-finops-daily-method'
import {
  PELAGO_MODEL_CLEAR_LEDGER_METHOD,
  PELAGO_MODEL_FINOPS_METHOD
} from './pelago-model-finops-method'

export const PELAGO_MODEL_ROUTING_METHODS = [
  defineMethod({
    name: 'pelago.models.catalog',
    permission: 'workspace',
    params: PelagoModelsCatalogParams,
    handler: async (params, context) => {
      const resolved = resolveCallerBotFromRpc(context, params)
      // Desktop IPC, owner paired phone, or local human terminal CLI (never bot-cli transport tokens).
      const isOwner = !resolved.isAgent || isLocalHumanCliCaller(context, params, resolved)
      const catalog = await buildPelagoModelCatalog(context.runtime, {
        refresh: isOwner && params.refresh === true,
        includeExcluded: isOwner ? (params.includeExcluded ?? true) : false
      })
      const companyPolicy = await readCompanyModelPolicy()
      const targetBot = isOwner
        ? params.botId
          ? findPelagoBotBySelector(context, params.botId)
          : null
        : resolved.callerBot
      if (!isOwner && !targetBot) {
        if (params.botId) {
          throw new InvalidArgumentError(
            'Run `pelago bot model catalog` from inside a bot session to inspect per-bot policies.'
          )
        }
        const visible = catalog.entries.filter((entry) => entry.tier !== 'excluded')
        const tierHealthSummary = summarizePelagoTierHealth(visible)
        return { ...catalog, entries: visible, tierHealthSummary, tierHealthAdvisory: buildFrontierTierHealthAdvisory(tierHealthSummary), newDiscoveryCount: visible.filter((entry) => entry.isNewDiscovery).length }
      }
      if (!targetBot) {
        const tierHealthAdvisory = buildFrontierTierHealthAdvisory(catalog.tierHealthSummary, companyPolicy?.maxTier)
        return { ...catalog, tierHealthAdvisory, companyPolicy }
      }
      const { effective } = await loadEffectiveModelPolicyForBot(context.runtime, targetBot)
      const actsForOwner = await resolvePelagoActsForOwner(context, isOwner, resolved.verifiedSessionId)
      const ceiling = actsForOwner ? effective.maxTier : clampTier(effective.externalMaxTier, effective.maxTier)
      const filteredEntries = isOwner
        ? catalog.entries
        : catalog.entries.filter((entry) => {
            if (entry.tier === 'excluded' || compareRoutableTiers(entry.tier, ceiling) > 0) {
              return false
            }
            if (effective.allowedAgents && !effective.allowedAgents.includes(entry.agent)) {
              return false
            }
            return true
          })
      const tierHealthSummary = summarizePelagoTierHealth(filteredEntries)
      return {
        ...catalog,
        entries: filteredEntries,
        tierHealthSummary,
        tierHealthAdvisory: buildFrontierTierHealthAdvisory(tierHealthSummary, ceiling),
        newDiscoveryCount: filteredEntries.filter((entry) => entry.isNewDiscovery).length,
        ...(isOwner ? { companyPolicy } : {}),
        botId: targetBot.id,
        botName: targetBot.name,
        effectivePolicy: effective,
        tierCeiling: ceiling,
        actsForOwner
      }
    }
  }),

  defineMethod({
    name: 'pelago.models.setOverride',
    permission: 'host-admin',
    params: PelagoModelSetOverrideParams,
    handler: async (params, context) => {
      assertHostDesktopOwner(
        context,
        'Only the desktop owner can modify model classification overrides (bots cannot reclassify models).'
      )
      const overrides = await upsertModelCatalogOverride(params)
      context.runtime.notifyBotsChanged?.({ kinds: ['settings'] })
      return { ok: true as const, overrides }
    }
  }),

  defineMethod({
    name: 'pelago.models.deleteOverride',
    permission: 'host-admin',
    params: PelagoModelDeleteOverrideParams,
    handler: async (params, context) => {
      assertHostDesktopOwner(
        context,
        'Only the desktop owner can delete model classification overrides.'
      )
      const overrides = await deleteModelCatalogOverride(params.pattern)
      context.runtime.notifyBotsChanged?.({ kinds: ['settings'] })
      return { ok: true as const, overrides }
    }
  }),

  defineMethod({
    name: 'pelago.models.resetOverrides',
    permission: 'host-admin',
    params: PelagoModelResetOverridesParams,
    handler: async (_params, context) => {
      assertHostDesktopOwner(
        context,
        'Only the desktop owner can reset model classification overrides.'
      )
      await resetModelCatalogOverrides()
      context.runtime.notifyBotsChanged?.({ kinds: ['settings'] })
      return { ok: true as const, overrides: [] }
    }
  }),

  defineMethod({
    name: 'pelago.models.importOverrides',
    permission: 'host-admin',
    params: PelagoModelImportOverridesParams,
    handler: async (params, context) => {
      assertHostDesktopOwner(
        context,
        'Only the desktop owner can import model classification overrides.'
      )
      const res = await importModelCatalogOverrides(params)
      context.runtime.notifyBotsChanged?.({ kinds: ['settings'] })
      return { ok: true as const, ...res }
    }
  }),

  defineMethod({
    name: 'pelago.models.policyGet',
    permission: 'workspace',
    params: PelagoModelPolicyGetParams,
    handler: async (params, context) => {
      const resolved = resolveCallerBotFromRpc(context, params)
      const isOwner = !resolved.isAgent || isLocalHumanCliCaller(context, params, resolved)
      const scope = params.scope ?? 'company'
      if (scope === 'company') {
        return { scope, policy: await readCompanyModelPolicy() }
      }
      if (scope === 'department') {
        if (!params.deptId) {
          throw new InvalidArgumentError('Missing deptId.')
        }
        const depts = await context.runtime.pelagoOrg.listDepartments()
        if (!isOwner) {
          const callerDeptId = effectiveDepartmentIdForBot(depts, resolved.callerBot ?? undefined)
          const visibleDeptIds = new Set<string>(
            callerDeptId
              ? [callerDeptId, ...ancestorDepartmentsOf(depts, callerDeptId).map((d) => d.deptId)]
              : []
          )
          if (!visibleDeptIds.has(params.deptId)) {
            throw new InvalidArgumentError(
              'Bots can only inspect model policies for their own department or ancestor departments.'
            )
          }
        }
        const dept = depts.find((d) => d.deptId === params.deptId)
        if (!dept) {
          throw new InvalidArgumentError(`Department not found: ${params.deptId}`)
        }
        return { scope, deptId: dept.deptId, policy: dept.modelPolicy ?? null }
      }
      const bot = isOwner
        ? params.botId
          ? findPelagoBotBySelector(context, params.botId)
          : null
        : resolved.callerBot
      if (!bot) {
        throw new InvalidArgumentError('Missing botId or bot session context.')
      }
      if (scope === 'bot') {
        return { scope, botId: bot.id, policy: bot.modelPolicy ?? null }
      }
      const { effective } = await loadEffectiveModelPolicyForBot(context.runtime, bot)
      return { scope: 'effective' as const, botId: bot.id, policy: effective }
    }
  }),

  defineMethod({
    name: 'pelago.models.policySet',
    permission: 'host-admin',
    params: PelagoModelPolicySetParams,
    handler: async (params, context) => {
      assertHostDesktopOwner(context, 'Only the desktop owner can modify model routing policies.')
      if (params.scope === 'company') {
        const policy = await writeCompanyModelPolicy(params.policy)
        context.runtime.notifyBotsChanged?.({ kinds: ['settings'] })
        return { ok: true as const, scope: 'company' as const, policy }
      }
      if (params.scope === 'department') {
        if (!params.deptId) {
          throw new InvalidArgumentError('Missing deptId.')
        }
        const depts = await context.runtime.pelagoOrg.listDepartments()
        const dept = depts.find((d) => d.deptId === params.deptId)
        if (!dept) {
          throw new InvalidArgumentError(`Department not found: ${params.deptId}`)
        }
        const updated = await context.runtime.pelagoOrg.upsertDepartment({
          deptId: dept.deptId,
          name: dept.name,
          modelPolicy: params.policy
        })
        context.runtime.notifyBotsChanged?.({ kinds: ['settings', 'org'] })
        return {
          ok: true as const,
          scope: 'department' as const,
          deptId: updated.deptId,
          policy: updated.modelPolicy ?? null
        }
      }
      if (!params.botId) {
        throw new InvalidArgumentError('Missing botId.')
      }
      const bot = findPelagoBotBySelector(context, params.botId)
      const updated = await context.runtime.bots.update(bot.id, { modelPolicy: params.policy })
      context.runtime.notifyBotsChanged?.({ kinds: ['settings', 'bot'], botIds: [updated.id] })
      return {
        ok: true as const,
        scope: 'bot' as const,
        botId: bot.id,
        policy: updated.modelPolicy ?? null
      }
    }
  }),

  defineMethod({
    name: 'pelago.models.autoRecommend',
    permission: 'host-admin',
    params: PelagoModelAutoRecommendParams,
    handler: async (params, context) => {
      assertHostDesktopOwner(
        context,
        'Only the desktop owner can auto-recommend company model chains.'
      )
      const catalog = await buildPelagoModelCatalog(context.runtime, { includeExcluded: false })
      const recommended = recommendModelPolicyFromCatalog(catalog.entries)
      let saved: Awaited<ReturnType<typeof writeCompanyModelPolicy>> = null
      if (params.apply) {
        const existing = (await readCompanyModelPolicyStrict()) ?? {}
        saved = await writeCompanyModelPolicy({
          ...existing,
          tierChains: recommended.tierChains,
          specialtyChains: recommended.specialtyChains
        })
        context.runtime.notifyBotsChanged?.({ kinds: ['settings'] })
      }
      return { ok: true as const, recommended, applied: params.apply === true, policy: saved }
    }
  }),

  ...PELAGO_MODEL_BOT_ACTION_METHODS,
  ...PELAGO_MODEL_SUBRUN_RPC_METHODS,
  PELAGO_MODEL_FINOPS_METHOD,
  PELAGO_MODEL_FINOPS_DAILY_METHOD,
  PELAGO_MODEL_CLEAR_LEDGER_METHOD
]
