// Keeps the company skills of a running Codex or Antigravity chat right: each turn first brings the links it loads them
// through up to date, and says what changed since this agent started or was last told. So a move to another department,
// a changed "for whom", a new or a removed skill all reach the next turn, whoever made the change. Pelago Direct builds
// its whole list anew for every turn and needs nothing here.
import type { Bot } from '../../../shared/bot-types'
import { BoundedMap } from '../../../shared/collections/bounded-map'
import {
  borrowSkillLine,
  skillLabel,
  skillLine
} from '../../../shared/skills/company-skill-words'
import type { SplitSkills } from '../../../shared/ztc-bots/pelago-skill-audience'
import type { StructuredAgentSessionTurnContextPlan as TurnPlan } from '../../native-chat/agent-session-wire/structured-agent-session-turn-context'
import { BOT_ORCA_CLI } from '../bot-cli-command'
import { linkCompanySkills, type CompanySkill, type ListDepartments } from './ztc-company-skills'
import { callsPelagoTools } from './pelago-calls-tools'
import type { ZtcSharedBotTurnContext } from './ztc-shared-turn-context'

type Skills = SplitSkills<CompanySkill>
type Told = { botId: string; provider: string; skills: Promise<Skills | null> }

const listOf = (skills: Skills): CompanySkill[] => [...skills.near, ...skills.company]

function companySkillSearch(agent: string, sessionId?: string): string {
  return callsPelagoTools(agent, sessionId)
    ? '`shared_memory_read` (`scope: "company"`, `query`)'
    : `\`${BOT_ORCA_CLI} bot shared-memory search --query "<words>"\``
}

/** For the instructions a chat starts with; null while the company has no skills meant for others. */
export function borrowSkillsSection(skills: Skills, agent: string): string | null {
  return skills.others.length > 0
    ? `## Skills of others\n\n${borrowSkillLine(skills.others.length, companySkillSearch(agent))}`
    : null
}

/** Null: the employee's list is as it was. */
export function companySkillsNews(before: Skills, now: Skills, search: string): string | null {
  const had = new Set(listOf(before).map((skill) => skill.entry))
  const has = new Set(listOf(now).map((skill) => skill.entry))
  const added = listOf(now).filter((skill) => !had.has(skill.entry))
  const gone = listOf(before).filter((skill) => !has.has(skill.entry))
  if (added.length + gone.length === 0) {
    return null
  }
  return [
    '[Pelago: the company skills in your list changed.]',
    ...(added.length > 0
      ? ['New; when one fits your task, read its SKILL.md first:', ...added.map(skillLine)]
      : []),
    ...(gone.length > 0 ? [`No longer in your list: ${gone.map(skillLabel).join(', ')}.`] : []),
    ...(before.others.length === 0 && now.others.length > 0
      ? [borrowSkillLine(now.others.length, search)]
      : [])
  ].join('\n')
}

export function withCompanySkillsTurnContext(
  base: ZtcSharedBotTurnContext,
  botById: (botId: string) => Bot | undefined,
  listDepartments?: ListDepartments,
  botsRoot?: string
): ZtcSharedBotTurnContext {
  const link = async (botId: string): Promise<Skills | null> => {
    const bot = botById(botId)
    return bot ? linkCompanySkills(bot, listDepartments, botsRoot) : null
  }
  const told = new BoundedMap<string, Told>({ maxEntries: 500 })
  const withSkills = async (sessionId: string, plan: TurnPlan | null): Promise<TurnPlan | null> => {
    const chat = told.get(sessionId)
    if (!chat) {
      return plan
    }
    // What cannot be read is told with a later turn; the message itself must go out.
    const [before, now] = [await chat.skills, await link(chat.botId).catch(() => null)]
    if (!now) {
      return plan
    }
    const news = before && companySkillsNews(before, now, companySkillSearch(chat.provider, sessionId))
    const remember = (): void => {
      if (told.get(sessionId) === chat) {
        told.set(sessionId, { ...chat, skills: Promise.resolve(now) })
      }
    }
    if (!news) {
      remember()
      return plan
    }
    return {
      ...plan,
      text: [plan?.text, news].filter(Boolean).join('\n\n'),
      given: (receipt) => {
        plan?.given(receipt)
        remember()
      }
    }
  }
  return {
    ...base,
    launched: (sessionId, botId, ...rest) => {
      base.launched(sessionId, botId, ...rest)
      const provider = rest.at(-1)
      const known = told.get(sessionId)
      if (typeof provider === 'string' && provider !== 'pelago-direct') {
        // The same engine started again goes on with the conversation, and with what was said in it.
        const goesOn = known?.botId === botId && known.provider === provider
        told.set(sessionId, {
          botId,
          provider,
          skills: goesOn ? known.skills : link(botId).catch(() => null)
        })
      } else {
        told.delete(sessionId)
      }
    },
    plan: async (sessionId, message, held, clientMessageId) =>
      withSkills(sessionId, await base.plan(sessionId, message, held, clientMessageId)),
    launchUpdate: async (sessionId, message, held) =>
      withSkills(sessionId, (await base.launchUpdate?.(sessionId, message, held)) ?? null)
  }
}
