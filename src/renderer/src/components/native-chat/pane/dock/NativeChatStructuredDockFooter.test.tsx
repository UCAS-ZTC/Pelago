// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'

vi.mock('@/components/pelago-org/PelagoChatApprovals', () => ({
  PelagoChatApprovals: ({ sessionId }: { sessionId: string }) => <div>sheet of {sessionId}</div>
}))
vi.mock('@/components/bots/BotServerOutageCard', () => ({ BotServerOutageCard: () => null }))
vi.mock('../../composer/NativeChatComposer', () => ({ NativeChatComposer: () => null }))
vi.mock('../../host-access/NativeChatInstallSlot', () => ({ NativeChatInstallSlot: () => null }))
vi.mock('./native-chat-dock-joined-card', () => ({
  NativeChatDockStandaloneJoinedCardSlot: () => null
}))

import { NativeChatStructuredDockFooter } from './NativeChatStructuredDockFooter'

afterEach(cleanup)

const footerOf = (agent: string): string => {
  const props = {
    pane: { agent, sessionId: 's1', target: { kind: 'local' } },
    composerShown: false,
    botServerDown: false,
    hostOutage: null
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only these props are read without a composer.
  const all = props as unknown as Parameters<typeof NativeChatStructuredDockFooter>[0]
  return render(<NativeChatStructuredDockFooter {...all} />).container.textContent ?? ''
}

it.each(['pelago-direct', 'antigravity', 'codex'])(
  'shows what waits for the owner right in the chat of an employee on %s',
  (agent) => expect(footerOf(agent)).toContain('sheet of s1')
)

it('leaves a chat whose program asks by itself alone', () => {
  expect(footerOf('claude')).toBe('')
})
