// FinOps summary RPC method (`pelago.models.finopsSummary`) with caller scoping and single-pass policy loading.
import type { PelagoDepartmentRecord } from '../../../../shared/ztc-bots/pelago-department-schema'
import { ancestorDepartmentsOf } from '../../../../shared/ztc-bots/pelago-department-tree'
import {
  PelagoModelClearLedgerParams,
  PelagoModelFinopsSummaryParams
} from '../../../../shared/ztc-bots/pelago-model-routing-rpc-params'
import { collectDepartmentSubtreeIds } from '../../../bots/pelago-model-routing/pelago-layered-budget'
import { buildPelagoModelCatalog } from '../../../bots/pelago-model-routing/pelago-model-catalog-aggregator'
import {
  failClosedFinopsSavings,
  reconcileHonestFinopsSavings,
  type HonestSavingsPolicyContext
} from '../../../bots/pelago-model-routing/pelago-model-finops-honest-savings'
import { resolveEffectiveModelPolicy } from '../../../../shared/ztc-bots/pelago-model-policy-resolution'
import {
  getHostModelLedgerStore,
  resolveModelLedgerRemote
} from '../../../bots/pelago-model-routing/pelago-model-ledger-store'
import { readCompanyModelPolicy } from '../../../bots/pelago-model-routing/pelago-model-registry-store'
import { resolveEffectiveModelPolicyFromLoaded } from '../../../bots/pelago-model-routing/pelago-model-router-runtime'
import { botTurnFor } from '../../../bots/bot-turn-for'
import { resolveCallerBotFromRpc } from '../../../bots/pelago-org/pelago-governance-runtime-auth'
import { getContextBotCliAuth } from '../server/bot-cli-auth-tokens'
import { defineMethod, InvalidArgumentError } from '../core'
import { assertHostDesktopOwner } from './bots-caller-gates'
import { findPelagoBotBySelector } from './pelago-model-bot-actions-methods'
import { collectFinopsBudgetAlerts, collectSubtreeMemberIds } from './pelago-model-finops-alerts'

export const PELAGO_MODEL_CLEAR_LEDGER_METHOD = defineMethod({
  name: 'pelago.models.clearLedger',
  permission: 'host-admin',
  params: PelagoModelClearLedgerParams,
  handler: async (_params, context) => {
    assertHostDesktopOwner(context, 'Only the desktop owner can clear the model FinOps ledger.')
    try {
      const ledger =
        context.runtime.pelagoModelLedger ??
        resolveModelLedgerRemote(() => getHostModelLedgerStore())
      const deleted = await ledger.clearUsageEvents()
      context.runtime.notifyBotsChanged?.({ kinds: ['finops'] })
      return { ok: true as const, deleted }
    } catch {
      throw new InvalidArgumentError('Model FinOps ledger is temporarily unavailable.')
    }
  }
})

export const PELAGO_MODEL_FINOPS_METHOD = defineMethod({
  name: 'pelago.models.finopsSummary',
  permission: 'workspace',
  params: PelagoModelFinopsSummaryParams,
  handler: async (params, context) => {
    if (!context.caller || context.plugin) {
      throw new InvalidArgumentError(
        'FinOps queries require an identified Pelago UI or verified bot caller.'
      )
    }
    const resolved = resolveCallerBotFromRpc(context, params)
    // Explicit owner allowlist rather than denylist.
    const isOwner =
      !resolved.isAgent &&
      getContextBotCliAuth(context) === null &&
      (context.caller.kind === 'desktop' ||
        (context.caller.kind === 'paired-device' && !context.caller.agent))
    if (!isOwner && !resolved.callerBot) {
      throw new InvalidArgumentError(
        'Run finops queries from Pelago UI or inside a verified bot session.'
      )
    }
    let allowRecentRoutes = params.includeRecentRoutes === true
    if (!isOwner && resolved.callerBot) {
      if (resolved.callerBot.paused) {
        throw new InvalidArgumentError('Paused bots cannot query FinOps summaries.')
      }
      if (params.deptId) {
        throw new InvalidArgumentError('Bot callers may only query their own FinOps usage.')
      }
      if (params.scope && params.scope !== 'company') {
        throw new InvalidArgumentError('Bot callers may only query their own company FinOps usage.')
      }
      if (params.botId) {
        const requested = findPelagoBotBySelector(context, params.botId)
        if (requested.id !== resolved.callerBot.id) {
          throw new InvalidArgumentError('Bot callers may only query their own FinOps usage.')
        }
      }
      if (allowRecentRoutes && resolved.verifiedSessionId) {
        const turnOrigin = await botTurnFor(context.runtime, resolved.verifiedSessionId, {
          verifiedSessionId: resolved.verifiedSessionId
        }).catch(() => 'unknown')
        if (turnOrigin !== 'owner') {
          allowRecentRoutes = false
        }
      } else if (allowRecentRoutes) {
        allowRecentRoutes = false
      }
    }
    const scopedBot = isOwner
      ? params.botId
        ? findPelagoBotBySelector(context, params.botId)
        : null
      : resolved.callerBot
    const deptId = isOwner ? params.deptId : undefined
    const usageScope = isOwner ? params.scope : 'company'

    let departmentsUnavailable = false
    const [company, departments, catalog] = await Promise.all([
      readCompanyModelPolicy(),
      context.runtime.pelagoOrg.listDepartments().catch(() => {
        departmentsUnavailable = true
        return [] as PelagoDepartmentRecord[]
      }),
      buildPelagoModelCatalog(context.runtime, { includeExcluded: false }).catch(() => null)
    ])
    const allBots = context.runtime.bots.enabled() ? context.runtime.bots.list() : []

    try {
      const ledger =
        context.runtime.pelagoModelLedger ??
        resolveModelLedgerRemote(() => getHostModelLedgerStore())
      const deptSubtreeIds = deptId ? collectDepartmentSubtreeIds(departments, deptId) : undefined
      const deptMemberBotIds = deptSubtreeIds
        ? collectSubtreeMemberIds(departments, deptSubtreeIds, allBots)
        : undefined
      const rawSummary = await ledger.summarizeUsage({
        windowDays: params.windowDays ?? 7,
        ...(params.sinceMs === undefined ? {} : { sinceMs: params.sinceMs }),
        ...(scopedBot ? { botId: scopedBot.id } : {}),
        ...(deptId ? { deptId, departments, memberBotIds: deptMemberBotIds } : {}),
        ...(usageScope && usageScope !== 'all' ? { scope: usageScope } : {}),
        ...(allowRecentRoutes ? { includeRecentRoutes: true } : {})
      })
      const scopedPolicy: HonestSavingsPolicyContext | null = scopedBot
        ? resolveEffectiveModelPolicyFromLoaded(company, departments, scopedBot, departmentsUnavailable)
        : deptId
          ? resolveEffectiveModelPolicy({
              company,
              departmentChain: [
                ...ancestorDepartmentsOf(departments, deptId).map((d) => d.modelPolicy),
                departments.find((d) => d.deptId === deptId)?.modelPolicy
              ]
            })
          : company
      const summary = catalog
        ? reconcileHonestFinopsSavings(rawSummary, catalog.entries, scopedPolicy)
        : failClosedFinopsSavings(rawSummary)

      const budgetAlerts = await collectFinopsBudgetAlerts({
        ledger,
        isOwner,
        usageScope,
        scopedBot,
        deptId,
        company,
        departments,
        departmentsUnavailable,
        allBots
      })
      return { ...summary, budgetAlerts }
    } catch {
      throw new InvalidArgumentError('Model FinOps ledger is temporarily unavailable.')
    }
  }
})
