import { CirclePause, Send } from 'lucide-react'
import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'
import type { QueuedMessageCard } from '../../../../../shared/agent-session/view/structured-agent-session-queued-cards'
import {
  queuedMessageCardSendNowAction,
  type QueuedMessageSendNowAction
} from '../../../../../shared/agent-session/view/queued-message-send-now-action'

/** What sends a waiting message before its turn. By itself it waits until the employee is done; while they work this
 *  interrupts them, shown as an icon only, and otherwise it is Send (`queuedMessageCardSendNowAction`). */
export function queuedMessageCardSendNow(
  card: Pick<QueuedMessageCard, 'hold' | 'command'>,
  agentWorking: boolean,
  steerInterrupts: boolean,
  t: Translate = translate
): {
  /** Picks the glyph: the interrupting pause, or Send's paper plane. */
  action: QueuedMessageSendNowAction
  /** The employee is at work: the button is an icon, and its words are in the tooltip. */
  iconOnly: boolean
  label: string
  hint: string
} {
  const action = queuedMessageCardSendNowAction(card, agentWorking, steerInterrupts)
  if (action === 'send') {
    return {
      action,
      iconOnly: false,
      label: t('components.native-chat.queuedMessages.send', 'Send'),
      hint: t('components.native-chat.queuedMessages.sendHint', 'Send this message now')
    }
  }
  return {
    action,
    iconOnly: true,
    label: t('pelago.chatQueue.interrupt', 'Interrupt'),
    hint:
      action === 'interrupt'
        ? t('pelago.chatQueue.interruptStopsHint', 'Interrupt: stop the current reply and take this message now')
        : t('pelago.chatQueue.interruptHint', 'Interrupt: take this message now, then go on with the work')
  }
}

/** The send-now glyph for `queuedMessageCardSendNow`'s action. */
export function QueuedMessageSendNowIcon({
  action,
  className
}: {
  action: QueuedMessageSendNowAction
  className: string
}): React.JSX.Element {
  return action === 'send' ? <Send className={className} /> : <CirclePause className={className} />
}
