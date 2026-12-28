// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { nativeChatMessageSenderFields } from '../../../../../../shared/native-chat-message-sender-fields'
import type { AgentJournalMessageItem } from '../../../../../../shared/agent-session/journal/agent-session-journal-types'
import type { NativeChatMessage } from '../../../../../../shared/native-chat/native-chat-types'
import { DELEGATION_UPDATE_SOURCE } from '../../../../../../shared/ztc-bots/pelago-work-notice'
import { MessageRow } from './NativeChatMessageRow'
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
