// Read-only local-day FinOps RPC (`pelago.models.finopsDaily`) for the Briefing Home Spend & Anomalies card.
import type { PelagoDepartmentRecord } from '../../../../shared/ztc-bots/pelago-department-schema'
import { PelagoModelFinopsDailyParams } from '../../../../shared/ztc-bots/pelago-model-routing-rpc-params'
import {
  getHostModelLedgerStore,
  resolveModelLedgerRemote
} from '../../../bots/pelago-model-routing/pelago-model-ledger-store'
import { readCompanyModelPolicy } from '../../../bots/pelago-model-routing/pelago-model-registry-store'
import { defineMethod, InvalidArgumentError } from '../core'
import { assertHumanOwner } from './bots-caller-gates'
import { collectFinopsBudgetAlerts } from './pelago-model-finops-alerts'

export const PELAGO_MODEL_FINOPS_DAILY_METHOD = defineMethod({
  name: 'pelago.models.finopsDaily',
  permission: 'workspace',
  params: PelagoModelFinopsDailyParams,
  handler: async (params, context) => {
    assertHumanOwner(context, 'Daily FinOps breakdown is only available to the owner UI.')

    let departmentsUnavailable = false
    const [company, departments] = await Promise.all([
      readCompanyModelPolicy(),
      context.runtime.pelagoOrg.listDepartments().catch(() => {
        departmentsUnavailable = true
        return [] as PelagoDepartmentRecord[]
      })
    ])
    const allBots = context.runtime.bots.enabled() ? context.runtime.bots.list() : []

    try {
      const ledger =
        context.runtime.pelagoModelLedger ??
        resolveModelLedgerRemote(() => getHostModelLedgerStore())
      const usageScope = params.scope ?? 'company'
      const [days, budgetAlerts] = await Promise.all([
        ledger.summarizeDailyUsage({
          dayRanges: params.dayRanges,
          ...(usageScope !== 'all' ? { scope: usageScope } : {})
        }),
        collectFinopsBudgetAlerts({
          ledger,
          isOwner: true,
          usageScope,
          scopedBot: null,
          company,
          departments,
          departmentsUnavailable,
          allBots
        })
      ])
      return {
        days,
        budgetAlerts,
        generatedAt: Date.now()
      }
    } catch {
      throw new InvalidArgumentError('Model FinOps ledger is temporarily unavailable.')
    }
  }
})
