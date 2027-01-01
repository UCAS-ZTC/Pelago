// A scheduled run whose result does not fit the record: asked once more in its own chat, before the owner hears of it.
import type { AutomationRun } from '../../../shared/automations/history/automation-run'
import { hasVisibleAnswerText } from '../../../shared/agent-session/lifecycle/empty-answer-guard'
import type { Bot } from '../../../shared/bot-types'
import type { PelagoClaimsMark } from '../../../shared/ztc-bots/pelago-claims-mark'
import { AUTOMATION_OUTCOME_FOLLOWUP_SOURCE } from '../../../shared/ztc-bots/pelago-work-notice'
import type { BotAutomationSessions } from '../../automations/bot-automation-launch'
import { automationRunOperationId } from '../../automations/launch/automation-run-operation'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import type { BotRunSend, BotTurnEnd, BotTurnWatch } from '../bot-run-turn-watch'
import { answerOnceMore, compareWithRecord, type ClaimsFound } from './claims-compare'

export type CompareRun = (input: {
  bot: Bot
  sessionId: string
  order: string
  report: string
  since: number
}) => Promise<ClaimsFound | null>

export const compareRunWithRecord =
  (runtime: Pick<OrcaRuntimeService, 'bots' | 'pelagoOrg'>): CompareRun =>
  async ({ bot, sessionId, order, report, since }) =>
    compareWithRecord({
      bot,
      bots: runtime.bots.list(),
      departments: await runtime.pelagoOrg.listDepartments().catch(() => []),
      report,
      order,
      sessionIds: [sessionId],
      since,
      isSharedChat: true
    })

type GoodEnd = Extract<BotTurnEnd, { message: string }>

export async function settleRunClaims(input: {
  compare: CompareRun | undefined
  bot: Bot
  run: AutomationRun
  sessionId: string
  order: string
  since: number
  ended: GoodEnd
  /** What the employee said of the run beside its answer. */
  saidOfRun: () => string
  sessions: Pick<BotAutomationSessions, 'sendToSession'>
  watchFresh: () => Promise<BotTurnWatch>
  gateOpen: () => boolean
  /** A turn that only waits for a yes is not the end. */
  untilDone?: (ended: BotTurnEnd, send: BotRunSend) => Promise<BotTurnEnd>
}): Promise<{ ended: GoodEnd; mark: PelagoClaimsMark | null }> {
  const { compare, bot, run, sessionId, order, since, sessions, gateOpen } = input
  if (!compare) {
    return { ended: input.ended, mark: null }
  }
  const { answer, mark } = await answerOnceMore<GoodEnd>({
    first: input.ended,
    compare: ({ message }) =>
      compare({ bot, sessionId, order, since, report: [message, input.saidOfRun()].filter(Boolean).join('\n') }),
    askAgain: gateOpen()
      ? async (prompt) => {
          const watch = await input.watchFresh()
          try {
            const send = await sessions.sendToSession(bot, sessionId, prompt, {
              memorySource: AUTOMATION_OUTCOME_FOLLOWUP_SOURCE,
              messageId: automationRunOperationId(run, 'claims-check'),
              beforeDelivery: gateOpen
            })
            const first = await watch.next(send)
            const last = input.untilDone ? await input.untilDone(first, send) : first
            return !('unavailable' in last) && last.outcome === 'success' && hasVisibleAnswerText(last.message) ? last : null
          } catch (error) {
            watch.dispose()
            throw error
          }
        }
      : null
  })
  return { ended: answer, mark }
}
