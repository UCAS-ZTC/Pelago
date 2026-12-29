// Adds the shared instructions, shared memory and department notes to a bot chat's own turn context.
import { localBotHomeFilesystem } from '../bot-home'
import type { BotTurnContext } from '../bot-turn-context-types'
import type { ZtcSharedBotFlags } from './ztc-shared-topics-preamble'
import { mergeSharedTurnPlans } from './ztc-shared-topics-preamble'
import { joinSharedReceipt, splitSharedReceipt } from './ztc-shared-turn-receipt'
import {
  createZtcSharedTurnTracker,
  type SharedTurnFs,
  type ZtcSharedTurnTrackerOptions
} from './ztc-shared-turn-sync'

type TurnPlan = Awaited<ReturnType<BotTurnContext['plan']>>

export type ZtcSharedBotTurnContext = Omit<BotTurnContext, 'launched'> & {
  launched: (...args: [...Parameters<BotTurnContext['launched']>, provider?: string]) => void
}

/** Wraps an existing `BotTurnContext` with live shared-soul, shared-memory, and department charter/memory hot-reload. */
export function withZtcSharedTurnContext(
  base: BotTurnContext,
  fs: SharedTurnFs = localBotHomeFilesystem,
  getFlags: (botId: string) => ZtcSharedBotFlags | null = () => null,
  botsRoot?: string,
  options?: ZtcSharedTurnTrackerOptions
): ZtcSharedBotTurnContext {
  const tracker = createZtcSharedTurnTracker(fs, getFlags, botsRoot, options)
  /** The base reads and writes only its own part of the receipt. */
  const withShared = async (
    sessionId: string,
    held: string | null | undefined,
    planBase: (ownHeld: string | null | undefined) => Promise<TurnPlan>
  ): Promise<TurnPlan> => {
    const known = splitSharedReceipt(held ?? null)
    tracker.receiptSeen(sessionId, held)
    const basePlan = await planBase(held === undefined ? undefined : known.own)
    const plan = mergeSharedTurnPlans(basePlan, await tracker.plan(sessionId).catch(() => null))
    const own = plan?.instructionsKey ?? known.own
    const shared = tracker.receipt(sessionId)
    // An agent that rebuilds its prompt has no shared part: each start gives it the files.
    if (own === null || shared === null || (held === undefined && !plan?.instructionsKey)) {
      return plan
    }
    const key = joinSharedReceipt(own, shared)
    return key === held
      ? plan
      : { ...(plan ?? { text: '', given: () => {} }), instructionsKey: key }
  }
  return {
    ...base,
    launched: (sessionId, botId, folder, files, delivered, rules, provider) => {
      const recorded = splitSharedReceipt(rules.recorded)
      tracker.launched(sessionId, botId, files.shared ?? null, delivered, provider, {
        rebuilt: rules.rebuilt,
        recorded: recorded.shared
      })
      base.launched(sessionId, botId, folder, files, delivered, { ...rules, recorded: recorded.own })
    },
    launchedInstructions: (sessionId) => {
      const launched = base.launchedInstructions?.(sessionId) ?? null
      return launched && { ...launched, key: joinSharedReceipt(launched.key, tracker.receipt(sessionId)) }
    },
    plan: (sessionId, message, held, clientMessageId) =>
      withShared(sessionId, held, (own) => base.plan(sessionId, message, own, clientMessageId)),
    launchUpdate: (sessionId, message, held) =>
      withShared(
        sessionId,
        held,
        async (own) => (await base.launchUpdate?.(sessionId, message, own)) ?? null
      )
  }
}
