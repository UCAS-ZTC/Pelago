// Commands an ACP engine leaves running when its turn ends. Antigravity keeps a turn open for them, except for one it was
// told to keep as a daemon, which is meant to stay; and it begins a turn by itself when one that was left behind ends.
import { isSettledBackgroundTaskState } from '../../../shared/native-chat/input/task-lists/native-chat-background-task-row'
import { commandEnded, commandGone, commandRunsOn } from '../../pelago-tools/background/background-commands'
import { isStartedToStay } from '../../pelago-tools/background/stays-on'
import type { ProviderTimelineEvent } from '../../native-chat/agent-session-timeline/provider-timeline-event'
import type { AcpDialect } from '../acp-dialects/acp-dialect'
import { backgroundTaskBlocks } from '../timeline/acp-background-task-child-work'
import type { AcpBackgroundTaskTimeline } from '../timeline/acp-background-task-timeline'

export function followAcpCommands(
  { sessionId, dialect }: { sessionId: string; dialect: Pick<AcpDialect, 'reactiveWakeups'> },
  tasks: AcpBackgroundTaskTimeline,
  events: readonly ProviderTimelineEvent[]
): void {
  if (!dialect.reactiveWakeups) {
    return
  }
  for (const event of events) {
    for (const { taskId, state, summary, error } of backgroundTaskBlocks(event)) {
      if (state === 'unverifiable' || state === 'idle') {
        commandGone(sessionId, taskId)
      } else if (isSettledBackgroundTaskState(state)) {
        commandEnded(sessionId, taskId, { text: error || summary || '', isError: state !== 'done' })
      }
    }
  }
  if (events.some(({ type }) => type === 'turn.end')) {
    for (const { taskId, kind, label, startedAt } of tasks.leftRunning()) {
      if (kind === 'command' && !isStartedToStay(label)) {
        commandRunsOn({ sessionId, id: taskId, label, startedAt: startedAt ?? Date.now(), wakesItself: true })
      }
    }
  }
}
