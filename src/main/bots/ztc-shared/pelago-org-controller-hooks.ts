// Compact BotController hooks for org validation and orphan promotion (keeps bot-controller.ts diff tiny).
import type { Bot } from '../../../shared/bot-types'
import type { PelagoBotOrg } from '../../../shared/ztc-bots/pelago-org-schema'
import { normalizeBotOrg } from '../../../shared/ztc-bots/pelago-org-tree'
import {
  planOrphanPromotions,
  validateBotOrgAssignment
} from '../../../shared/ztc-bots/pelago-org-tree-validation'
import type { BotStore } from '../bot-controller-store'

export function assertPelagoBotOrgUpdate(
  store: Pick<BotStore, 'getBots'>,
  botId: string,
  org: PelagoBotOrg | null | undefined
): void {
  if (org === undefined) {
    return
  }
  const check = validateBotOrgAssignment(store.getBots(), botId, org)
  if (!check.ok) {
    throw new Error(check.message)
  }
}

export function promotePelagoOrphanSubordinates(
  store: Pick<BotStore, 'getBots' | 'saveBot'>,
  deleted: Bot
): void {
  const bots = store.getBots()
  for (const promotion of planOrphanPromotions(bots, deleted.id)) {
    const child = bots.find((entry) => entry.id === promotion.botId)
    if (child) {
      const prevOrg = normalizeBotOrg(child)
      store.saveBot({
        ...child,
        org: {
          role: prevOrg.role,
          ...(prevOrg.title ? { title: prevOrg.title } : {}),
          ...(prevOrg.level ? { level: prevOrg.level } : {}),
          ...(prevOrg.department ? { department: prevOrg.department } : {}),
          ...(prevOrg.departmentId ? { departmentId: prevOrg.departmentId } : {}),
          ...(Object.keys(prevOrg.authority).length > 0 ? { authority: prevOrg.authority } : {}),
          managerBotId: promotion.nextManagerBotId
        },
        updatedAt: Date.now()
      })
    }
  }
}
