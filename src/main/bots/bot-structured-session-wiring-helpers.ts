// Linked-skills and bot-ownership helper builders for bot structured session wiring.
import type { AgentSessionRecord } from '../../shared/agent-session/lifecycle/agent-session-record'
import type { Bot } from '../../shared/bot-types'
import { isBotGroupMemberSession } from '../../shared/bots/bot-group'
import { NO_LINKED_SKILLS, type LinkedSkills } from '../native-chat/native-chat-skill-roots'
import { isStructuredWorkerSession } from '../runtime/rpc/server/workspace-cli-session-guard'
import type { BotStructuredSessionWiringDeps } from './bot-structured-session-instructions'

/** The agents that reload a watched skills folder mid-chat (checked on Claude 2.1.319, Codex 0.163). */
const LIVE_SKILLS_PROVIDERS = new Set(['claude', 'codex'])

export function createBotLinkedSkillsResolvers(input: {
  homeBotOfRecord: (record: AgentSessionRecord) => Bot | null
  syncLinkedSkills: (bot: Bot) => Promise<LinkedSkills>
  launchScans: Map<string, readonly string[] | null>
  liveSkills: Set<string>
}) {
  return {
    prepareSessionLinkedSkills: async (record: AgentSessionRecord) => {
      const bot = input.homeBotOfRecord(record)
      return bot ? input.syncLinkedSkills(bot) : NO_LINKED_SKILLS
    },
    resolveSessionLinkedSkills: async (record: AgentSessionRecord) => {
      const bot = input.homeBotOfRecord(record)
      if (!bot) {
        return NO_LINKED_SKILLS
      }
      try {
        const linked = await input.syncLinkedSkills(bot)
        input.launchScans.set(record.sessionId, bot.skillProjects ?? null)
        void (LIVE_SKILLS_PROVIDERS.has(record.provider)
          ? input.liveSkills.add(record.sessionId)
          : input.liveSkills.delete(record.sessionId))
        return linked
      } catch (error) {
        console.warn('[bots] linked project skills could not be prepared', bot.id, error)
        input.launchScans.delete(record.sessionId)
        input.liveSkills.delete(record.sessionId)
        return NO_LINKED_SKILLS
      }
    }
  }
}

export function isBotOwnedStructuredSession(
  record: Pick<AgentSessionRecord, 'sessionId' | 'location' | 'personaBotId'>,
  deps: Pick<
    BotStructuredSessionWiringDeps,
    'lookAround' | 'isSessionBotOwned' | 'getOrchestrationDb'
  >,
  hasHomeBot: (workspaceId: string) => boolean
): boolean {
  if (
    !record.location.workspaceId ||
    hasHomeBot(record.location.workspaceId) ||
    Boolean(record.personaBotId) ||
    deps.lookAround.botOfLook(record.sessionId) !== null ||
    deps.lookAround.botOfTidyUp(record.sessionId) !== null ||
    isBotGroupMemberSession(record.sessionId) ||
    !deps.isSessionBotOwned ||
    deps.isSessionBotOwned(record.sessionId) === true
  ) {
    return true
  }
  if (!deps.getOrchestrationDb) {
    return true
  }
  try {
    const db = deps.getOrchestrationDb()
    return isStructuredWorkerSession(record.sessionId, db, { requireDb: true })
  } catch {
    return true
  }
}
