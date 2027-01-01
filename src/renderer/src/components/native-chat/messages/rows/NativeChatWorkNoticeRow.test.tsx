// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { nativeChatMessageSenderFields } from '../../../../../../shared/native-chat-message-sender-fields'
import type { AgentJournalMessageItem } from '../../../../../../shared/agent-session/journal/agent-session-journal-types'
import type { NativeChatMessage } from '../../../../../../shared/native-chat/native-chat-types'
import { DELEGATION_UPDATE_SOURCE } from '../../../../../../shared/ztc-bots/pelago-work-notice'
import type { NativeChatColleagueThread } from '../../conversation/slots/native-chat-colleague-thread-types'
import { NativeChatBotAnswerContext } from './native-chat-bot-answer-context'
import { MessageRow } from './NativeChatMessageRow'
import { nativeChatAgentRowWords } from './native-chat-message-row-words'
import {
  AGENT_SESSION_RESTART_CONTINUATION_NOTE,
  AGENT_SESSION_RESTART_WORK_CONTINUATION_MESSAGE
} from '../../../../../../shared/agent-session/lifecycle/stopping/agent-session-restart-continuation'
import { nativeChatRowEndsInOwnBubbleMeta } from './native-chat-own-bubble-meta'

afterEach(cleanup)

const WAKE = [
  '[Pelago Delegation REPORTED \u00b7 D-262f74baa8bf4377 \u00b7 系统控制专员]',
  'Task: 第三轮复测',
  '',
  '<<<',
  '本次为纯只读复测。',
  '>>>',
  '',
  'Next actions: `pelago bot delegation accept --id D-262f74baa8bf4377`.'
].join('\n')

function message(fields: Partial<AgentJournalMessageItem>): NativeChatMessage {
  const body: AgentJournalMessageItem = {
    kind: 'message',
    role: 'user',
    blocks: [{ type: 'text', text: WAKE }],
    ...fields
  }
  return {
    id: 'm1',
    role: 'user',
    source: 'transcript',
    timestamp: 1_798_435_173_745,
    blocks: body.blocks,
    ...nativeChatMessageSenderFields(body, 'user')
  }
}

function draw(shown: NativeChatMessage) {
  return render(
    <TooltipProvider>
      <MessageRow message={shown} expandSignal={false} onScrollMessageToTop={() => {}} />
    </TooltipProvider>
  )
}

it("draws an employee's report as a line from them that opens to their words", () => {
  const report = message({ memorySource: DELEGATION_UPDATE_SOURCE })
  expect(nativeChatRowEndsInOwnBubbleMeta(report)).toBe(false)
  const { container } = draw(report)
  const row = screen.getByRole('button', { name: /^Report 系统控制专员: 第三轮复测/ })
  expect(container.textContent).not.toMatch(/pelago bot|\[Pelago|D-262f/)
  expect(container.textContent).not.toContain('本次为纯只读复测。')
  fireEvent.click(row)
  expect(container.textContent).toContain('本次为纯只读复测。')
  expect(container.textContent).not.toMatch(/pelago bot|\[Pelago|D-262f/)
})

it("still draws the person's own message as theirs", () => {
  const own = message({})
  expect(nativeChatRowEndsInOwnBubbleMeta(own)).toBe(true)
  expect(draw(own).container.textContent).toContain('pelago bot delegation accept')
})

const reminder = (head: string): string =>
  [
    `[Pelago ${head} \u00b7 D-262f74baa8bf4377 \u00b7 Ada]`,
    'Task: Holiday notice',
    '',
    '<<<',
    'Ada handed in this work 10 minutes ago and it is still waiting for your review.',
    '',
    'Summary:',
    'The notice is written.',
    '>>>',
    '',
    'Next actions: `pelago bot delegation accept --id D-262f74baa8bf4377`.'
  ].join('\n')

it.each([
  ['Review Reminder', 'Reminder: \u201cHoliday notice\u201d from Ada still waits for a check'],
  ['Review Escalation', 'Nobody has checked \u201cHoliday notice\u201d from Ada yet, so it came here']
])("draws a %s as Pelago's own line, not as the colleague's words", (head, line) => {
  const { container } = draw(
    message({
      memorySource: DELEGATION_UPDATE_SOURCE,
      blocks: [{ type: 'text', text: reminder(head) }]
    })
  )
  expect(container.textContent).toContain(line)
  expect(container.textContent).not.toMatch(/handed in this work|Needs help|pelago bot|\[Pelago|D-262f/)
  fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${line}`) }))
  expect(container.textContent).toContain('The notice is written.')
})

it('says "nothing to report" only where nothing stands below it', () => {
  const quiet: NativeChatMessage = {
    id: 'a1',
    role: 'assistant',
    source: 'transcript',
    timestamp: 1_798_435_173_745,
    blocks: [{ type: 'text', text: 'NO_REPLY' }]
  }
  const thread: NativeChatColleagueThread = {
    originTurnKey: 'u1',
    originMessageId: 'a1',
    entries: [
      {
        kind: 'quote',
        quote: {
          quoteKey: 'q1',
          refId: 'D-1',
          colleagueBotId: 'bo',
          colleagueName: 'Bo',
          botAvatar: null,
          badge: 'reply',
          body: 'I prefer filter coffee.',
          timestamp: 1_798_435_173_745,
          sourceMessageId: 'w1'
        }
      }
    ],
    pending: [],
    absorbedMessageIds: [],
    addedWorkedSeconds: 0,
    hasFoldableWork: false,
    foldedFailedToolCount: 0
  }
  const row = (colleagueThread?: NativeChatColleagueThread) => (
    <TooltipProvider>
      <NativeChatBotAnswerContext value={true}>
        <MessageRow
          message={quiet}
          expandSignal={false}
          onScrollMessageToTop={() => {}}
          colleagueThread={colleagueThread}
        />
      </NativeChatBotAnswerContext>
    </TooltipProvider>
  )
  const { container, rerender } = render(row())
  expect(container.textContent).toContain('Nothing to report')
  rerender(row(thread))
  expect(container.textContent).toContain('I prefer filter coffee.')
  expect(container.textContent).not.toMatch(/Nothing to report|NO_REPLY/)
})

it("shows nothing of what Pelago tells the agent after a restart as the owner's own words", () => {
  const { container } = draw(message({ blocks: [{ type: 'text', text: AGENT_SESSION_RESTART_WORK_CONTINUATION_MESSAGE }] }))
  expect(container.textContent).toBe('')
  const own = draw(message({ blocks: [{ type: 'text', text: 'Please go on after the restart.' }] }))
  expect(own.container.textContent).toContain('Please go on after the restart.')
})

it("says the note about a restart in the reader's language, also where it has no mark of its own", () => {
  const note = (text: string): NativeChatMessage => ({ ...message({ blocks: [{ type: 'text', text }] }), role: 'system' })
  const t = ((key: string) => `<${key}>`) as never
  expect(nativeChatAgentRowWords(note(AGENT_SESSION_RESTART_CONTINUATION_NOTE), t)).toBe(
    '<components.native-chat.notices.restartContinued>'
  )
  expect(nativeChatAgentRowWords(note('Something else.'), t)).toBe('Something else.')
})
