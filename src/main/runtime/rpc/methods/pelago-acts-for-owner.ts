// Whether an RPC caller acts for the owner: the owner themself, or an employee in a turn the owner started.
import { botTurnFor } from '../../../bots/bot-turn-for'
import type { RpcContext } from '../core'

export async function resolvePelagoActsForOwner(
  context: RpcContext,
  isHumanOwner: boolean,
  verifiedSessionId: string | undefined
): Promise<boolean> {
  if (isHumanOwner) {
    return true
  }
  if (!verifiedSessionId) {
    return false
  }
  try {
    return (await botTurnFor(context.runtime, verifiedSessionId, { verifiedSessionId })) === 'owner'
  } catch {
    return false
  }
}
