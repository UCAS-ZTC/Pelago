// Messages that went into a turn whose run ended before the agent read them. They wait in the queue of the same chat and
// open its next turn, together with what the no was about. They stand in the chat already as the person wrote them, so
// this one is Pelago's own: whoever reads the chat sees where the words went, and nobody wrote them twice.
import { createHash } from 'node:crypto'
import { agentJournalSubmissionKey } from '../../../../shared/agent-session/journal/agent-session-journal-item-key'
import type { AgentJournalMessageItem } from '../../../../shared/agent-session/journal/agent-session-journal-types'
import { fenceQuotedText } from '../../../../shared/quoted-text-fence'
import {
  TOOL_RESULT_SOURCE,
  toolResultNoticeHeader
} from '../../../../shared/ztc-bots/pelago-tool-result-notice-text'
import {
  currentRecordedTurnOfSession,
  hasTurnReadExternalContent,
  markNextTurnReadExternalContent
} from '../../../pelago-direct/pelago-direct-turn-external-reads'
import type { StructuredAgentSessionMutationContext } from '../operations/structured-agent-session-mutation-context'
import { unsettledQueuedMessages } from './structured-agent-session-queued-stop'

export type StructuredUnreadWords = {
  sessionId: string
  clientMessageIds: readonly string[]
  /** What the agent asked for and was refused, in words for it. */
  refused: string | null
}

const textOf = ({ blocks }: AgentJournalMessageItem): string =>
  blocks
    .flatMap((block) => (block.type === 'text' ? [block.text] : []))
    .join('\n')
    .trim()

/** The same for the same messages, so that they never wait twice. */
function unreadMessageId(clientMessageIds: readonly string[], now: number): string {
  const time = /^\d{13}(?=-)/.exec(clientMessageIds.at(-1) ?? '')?.[0] ?? String(now).padStart(13, '0')
  const hash = createHash('sha256').update(`unread:${clientMessageIds.join(' ')}`).digest('hex')
  return `${time}-${hash.slice(0, 32)}`
}

function unreadWordsText(words: readonly string[], refused: string | null): string {
  return [
    toolResultNoticeHeader('not-done', 'permission'),
    'Your last run ended with a refused step, before you read what had been added to your work meanwhile:',
    fenceQuotedText(words.join('\n\n')),
    'Take it into account now. Whatever of it is done already is not to be done again.',
    ...(refused ? ['', refused] : [])
  ].join('\n')
}

export async function keepStructuredUnreadWords(
  context: Pick<StructuredAgentSessionMutationContext, 'conversation' | 'now'>,
  { sessionId, clientMessageIds, refused }: StructuredUnreadWords
): Promise<void> {
  const { journal } = await context.conversation(sessionId)
  const bodies: AgentJournalMessageItem[] = []
  for (const id of clientMessageIds) {
    const body = await journal.reads.itemBody(agentJournalSubmissionKey(id))
    if (body?.kind !== 'message') {
      throw new Error(`the message ${id} is not in the record of its chat`)
    }
    bodies.push(body)
  }
  const messageId = unreadMessageId(clientMessageIds, context.now())
  const ahead = (await unsettledQueuedMessages(journal)).find((card) => card.messageId !== messageId)
  await journal.queuedMessages.insert({
    messageId,
    body: {
      kind: 'message',
      role: 'user',
      blocks: [
        { type: 'text', text: unreadWordsText(bodies.map(textOf).filter(Boolean), refused) },
        ...bodies.flatMap(({ blocks }) => blocks.filter((block) => block.type === 'image-ref'))
      ],
      memorySource: TOOL_RESULT_SOURCE
    },
    deliveryMode: 'queue',
    unattended: true
  })
  if (ahead) {
    // What was written after them stays after them.
    await journal.queuedMessages.move({ messageId, beforeMessageId: ahead.messageId })
  }
  if (hasTurnReadExternalContent(sessionId)) {
    // The work still rests on what the ended turn read outside.
    markNextTurnReadExternalContent(sessionId, {
      priorTurnId: currentRecordedTurnOfSession(sessionId)
    })
  }
}
