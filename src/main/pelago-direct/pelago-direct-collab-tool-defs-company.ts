// Role visibility check for `company_overview`; tool definitions live in `src/main/pelago-tools/cards/`.
import type { Bot } from '../../shared/bot-types'
import { normalizeBotOrg } from '../../shared/ztc-bots/pelago-org-tree'

export function canBotSeeCompanyOverview(
  bot: Bot,
  role: string,
  canManageSubs: boolean,
  hasSubordinates: boolean | undefined
): boolean {
  return (
    normalizeBotOrg(bot).authority.manageSubordinates !== false &&
    ((role === 'chief' && canManageSubs) ||
      (hasSubordinates !== undefined ? hasSubordinates : canManageSubs))
  )
}
