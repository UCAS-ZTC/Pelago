// A scheduled task that an employee carries out, as opposed to one that runs in a code project.
import type { Bot } from '../../../../../shared/bot-types'
import { resolveDisplayChiefBot } from '@/components/pelago-org/pelago-org-pyramid-metrics'
import type { AutomationDraft } from './AutomationEditorDialog'

/** The employee a new task starts with: the chief of staff, else the first one at work. */
export function defaultTaskEmployee(bots: readonly Bot[]): Bot | null {
  const chief = resolveDisplayChiefBot(bots)
  return chief && !chief.paused ? chief : (bots.find((bot) => !bot.paused) ?? null)
}

/** The draft fields that hand a task to this employee, who brings their own agent, folder and session. */
export function employeeTarget(
  bot: Bot,
  current: AutomationDraft['bot'] = null
): Pick<
  AutomationDraft,
  | 'botHostId'
  | 'bot'
  | 'agentId'
  | 'extraAgentArgs'
  | 'projectId'
  | 'workspaceMode'
  | 'workspaceId'
  | 'reuseSession'
> {
  return {
    botHostId: bot.hostId,
    bot: {
      botId: bot.id,
      runsIn: current?.runsIn ?? 'new',
      resultsTo: current?.resultsTo ?? 'chat',
      ...(current?.letBotReact ? { letBotReact: true } : {})
    },
    agentId: bot.agent,
    extraAgentArgs: '',
    projectId: '',
    workspaceMode: 'existing',
    workspaceId: '',
    reuseSession: false
  }
}
