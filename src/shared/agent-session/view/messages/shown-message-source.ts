import {
  readAgentMessageSource,
  type AgentMessageSource
} from '../../journal/agent-session-message-source'
import type { AgentJournalMessageItem } from '../../journal/agent-session-journal-types'
import { pelagoWorkNotice, type PelagoWorkNoticeMark } from '../../../ztc-bots/pelago-work-notice'

/** A message's sender as the chat shows it. `workNotice` marks one Pelago itself wrote (a report, a
 *  task, a rule that fired); it is read from the message, never stored or sent. */
export type ShownMessageSource = AgentMessageSource &
  Readonly<{ workNotice?: PelagoWorkNoticeMark }>

/** Who a message is shown as from: another agent, or an employee whose work Pelago passed on. Undefined
 *  for the person's own. The view asks this; whom a turn acts for reads the journal's own fields. */
export function shownMessageSource(
  body: Pick<
    AgentJournalMessageItem,
    'blocks' | 'from' | 'memorySource' | 'automationRun' | 'origin' | 'asker'
  >
): ShownMessageSource | undefined {
  const from = readAgentMessageSource(body.from)
  if (from) {
    return from
  }
  const notice = pelagoWorkNotice(body)
  return notice
    ? { kind: 'agent', senders: notice.senders, orchestration: null, workNotice: notice.mark }
    : undefined
}
