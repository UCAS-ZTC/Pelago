// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { McpServersPane } from './McpServersPane'

vi.mock('./use-mcp-servers', () => ({
  useStableMcpTarget: (target: unknown) => target,
  useMcpServers: () => ({
    list: { servers: [] },
    discovered: [],
    problems: new Map(),
    error: null,
    refreshing: false,
    checkingProblems: false,
    refresh: vi.fn()
  })
}))
vi.mock('./mcp-server-agents', () => ({ useMcpServerAgents: () => [] }))
vi.mock('./use-mcp-host-workspaces', () => ({ useMcpHostWorkspaces: () => [] }))
vi.mock('@/components/dismiss/confirmation/confirmation-dialog-context', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  useConfirmationDialog: () => async () => true
}))
vi.mock('./McpServersAddDialog', () => ({
  McpServersAddDialog: ({ open }: { open: boolean }) => (open ? <p>the catalog</p> : null)
}))
vi.mock('./McpServerSignInDialog', () => ({ McpServerSignInDialog: () => null }))
vi.mock('@/components/pelago-org/pelago-org-client', () => ({
  fetchPelagoOrgState: async () => ({ departments: [] })
}))
vi.mock('@/lib/bot-catalog', () => ({
  useBots: () => [],
  openBotHomeTab: vi.fn(),
  sendBotChatMessage: vi.fn()
}))
vi.mock('@/runtime/mcp-servers/mcp-servers-client', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  readMcpServerList: async () => ({ servers: [] })
}))

afterEach(cleanup)

it('opens the box to paste into on this computer, with the catalog one step away', () => {
  render(<McpServersPane target={{ kind: 'local' }} hostName="This computer" onOpenServer={vi.fn()} />)
  fireEvent.click(screen.getByRole('button', { name: 'Add tool' }))
  expect(screen.getByLabelText('Paste what you were given, just as it is')).toBeTruthy()
  expect(screen.queryByText('the catalog')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Fill in something else' }))
  expect(screen.getByText('the catalog')).toBeTruthy()
})

it('keeps the catalog for another computer, whose vault is not here', () => {
  render(
    <McpServersPane
      target={{ kind: 'environment', environmentId: 'office' }}
      hostName="Office"
      onOpenServer={vi.fn()}
    />
  )
  fireEvent.click(screen.getByRole('button', { name: 'Add tool' }))
  expect(screen.getByText('the catalog')).toBeTruthy()
})
