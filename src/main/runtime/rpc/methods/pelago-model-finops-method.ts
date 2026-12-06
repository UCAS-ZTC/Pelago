// FinOps summary RPC method (`pelago.models.finopsSummary`) with caller scoping and single-pass policy loading.
import type { PelagoDepartmentRecord } from '../../../../shared/ztc-bots/pelago-department-schema'
import type { PelagoBotBudgetStatus } from '../../../../shared/ztc-bots/pelago-model-finops-types'
import {
  PelagoModelClearLedgerParams,
  PelagoModelFinopsSummaryParams
} from '../../../../shared/ztc-bots/pelago-model-routing-rpc-params'
import { normalizeBotOrg } from '../../../../shared/ztc-bots/pelago-org-tree'
import { evaluateBotBudgetStatus } from '../../../bots/pelago-model-routing/pelago-model-budget'
import { getHostModelLedgerStore } from '../../../bots/pelago-model-routing/pelago-model-ledger-store'
import { readCompanyModelPolicy } from '../../../bots/pelago-model-routing/pelago-model-registry-store'
import { resolveEffectiveModelPolicyFromLoaded } from '../../../bots/pelago-model-routing/pelago-model-router-runtime'
import { resolveCallerBotFromRpc } from '../../../bots/pelago-org/pelago-governance-runtime-auth'
import { defineMethod, InvalidArgumentError } from '../core'
import { ownerOnly } from './bots-caller-gates'
import { findPelagoBotBySelector } from './pelago-model-bot-actions-methods'

export const PELAGO_MODEL_CLEAR_LEDGER_METHOD = defineMethod({
  name: 'pelago.models.clearLedger',
  permission: 'workspace',
  params: PelagoModelClearLedgerParams,
  handler: async (_params, context) => {
    ownerOnly(context, 'Only the owner can clear the model FinOps ledger.')
    try {
      const deleted = getHostModelLedgerStore().clearUsageEvents()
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
    const isOwner = !resolved.isAgent
    if (!isOwner && !resolved.callerBot) {
      throw new InvalidArgumentError(
        'Run finops queries from Pelago UI or inside a verified bot session.'
      )
    }
    if (!isOwner && resolved.callerBot) {
      if (params.deptId) {
        throw new InvalidArgumentError('Bot callers may only query their own FinOps usage.')
      }
      if (params.botId) {
        const requested = findPelagoBotBySelector(context, params.botId)
        if (requested.id !== resolved.callerBot.id) {
          throw new InvalidArgumentError('Bot callers may only query their own FinOps usage.')
        }
      }
    }
    const scopedBot = isOwner
      ? params.botId
        ? findPelagoBotBySelector(context, params.botId)
        : null
      : resolved.callerBot
    const deptId = isOwner ? params.deptId : undefined

    let departmentsUnavailable = false
    const [company, departments] = await Promise.all([
      readCompanyModelPolicy(),
      context.runtime.pelagoOrg.listDepartments().catch(() => {
        departmentsUnavailable = true
        return [] as PelagoDepartmentRecord[]
      })
    ])

    try {
      const ledger = getHostModelLedgerStore()
      const summary = ledger.summarizeUsage({
        windowDays: params.windowDays ?? 7,
        ...(scopedBot ? { botId: scopedBot.id } : {}),
        ...(deptId ? { deptId } : {})
      })

      const allBots = context.runtime.bots.enabled() ? context.runtime.bots.list() : []
      const alertCandidates = scopedBot
        ? [scopedBot]
        : deptId
          ? allBots.filter((b) => normalizeBotOrg(b).departmentId === deptId)
          : allBots

      const budgetAlerts: PelagoBotBudgetStatus[] = []
      for (const bot of alertCandidates) {
        const effective = resolveEffectiveModelPolicyFromLoaded(
          company,
          departments,
          bot,
          departmentsUnavailable
        )
        if (!effective.budget) {
          continue
        }
        const totals = ledger.readBotSpendTotals(bot.id)
        const status = evaluateBotBudgetStatus(bot.id, effective.budget, totals, bot.name)
        if (status.level !== 'ok') {
          budgetAlerts.push(status)
        }
      }
      return { ...summary, budgetAlerts }
    } catch {
      throw new InvalidArgumentError('Model FinOps ledger is temporarily unavailable.')
    }
  }
})
