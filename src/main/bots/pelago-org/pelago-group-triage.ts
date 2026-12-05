// Chief-of-Staff default group triage: when a group has an active Chief and the owner does not
// explicitly @mention someone, wake only the Chief first so it can coordinate & dispatch cleanly.
import type { Bot } from '../../../shared/bot-types'
import type { BotGroup } from '../../../shared/bots/bot-group'
import { botGroupAudience } from '../../../shared/bots/bot-group-mentions'
import { findChiefBot } from '../../../shared/ztc-bots/pelago-org-tree'
import { readZtcSharedDefaults } from '../ztc-shared/ztc-shared-defaults-and-skills'

export async function resolvePelagoGroupAudience(
  text: string,
  group: Pick<BotGroup, 'members' | 'replyMode' | 'remoteMembers'>,
  bots: readonly Bot[]
): Promise<string[]> {
  const audience = botGroupAudience(text, group, bots)
  if (audience.length <= 1 || group.replyMode.kind !== 'all' || text.includes('@')) {
    return audience
  }
  const defaults = await readZtcSharedDefaults()
  if (!defaults.chiefGroupTriage) {
    return audience
  }
  const chief = findChiefBot(bots, { activeOnly: true })
  return chief && audience.includes(chief.id) ? [chief.id] : audience
}
