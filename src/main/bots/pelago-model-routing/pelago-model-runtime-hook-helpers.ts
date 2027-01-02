// Shared session serialization, owner-turn attribution, and hard-budget checks for model runtime hooks.
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { botTurnFor } from '../bot-turn-for'
import { checkBotLayeredBudgetLockReason } from './pelago-layered-budget'

const sessionHookChains = new Map<string, Promise<unknown>>()

/** Serializes turn-end and request-failure hooks per session so concurrent events never misattribute FinOps or cascade failovers. */
export function enqueueSessionFailoverHook<T>(
  sessionId: string,
  fn: () => Promise<T>,
  fallback: T
): Promise<T> {
  const prev = sessionHookChains.get(sessionId) ?? Promise.resolve()
  const next = prev
    .catch(() => undefined)
    .then(fn)
    .catch((error: unknown) => {
      console.warn('[bots] what follows an ended turn failed', error)
      return fallback
    })
  const cleanup = next.finally(() => {
    if (sessionHookChains.get(sessionId) === cleanup) {
      sessionHookChains.delete(sessionId)
    }
  })
  sessionHookChains.set(sessionId, cleanup)
  return next
}

export async function resolveTurnActsForOwner(
  runtime: OrcaRuntimeService,
  sessionId: string
): Promise<boolean> {
  try {
    return (await botTurnFor(runtime, sessionId, { verifiedSessionId: sessionId })) === 'owner'
  } catch {
    return false
  }
}

export const isBotHardBudgetLocked = (
  runtime: OrcaRuntimeService,
  bot: Parameters<typeof checkBotLayeredBudgetLockReason>[0]['bot']
) =>
  checkBotLayeredBudgetLockReason({
    bot,
    allBots: runtime.bots.list(),
    listDepartments: () => runtime.pelagoOrg.listDepartments()
  })
