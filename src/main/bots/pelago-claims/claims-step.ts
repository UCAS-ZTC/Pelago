// A workflow step whose answer does not fit the record: asked once more in the same chat, within the step's own time.
import type { Bot } from '../../../shared/bot-types'
import type { PelagoClaimsMark } from '../../../shared/ztc-bots/pelago-claims-mark'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { runtimeBotChats } from '../bot-chat-session'
import { isDeliveredTurnAccepted } from '../pelago-org/pelago-delegation-wake-guard'
import type { PipelineSessionSettlement } from '../pelago-pipelines/pelago-pipeline-session-waiters'
import { answerOnceMore, compareWithRecord } from './claims-compare'

/** Less than this is no time for a turn. */
const LEAST_TIME_MS = 60_000

export async function settleStepClaims(input: {
  runtime: OrcaRuntimeService
  bot: Bot
  sessionId: string
  /** The step's own words, before the results of other steps were put in. */
  order: string
  /** What the chat reads to know who wrote it. */
  source: string
  since: number
  timeoutMs: number
  folder?: string
  settled: PipelineSessionSettlement
  /** Takes passwords out. */
  clean?: (text: string) => string
  signal: AbortSignal
  /** From here on the end of the chat's next turn is kept until somebody waits for it. */
  expectTurn: () => void
  /** Waits for that end. */
  nextTurn: (timeoutMs: number) => Promise<PipelineSessionSettlement>
  stop: () => void
}): Promise<{ settled: PipelineSessionSettlement; mark: PelagoClaimsMark | null }> {
  const { runtime, bot, sessionId, since, signal } = input
  const departments = (await runtime.pelagoOrg?.listDepartments?.().catch(() => [])) ?? []
  const left = (): number => input.timeoutMs - (Date.now() - since)
  const { answer, mark } = await answerOnceMore({
    first: input.settled,
    compare: ({ text }) =>
      compareWithRecord({
        bot,
        bots: runtime.bots.list(),
        departments,
        report: input.clean?.(text) ?? text,
        order: input.order,
        sessionIds: [sessionId],
        since,
        ...(input.folder ? { folders: [input.folder] } : {})
      }),
    askAgain:
      left() < LEAST_TIME_MS || signal.aborted
        ? null
        : async (prompt) => {
            input.expectTurn()
            const sent = await runtimeBotChats(runtime)
              .sendToSession(bot.id, sessionId, prompt, { memorySource: input.source })
              .catch(() => null)
            if (!sent || !isDeliveredTurnAccepted(sent.outcome)) {
              return null
            }
            const ended = await input.nextTurn(Math.max(LEAST_TIME_MS, left()))
            if (!ended.ok && !signal.aborted) {
              input.stop()
            }
            return ended.ok && ended.text.trim() ? ended : null
          }
  })
  return { settled: answer, mark }
}
