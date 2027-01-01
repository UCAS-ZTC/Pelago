// @vitest-environment happy-dom
// The employee is told not to repeat a colleague's answer, so the card itself has to show it.
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const BEN = { id: 'ben', name: 'Ben', hostId: 'local', folderWorkspaceId: 'w', chatSessionId: 'c' }
const host = vi.hoisted(() => ({ reading: {} as Record<string, unknown> }))
vi.mock('@/lib/bot-hosts', () => ({ callBotRpc: async () => host.reading }))
vi.mock('@/lib/bot-catalog', () => ({ useBots: () => [BEN], openBotHomeTab: vi.fn() }))
vi.mock('../bots/bot-session-open', () => ({ openBotSession: vi.fn() }))
vi.mock(
  '@/components/sidebar/workspace-card/activity/use-worktree-activity-status',
  () => ({ useWorktreeActivityStatus: () => 'idle' })
)

import { NativeChatBotRequestCard } from './NativeChatBotRequestCard'

const show = (): void => {
  render(
    <NativeChatBotRequestCard
      card={{
        toBotId: 'ben',
        toBotName: 'Ben',
        purpose: 'handoff',
        subject: 'Copy the orders',
        messageId: 'm1'
      }}
      cardId="card"
      timestamp={null}
      fallback="Handed to Ben"
    />
  )
}

beforeEach(() => {
  host.reading = { outcome: null, answer: null, mailIds: [] }
})
afterEach(cleanup)

describe('work handed to a colleague', () => {
  it('shows the answer without a click, and folds it when the owner wants', async () => {
    host.reading = { outcome: 'answered', answer: 'Copied, 36 bytes.', mailIds: [] }
    show()
    expect(await screen.findByText('Copied, 36 bytes.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { expanded: true }))
    expect(screen.queryByText('Copied, 36 bytes.')).toBeNull()
  })

  it('has nothing to open while no answer is there', async () => {
    show()
    expect(await screen.findByText('Ben')).toBeTruthy()
    expect(screen.queryByRole('button', { expanded: true })).toBeNull()
    expect(screen.queryByRole('button', { expanded: false })).toBeNull()
  })
})
