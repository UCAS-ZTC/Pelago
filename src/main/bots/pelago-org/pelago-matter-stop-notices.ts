// Who hears that a matter was stopped: those who worked on it, once each, and whatever listens to the company's events.
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import { MATTER_STOP_ROW_PREFIX } from '../../../shared/agent-session/lifecycle/stopping/agent-session-stop-row-identity'
import type { PelagoSupervisorDeps } from './pelago-delegation-supervisor-types'
import type { MatterStopInput, MatterStopPorts } from './pelago-matter-stop-types'

/** One line per employee, not one per task or level; it stands in the chat and starts no turn. */
export async function tellWhoWorked(
  deps: PelagoSupervisorDeps,
  ports: MatterStopPorts,
  { root, by, belowOnly, title = root?.title ?? '' }: MatterStopInput,
  tasks: readonly PelagoDelegationRecord[]
): Promise<void> {
  const told = new Set<string>(by ? [by.id] : [])
  for (const task of [...(root && !belowOnly ? [root] : []), ...tasks]) {
    const bot = deps.listBots().find((entry) => entry.id === task.assigneeBotId)
    if (!bot || !task.assigneeSessionId || told.has(bot.id)) {
      continue
    }
    told.add(bot.id)
    await ports
      .tellEmployee?.({
        bot,
        sessionId: task.assigneeSessionId,
        noteId: `${MATTER_STOP_ROW_PREFIX}${root?.delegationId ?? task.delegationId}:${bot.id}`,
        title,
        by: by?.name ?? null
      })
      .catch(() => undefined)
  }
}

/** Takes back what its superior was still to read about it, and tells the event stream. */
export async function tellTaskStopped(
  deps: PelagoSupervisorDeps,
  { root, by }: MatterStopInput,
  task: PelagoDelegationRecord
): Promise<void> {
  const issuer = deps.listBots().find((bot) => bot.id === task.issuerBotId)
  if (issuer) {
    await deps
      .withdrawQueuedDelegationWakes?.(issuer, task.issuerSessionId, task.delegationId)
      .catch(() => undefined)
  }
  await deps
    .emitEvent({
      type: 'delegation.canceled',
      source: by ? `bot:${by.id}` : 'owner',
      subject: task.delegationId,
      actorBotId: by?.id,
      payload: {
        delegationId: task.delegationId,
        assigneeBotId: task.assigneeBotId,
        ...(task.batchId ? { batchId: task.batchId } : {}),
        ...(root ? { stoppedWith: root.delegationId } : {})
      },
      result: { ok: false, status: 'canceled' }
    })
    .catch(() => undefined)
}
