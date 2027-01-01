// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../../../shared/bot-types'
import type { McpServerList } from '@/runtime/mcp-servers/mcp-servers-client'
import type { McpServer } from '../../../../../shared/mcp-servers/mcp-servers'

const mocks = vi.hoisted(() => ({
  readMcpServerList: vi.fn(),
  callBotRpc: vi.fn(),
  changed: vi.fn(),
  openMcpServersSettings: vi.fn()
}))

vi.mock('@/runtime/mcp-servers/mcp-servers-client', () => ({
  readMcpServerList: mocks.readMcpServerList,
  discoverMcpServers: vi.fn(async () => []),
  readMcpServerProblems: vi.fn(async () => ({})),
  cancelMcpServerProblems: vi.fn()
}))

vi.mock('@/lib/bot-hosts', () => ({
  botTarget: () => ({ kind: 'local' }),
  callBotRpc: mocks.callBotRpc
}))

vi.mock('@/components/bots/bot-tools-revision', () => ({
  changed: mocks.changed
}))

vi.mock('../navigation/open-mcp-servers-settings', () => ({
  openMcpServersSettings: mocks.openMcpServersSettings
}))

import { BotHostMcpServersRow } from './BotHostMcpServersRow'

const EMPTY_AGENT_FILES = {
  grok: false,
  cursor: false,
  droid: false,
  antigravity: false
}

function makeServer(overrides: Partial<McpServer> & { id: string; name: string }): McpServer {
  return {
    detail: `https://mcp.example.test/${overrides.name}`,
    transport: 'http',
    remote: true,
    agentsOff: [],
    workspaces: { later: true, on: [], off: [] },
    sharedProcess: false,
    ...overrides
  }
}

const testBot = {
  id: 'bot-1',
  name: 'Alice',
  agent: 'pelago-direct',
  hostId: 'local',
  disabledHostMcpIds: []
} as unknown as Bot

function makeList(servers: McpServer[]): McpServerList {
  return {
    servers,
    agentFiles: EMPTY_AGENT_FILES
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.callBotRpc.mockResolvedValue({})
})

afterEach(() => {
  cleanup()
})

describe('BotHostMcpServersRow', () => {
  it('reads the host MCP server list only once per mount and keeps workspace-scoped servers inherited', async () => {
    const workspaceOnly = makeServer({
      id: 'srv-ws',
      name: 'workspace-tool',
      workspaces: { later: false, on: ['repo-1'], off: [] }
    })
    mocks.readMcpServerList.mockResolvedValue(makeList([workspaceOnly]))

    render(
      <BotHostMcpServersRow
        bot={testBot}
        enabled
        hostShared={[{ id: 'srv-ws', name: 'workspace-tool', detail: workspaceOnly.detail }]}
      />
    )

    await screen.findByText('Workspace tool')
    // Parent and child must share one list read rather than firing two duplicate RPCs.
    expect(mocks.readMcpServerList).toHaveBeenCalledTimes(1)
  })

  it('hides host servers restricted to other employees or departments and explains why none apply', async () => {
    const restrictedServer = makeServer({
      id: 'srv-secret',
      name: 'finance-only',
      forWhom: { who: 'employees', employeeIds: ['bot-other'] }
    } as Partial<McpServer> & { id: string; name: string })
    mocks.readMcpServerList.mockResolvedValue(makeList([restrictedServer]))

    render(<BotHostMcpServersRow bot={testBot} enabled hostShared={[]} />)

    await screen.findByText('Limited to other teams or employees')
    expect(screen.queryByText('Finance only')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Show shared MCP servers' })).toBeNull()
  })

  it('keeps both server switches independently disabled during concurrent toggles until each RPC finishes', async () => {
    const s1 = makeServer({ id: 'srv-1', name: 'alpha-tool' })
    const s2 = makeServer({ id: 'srv-2', name: 'beta-tool' })
    mocks.readMcpServerList.mockResolvedValue(makeList([s1, s2]))

    let resolveFirst: (() => void) | null = null
    let resolveSecond: (() => void) | null = null
    mocks.callBotRpc.mockImplementation(
      (_bot: unknown, _method: string, params: { serverId?: string }) =>
        new Promise<void>((resolve) => {
          if (params.serverId === 'srv-1') {
            resolveFirst = resolve
          } else if (params.serverId === 'srv-2') {
            resolveSecond = resolve
          } else {
            resolve()
          }
        })
    )

    render(
      <BotHostMcpServersRow
        bot={testBot}
        enabled
        hostShared={[
          { id: 'srv-1', name: 'alpha-tool', detail: s1.detail },
          { id: 'srv-2', name: 'beta-tool', detail: s2.detail }
        ]}
      />
    )

    await screen.findByText('Alpha tool, Beta tool')
    fireEvent.click(screen.getByRole('button', { name: 'Show shared MCP servers' }))

    const alphaSwitch = screen.getByRole('switch', { name: 'Alpha tool' }) as HTMLButtonElement
    const betaSwitch = screen.getByRole('switch', { name: 'Beta tool' }) as HTMLButtonElement

    fireEvent.click(alphaSwitch)
    fireEvent.click(betaSwitch)

    expect(alphaSwitch.disabled).toBe(true)
    expect(betaSwitch.disabled).toBe(true)

    resolveSecond!()
    await waitFor(() => expect(betaSwitch.disabled).toBe(false))
    expect(alphaSwitch.disabled).toBe(true)

    resolveFirst!()
    await waitFor(() => expect(alphaSwitch.disabled).toBe(false))
  })
})
