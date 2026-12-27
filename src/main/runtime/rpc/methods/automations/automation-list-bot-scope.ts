// Bot-filter authorization and owner-name enrichment for `automation.list`.
import type { Automation } from '../../../../../shared/automations/automation-definition'
import type { AutomationListResult } from '../../../../../shared/automations/ownership/automation-list-scope'
import { InvalidArgumentError, type RpcContext } from '../../core'
import {
  assertCanInspectBotReadOnly,
  readableBotIdsForList
} from '../bots-subordinate-inspect-gate'

export type EnrichedAutomation = Automation & { botName?: string | null }

export type EnrichedAutomationListResult = Omit<AutomationListResult, 'automations'> & {
  automations: EnrichedAutomation[]
  botNames?: Record<string, string>
}

export async function filterAndEnrichAutomationList(
  listed: AutomationListResult,
  params: { botId?: string; callerSessionId?: string },
  context: RpcContext
): Promise<EnrichedAutomationListResult> {
  const bots =
    typeof context.runtime.bots?.list === 'function' &&
    (typeof context.runtime.bots.enabled !== 'function' || context.runtime.bots.enabled())
      ? context.runtime.bots.list()
      : []
  const botNameById = new Map(bots.map((entry) => [entry.id, entry.name]))

  let automations = listed.automations
  let items = listed.items

  if (params.botId) {
    const key = params.botId.trim().toLowerCase()
    const targetBot =
      bots.find((entry) => entry.id === params.botId) ??
      bots.find((entry) => entry.name.toLowerCase() === key)
    if (!targetBot) {
      throw new InvalidArgumentError(`No bot named ${params.botId}`)
    }
    await assertCanInspectBotReadOnly(
      targetBot,
      params,
      context,
      'Only the owner, the bot itself, or an authorized manager can inspect its automations.'
    )
    automations = automations.filter((entry) => entry.bot?.botId === targetBot.id)
    const ids = new Set(automations.map((entry) => entry.id))
    items = items.filter((item) => ids.has(item.automationId))
  } else {
    const allowedBotIds = await readableBotIdsForList(params, context)
    if (allowedBotIds !== null) {
      automations = automations.filter((entry) => !entry.bot || allowedBotIds.has(entry.bot.botId))
      const ids = new Set(automations.map((entry) => entry.id))
      items = items.filter((item) => ids.has(item.automationId))
    }
  }

  const botNames: Record<string, string> = {}
  const enriched: EnrichedAutomation[] = automations.map((entry) => {
    if (!entry.bot) {
      return { ...entry, botName: null }
    }
    const resolvedName = botNameById.get(entry.bot.botId) ?? entry.bot.botId
    botNames[entry.bot.botId] = resolvedName
    return { ...entry, botName: resolvedName }
  })

  return {
    ...listed,
    automations: enriched,
    items,
    ...(Object.keys(botNames).length > 0 ? { botNames } : {})
  }
}
