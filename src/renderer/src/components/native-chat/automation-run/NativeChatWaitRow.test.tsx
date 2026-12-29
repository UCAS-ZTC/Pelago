// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { EVENT_ONLY_SCHEDULE } from '../../../../../shared/automation-event-triggers'
import type { BotAutomationFacts } from '../../../../../shared/bots/bot-automation-rows'
import { NativeChatWaitRow } from './NativeChatWaitRow'

vi.mock('../media/visuals/native-chat-visual-owner', () => ({
  useNativeChatVisualOwner: () => null
}))
vi.mock('@/components/bots/bot-workspace', () => ({
  useBotForWorkspace: () => null
}))
vi.mock('@/components/bots/use-bot-activity', () => ({
  useBotActivity: () => ({ workers: [], inProgress: [], completed: [], automations: [], waits: [] }),
  useBotActivityRead: () => null
}))

const FUTURE_WITH_SECONDS = Date.now() + 2 * 24 * 60 * 60 * 1000 + 30_000
const AT_WITH_SECONDS =
  FUTURE_WITH_SECONDS - (new Date(FUTURE_WITH_SECONDS).getSeconds() * 1000) + 37_000

const reminder: BotAutomationFacts = {
  id: 'rem-water',
  name: 'Drink water',
  enabled: true,
  nextRunAt: 0,
  updatedAt: 0,
  ...EVENT_ONLY_SCHEDULE,
  workspaceId: null,
  once: { by: AT_WITH_SECONDS }
}

const eventWait: BotAutomationFacts = {
  ...reminder,
  id: 'wait-pr',
  name: 'PR comment',
  on: [{ id: 'ev-1', source: 'github', event: 'comment', subject: 'org/repo#1' }]
}

afterEach(cleanup)

describe('NativeChatWaitRow reminder vs event-wait copy', () => {
  it('shows Reminds you without seconds for a time-only reminder, and natural Then copy when expanded', () => {
    const { container } = render(
      <TooltipProvider>
        <NativeChatWaitRow
          messageId="msg-rem"
          automation={reminder}
          once={{ by: AT_WITH_SECONDS }}
          timestamp={Date.now()}
        />
      </TooltipProvider>
    )
    expect(container.textContent).toContain('Reminds you')
    expect(container.textContent).not.toContain('Until')
    expect(container.textContent).not.toMatch(/:\d{2}:\d{2}/)

    fireEvent.click(screen.getByRole('button'))
    expect(container.textContent).toContain('Reminds you once at')
    expect(container.textContent).not.toMatch(/:\d{2}:\d{2}/)
  })

  it('keeps Until without seconds for an event wait', () => {
    const { container } = render(
      <TooltipProvider>
        <NativeChatWaitRow
          messageId="msg-wait"
          automation={eventWait}
          once={{ by: AT_WITH_SECONDS }}
          timestamp={Date.now()}
        />
      </TooltipProvider>
    )
    expect(container.textContent).toContain('Until')
    expect(container.textContent).not.toContain('Reminds you')
    expect(container.textContent).not.toMatch(/:\d{2}:\d{2}/)
  })
})
