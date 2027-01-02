// @vitest-environment happy-dom
// After the yes, the chat shows where the tool stands, from the same list as the table.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { emitBotsChangedWindowEvent } from '@/lib/bots-changed-window-event'
import type { PelagoCompanyToolRow } from '../../../../shared/ztc-bots/pelago-company-tool'
import { sensitiveReadProposal } from './pelago-approval-fixture'

const mocks = vi.hoisted(() => ({
  pending: [] as unknown[],
  rows: [] as unknown[],
  openPage: vi.fn(),
  rpc: vi.fn()
}))
vi.mock('./pelago-org-client', () => ({
  usePelagoOrgState: () => ({
    state: { pendingProposals: mocks.pending, managerApprovals: [], tree: [], delegations: [] },
    refresh: async () => undefined
  }),
  decidePelagoProposal: vi.fn(async () => ({}))
}))
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({ callRuntimeRpc: mocks.rpc }))
vi.mock('@/store', () => ({
  useAppStore: { getState: () => ({ openZtcDashboardPage: mocks.openPage }) }
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

import { PelagoChatApprovals } from './PelagoChatApprovals'
import { resetAskedToolsForTests } from './PelagoAnsweredTools'

const sheet = sensitiveReadProposal({
  proposalId: 'P-1',
  action: 'company_tool.save',
  createdAt: 1_000,
  payloadJson: JSON.stringify({
    kind: 'company_tool',
    draft: {
      kind: 'computer', name: 'Agent box', forWhom: { who: 'everyone' }, host: '203.0.113.7', port: 22,
      user: 'agent', signIn: 'password', use: 'ask', secretRef: 'k3f9a2b7'
    },
    forWhomNames: [], secretGoesTo: '203.0.113.7', unknownHost: false, command: null, changes: null,
    sessionId: 'chat-1'
  })
})
const row = (over: Partial<PelagoCompanyToolRow>): PelagoCompanyToolRow => ({
  id: 'v_1', kind: 'computer', name: 'Agent box', where: 'agent@203.0.113.7', state: 'trying',
  problem: null, detail: null, checkedAt: null, forWhom: { who: 'everyone' },
  addedBy: { botId: 'bot-7', name: 'Ops Lead' }, addedAt: 2_000, asksFirst: true, lastUse: null,
  recentUses: 0, proposalId: null, changesToolId: null, registered: 'known', plugin: null, howToUse: null, limited: null, ...over
})
const chat = <PelagoChatApprovals sessionId="chat-1" target={{ kind: 'local' }} />
const changed = (): void => act(() => emitBotsChangedWindowEvent('local', { kinds: ['settings'] }))

afterEach(() => {
  cleanup()
  resetAskedToolsForTests()
  vi.clearAllMocks()
})

it('follows the tool from the yes to working or to what is wrong', async () => {
  mocks.rpc.mockImplementation(async () => ({ tools: mocks.rows }))
  mocks.pending = [sheet]
  const view = render(chat)
  expect(screen.getByRole('button', { name: 'Agree and try it once' })).toBeTruthy()
  expect(mocks.rpc).not.toHaveBeenCalled()

  mocks.pending = []
  mocks.rows = [row({})]
  view.rerender(<PelagoChatApprovals key="again" sessionId="chat-1" target={{ kind: 'local' }} />)
  await screen.findByText('Being tried')
  mocks.rows = [row({ state: 'fails', problem: 'unreachable' })]
  changed()
  await screen.findByText(/It cannot be reached/)
  mocks.rows = [row({ state: 'works' })]
  changed()
  await screen.findByText('Works')
  fireEvent.click(screen.getByRole('button', { name: 'See the table of tools' }))
  expect(mocks.openPage).toHaveBeenCalledWith('shared', { sharedTab: 'tools' })
  fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
  expect(view.container.querySelector('[data-pelago-answered-tool]')).toBeNull()
})

it('says nothing about a tool that was refused, or one that was there before', async () => {
  mocks.rpc.mockImplementation(async () => ({ tools: mocks.rows }))
  mocks.pending = [sheet]
  const view = render(chat)
  mocks.pending = []
  mocks.rows = [row({ addedAt: 500 })]
  view.rerender(<PelagoChatApprovals key="again" sessionId="chat-1" target={{ kind: 'local' }} />)
  await waitFor(() => expect(mocks.rpc).toHaveBeenCalled())
  await act(async () => undefined)
  expect(view.container.querySelector('[data-pelago-answered-tool]')).toBeNull()
})
