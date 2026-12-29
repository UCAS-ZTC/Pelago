import { CircleAlert, ClipboardList, SquareTerminal, User, Workflow, Zap } from 'lucide-react'
import { AgentTypeIcon } from '@/components/agent/icons/agent-type-icon'
import { BotAvatar, CarriedBotAvatar } from '@/components/bots/BotAvatar'
import { useBots } from '@/lib/bot-catalog'
import type { RuntimeClientTarget } from '../../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type { AgentMessageSender } from '../../../../../../shared/agent-session/journal/agent-session-message-source'
import { agentMessageSenderIsSelfNamed } from '../../../../../../shared/agent-session/view/messages/agent-message-presentation'
import type { PelagoWorkNoticeKind } from '../../../../../../shared/ztc-bots/pelago-work-notice'
import { useAgentMessageSenderBot } from './native-chat-agent-message-sender-label'
import type { useAgentMessageSenderView } from './native-chat-agent-message-sender-view'

const BOT_TILE = 'size-3.5 rounded-sm border-0 text-3xs'

/** The mark before a message's sender: the employee's picture, its agent's icon, or a plain mark. */
export function NativeChatAgentMessageAvatar({
  dispatchId,
  sender,
  agentType,
  worktreeId,
  target,
  work
}: {
  dispatchId?: string
  sender: AgentMessageSender | undefined
  agentType: ReturnType<typeof useAgentMessageSenderView>['agentType']
  worktreeId: string | null
  target?: RuntimeClientTarget
  /** Set on a message Pelago passed on, whose sender has a name but no chat to look it up by. */
  work?: PelagoWorkNoticeKind
}): React.JSX.Element {
  const bot = useAgentMessageSenderBot(sender, worktreeId, target, dispatchId)
  if (work) {
    return <WorkAvatar kind={work} employee={sender?.bot ? sender.name : null} />
  }
  return bot ? (
    <BotAvatar bot={bot} className={BOT_TILE} />
  ) : sender?.bot && sender.host ? (
    // A paired computer's agent, which this computer's catalog doesn't hold.
    <CarriedBotAvatar
      name={sender.name ?? ''}
      avatar={sender.botAvatar ?? null}
      className={BOT_TILE}
    />
  ) : !agentType && agentMessageSenderIsSelfNamed(sender) ? (
    <SquareTerminal className="size-3.5 text-muted-foreground" aria-hidden />
  ) : (
    <AgentTypeIcon agentType={agentType} size={14} />
  )
}

function WorkAvatar({
  kind,
  employee
}: {
  kind: PelagoWorkNoticeKind
  employee: string | null
}): React.JSX.Element {
  // The message says the name only; two employees who share it show the first one's picture.
  const bot = useBots(employee !== null).find((entry) => entry.name === employee)
  if (bot) {
    return <BotAvatar bot={bot} className={BOT_TILE} />
  }
  if (employee) {
    return <CarriedBotAvatar name={employee} avatar={null} className={BOT_TILE} />
  }
  const Mark =
    kind === 'event'
      ? Zap
      : kind === 'step'
        ? Workflow
        : kind === 'check'
          ? CircleAlert
          : kind === 'assigned' || kind === 'redo'
            ? User
            : ClipboardList
  return <Mark className="size-3.5 text-muted-foreground" aria-hidden />
}
