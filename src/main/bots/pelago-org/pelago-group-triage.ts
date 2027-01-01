// Department/Squad leader-first channel triage: when a room message does not explicitly address
// a bot via `@Name`, route first to channel leader -> linked dept head -> global Chief -> sole Lead.
import type { Bot } from '../../../shared/bot-types'
import type { BotGroup } from '../../../shared/bots/bot-group'
import { botGroupAudience, botGroupDraftAudience } from '../../../shared/bots/bot-group-mentions'
import type {
  PelagoDepartmentRecord,
  PelagoGroupMetaRecord
} from '../../../shared/ztc-bots/pelago-department-schema'
import { findChiefBot, normalizeBotOrg } from '../../../shared/ztc-bots/pelago-org-tree'
import { readZtcSharedDefaults } from '../ztc-shared/ztc-shared-defaults-and-skills'

export async function resolvePelagoGroupAudience(
  text: string,
  group: Pick<BotGroup, 'id' | 'members' | 'replyMode' | 'remoteMembers'>,
  bots: readonly Bot[],
  orgSource?: {
    listDepartments?: () => Promise<readonly PelagoDepartmentRecord[]>
    getGroupMeta?: (groupId: string) => Promise<PelagoGroupMetaRecord | null>
    departments?: readonly PelagoDepartmentRecord[]
    groupMeta?: PelagoGroupMetaRecord | null
  }
): Promise<string[]> {
  const audience = botGroupAudience(text, group, bots)
  if (audience.length <= 1 || group.replyMode.kind !== 'all') {
    return audience
  }
  // Ignore plain `@` characters (emails, code spans, paths); skip triage only for resolved @mentions.
  const draft = botGroupDraftAudience(text, group, bots)
  if (draft !== 'invalid' && draft.addressed) {
    return audience
  }
  const defaults = await readZtcSharedDefaults()
  if (!defaults.chiefGroupTriage) {
    return audience
  }
  const departments =
    orgSource?.departments ?? (await orgSource?.listDepartments?.().catch(() => [])) ?? []
  const groupMeta =
    orgSource?.groupMeta !== undefined
      ? orgSource.groupMeta
      : ((await orgSource?.getGroupMeta?.(group.id).catch(() => null)) ?? null)
  const remoteAudience = audience.filter((id) => id.startsWith('remote:'))
  const withRemote = (localId: string): string[] => [localId, ...remoteAudience]
  const activeAudience = new Set(
    bots.filter((bot) => !bot.paused && audience.includes(bot.id)).map((bot) => bot.id)
  )

  const explicitLeaderId = groupMeta?.leaderBotId ?? null
  if (explicitLeaderId && activeAudience.has(explicitLeaderId)) {
    return withRemote(explicitLeaderId)
  }
  const linkedDept = departments.find((dept) => dept.linkedGroupId === group.id)
  if (linkedDept?.headBotId && activeAudience.has(linkedDept.headBotId)) {
    return withRemote(linkedDept.headBotId)
  }
  const chief = findChiefBot(bots, { activeOnly: true })
  if (chief && activeAudience.has(chief.id)) {
    return withRemote(chief.id)
  }
  const activeLeads = bots.filter(
    (bot) => activeAudience.has(bot.id) && normalizeBotOrg(bot).role === 'lead'
  )
  return activeLeads.length === 1 ? withRemote(activeLeads[0].id) : audience
}
