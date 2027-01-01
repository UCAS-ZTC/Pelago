// The way in for everybody who stops a matter: now, after a restart, or only to see what it would reach.
import {
  MATTER_STOP_KEY,
  matterStopMarkOf,
  withResultField,
  type MatterStopMark,
  type MatterStopPreview,
  type MatterStopResult
} from '../../../shared/ztc-bots/pelago-matter-stop-contract'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoSupervisorDeps } from './pelago-delegation-supervisor-types'
import { MatterStopping, type MatterLock, type MatterStopInput } from './pelago-matter-stop'
import type { MatterStopPorts } from './pelago-matter-stop-types'

const STOPPED_CHATS_KEPT_MS = 90 * 24 * 60 * 60 * 1_000

/** Without the running app, as in a small harness: only the turns are ended. */
function plainPorts(deps: PelagoSupervisorDeps): MatterStopPorts {
  return {
    closeChat: () => {},
    restoreClosedChats: async () => {},
    reopenChat: () => {},
    isChatClosed: () => false,
    isSharedChat: () => false,
    chatsOf: (sessionId) => [sessionId],
    stopChat: async (sessionId, delegationId) => {
      await deps.cancelSessionTurn?.(sessionId, delegationId ?? undefined).catch(() => undefined)
      return 'stopped'
    },
    listWork: async () => ({ work: [], unread: [] })
  }
}

export const matterStopPorts = (deps: PelagoSupervisorDeps): MatterStopPorts =>
  deps.matterStop ?? plainPorts(deps)

/** Goes into the record with the change that closes or accepts the task, so a restart knows that a stop began. */
export function withStopMark(
  resultJson: string | null,
  mark: Omit<MatterStopMark, 'done'>
): string {
  return withResultField(resultJson, MATTER_STOP_KEY, { ...mark, done: false } satisfies MatterStopMark)
}

export function stopMatter(deps: PelagoSupervisorDeps, input: MatterStopInput): Promise<MatterStopResult> {
  return new MatterStopping(deps, matterStopPorts(deps), input).run(input.at)
}

export function previewMatterStop(
  deps: PelagoSupervisorDeps,
  root: PelagoDelegationRecord,
  at: number
): Promise<MatterStopPreview> {
  return new MatterStopping(deps, matterStopPorts(deps), { at, by: null, root }).preview()
}

/** Everything handed on below a task, or from these chats, settled tasks included: what a stop would go through. */
export function listTasksOfMatter(
  deps: PelagoSupervisorDeps,
  of: Pick<MatterStopInput, 'root' | 'chats'>
): Promise<PelagoDelegationRecord[]> {
  return new MatterStopping(deps, matterStopPorts(deps), { at: 0, by: null, ...of }).tasksBelow()
}

/** Finishes stops that a restart cut short. Chats of stopped tasks stay closed for what starts by itself. */
export async function finishMatterStops(
  deps: PelagoSupervisorDeps,
  now: number,
  lock: MatterLock,
  ensureChatHost?: () => Promise<unknown>
): Promise<MatterStopResult[]> {
  const store = deps.store()
  const since = now - STOPPED_CHATS_KEPT_MS
  await matterStopPorts(deps).restoreClosedChats(await store.listStoppedTaskChats(since).catch(() => []), since)
  const unfinished = await store.listUnfinishedMatterStops()
  if (unfinished.length === 0) {
    return []
  }
  await ensureChatHost?.().catch(() => undefined)
  const results: MatterStopResult[] = []
  for (const root of unfinished) {
    const mark = matterStopMarkOf(root)
    if (!mark) {
      continue
    }
    const by = deps.listBots().find((bot) => bot.id === mark.byBotId) ?? null
    try {
      results.push(
        await stopMatter(deps, {
          at: mark.at,
          by,
          root,
          reason: root.status === 'canceled' ? root.feedback : null,
          ...(mark.belowOnly ? { belowOnly: true } : {}),
          ...(mark.keepsReminders ? { keepsReminders: true } : {}),
          lock
        })
      )
    } catch (error) {
      console.warn(`[pelago-org] the stop of ${root.delegationId} could not be finished:`, error)
    }
  }
  return results
}
