// Codex ends a turn while a command it started runs on, and never begins a turn by itself when that command ends.
import { commandEnded, commandGone, commandRunsOn } from '../../../pelago-tools/background/background-commands'
import { isStartedToStay } from '../../../pelago-tools/background/stays-on'
import { readRecord, readString } from '../../app-server/codex-item-field-readers'
import { codexCommandOutput } from '../items/codex-item-result-readers'
import { codexCommandOutlivesTurn, codexCommandRunsOn } from '../items/codex-command-lifecycle'
import { TERMINAL_INTERACTION_METHOD } from '../items/codex-structured-item-stream-events'
import { readCodexTurnStatus } from '../../app-server/codex-structured-thread-facts'
import { readCodexThreadItem, type CodexThreadItem } from '../items/codex-thread-item-identity'
import { innerCodexCommand } from '../prompts/codex-employee-action-reader'
import type { CodexSession, CodexStructuredSessionEvent } from '../session-lifecycle/codex-structured-session-state'
import { codexPrimaryCommandTaskId } from '../../../../shared/agent-session/view/structured-session-foreground-commands'

type Running = { label: string; startedAt: number; item: CodexThreadItem }
type StopTasks = (input: { sessionId: string; fence: number; taskIds: readonly string[] }) => Promise<unknown>

/** The commands each engine runs right now, by the item that shows them. */
const running = new WeakMap<CodexSession, Map<string, Running>>()

export function followCodexCommands(
  session: CodexSession,
  event: Extract<CodexStructuredSessionEvent, { type: 'notification' }>,
  stop: StopTasks
): void {
  // A sub-agent of Codex's own answers to the turn that started it.
  if (event.threadId !== session.threadId) {
    return
  }
  const { sessionId, method } = event
  const params = readRecord(event.params)
  const own = running.get(session) ?? new Map<string, Running>()
  running.set(session, own)
  if (method === 'turn/completed') {
    const isOver = readCodexTurnStatus(event.params) === 'completed'
    for (const [id, { item, ...command }] of own) {
      // Without a process it was asked about first, and runs on only past a turn that came to its own end.
      if (!hasProcess(item) && !(isOver && codexCommandRunsOn(session.threadId, item))) {
        own.delete(id)
        continue
      }
      commandRunsOn({
        sessionId,
        id,
        ...command,
        stop: () =>
          void stop({ sessionId, fence: session.fence, taskIds: [codexPrimaryCommandTaskId(id)] }).catch((error: unknown) =>
            console.warn('[codex] a command left in the background could not be stopped', error)
          )
      })
    }
    return
  }
  if (method === TERMINAL_INTERACTION_METHOD) {
    const id = readString(params, 'itemId')
    if (id && !own.has(id)) {
      // Codex looked at it after its end, so it has read the rest of its output.
      commandGone(sessionId, id)
    }
    return
  }
  const item = method === 'item/started' || method === 'item/completed' ? readCodexThreadItem(params.item) : null
  if (item?.type !== 'commandExecution') {
    return
  }
  if (method === 'item/completed' || item.status !== 'inProgress') {
    own.delete(item.id)
    const exitCode = item.exitCode ?? item.exit_code
    commandEnded(sessionId, item.id, {
      text: codexCommandOutput(item) ?? '',
      isError: item.status === 'failed' || (typeof exitCode === 'number' && exitCode !== 0)
    })
    return
  }
  const label = innerCodexCommand(readString(item, 'command') ?? '')
  if (!isStartedToStay(label)) {
    own.set(item.id, { label, startedAt: event.observedAt ?? Date.now(), item })
  }
}

const hasProcess = (item: CodexThreadItem): boolean =>
  codexCommandOutlivesTurn(item) && readString(item, 'processId') !== null
