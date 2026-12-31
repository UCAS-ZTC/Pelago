// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { translateZh as t } from '@/i18n/catalog-translate.test-fixture'

const rpc = vi.hoisted(() => ({ call: vi.fn() }))
vi.mock('@/i18n/use-translate', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  useTranslate: () => t
}))
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  callRuntimeRpc: (_target: unknown, method: string, params: unknown) => rpc.call(method, params)
}))
vi.mock('./McpServerLaunchGroup', () => ({
  McpServerLaunchGroup: ({ onSaved }: { onSaved: (server: { name: string }) => void }) => (
    <button type="button" onClick={() => onSaved({ name: 'shop' })}>save</button>
  )
}))
vi.mock('./McpServerWorkspacesGroup', () => ({ McpServerWorkspacesGroup: () => null }))
vi.mock('./McpServerAgentsGroup', () => ({ McpServerAgentsGroup: () => null }))
vi.mock('./use-mcp-host-workspaces', () => ({
  useMcpHostWorkspaces: () => [],
  useMcpHostWorkspacesCatalog: () => ({ loading: false, retrying: false, canRetry: false, retry: () => {} })
}))
vi.mock('./mcp-server-agents', () => ({ useMcpHostPlatform: () => 'win32', useMcpServerAgents: () => [] }))
vi.mock('@/components/dismiss/confirmation/confirmation-dialog-context', () => ({ useConfirmationDialog: () => vi.fn() }))
vi.mock('./McpServerSignInDialog', () => ({ McpServerSignInDialog: () => null }))

import { McpServerPage } from './McpServerPage'

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

function open(answer: unknown) {
  const server = {
    id: 'tool-shop-1', name: 'shop', detail: 'node shop.cjs', transport: 'command', agentsOff: [],
    workspaces: { later: true, on: [], off: [] }, sharedProcess: false
  }
  rpc.call.mockImplementation(async (method: string) =>
    method === 'mcpServers.list' ? { servers: [server], agentFiles: {} } : method === 'mcpServers.problems' ? answer : {}
  )
  render(<McpServerPage target={{ kind: 'local' }} hostName="PC" serverId="tool-shop-1" onTitle={() => {}} onBack={() => {}} />)
}
const press = async () => fireEvent.click(await screen.findByRole('button', { name: '检查连接' }))
const checks = () => rpc.call.mock.calls.filter(([method]) => method === 'mcpServers.problems').map(([, params]) => params)

it('says that it is connected only when the tool answered', async () => {
  open({ problems: {}, answered: ['tool-shop-1'] })
  expect(await screen.findByText('尚未检查')).toBeTruthy()
  await press()
  expect(await screen.findByText('连接已验证')).toBeTruthy()
  expect(checks()).toEqual([{ ids: ['tool-shop-1'], ask: true, requestId: expect.any(String) }])
})

it.each([{ problems: {} }, { problems: {}, answered: [] }, { problems: { 'tool-shop-1': { kind: 'unconfirmed' } } }])(
  'says that nothing could be checked when nobody asked the tool: %j',
  async (answer) => {
    open(answer)
    await press()
    expect(await screen.findByText('这次没能检查，不知道它能不能用。')).toBeTruthy()
    expect(screen.queryByText('连接已验证')).toBeNull()
  }
)

it.each([
  [{ kind: 'failed', why: 'does_not_start', detail: 'Error: no licence' }, '启动不了。 no licence'],
  [{ kind: 'failed', why: 'network_blocked' }, '它的地址在本机或内网里。 在它的设置里打开「允许访问局域网或内网地址」并保存。'],
  [{ kind: 'failed', why: 'secret_missing' }, '还没有密码或密钥。 填一次就好。']
])('gives the reason of the table: %j', async (problem, words) => {
  open({ problems: { 'tool-shop-1': problem } })
  await press()
  expect(await screen.findByText(words)).toBeTruthy()
})

it('checks again after a change was saved, so that the old reason does not stay', async () => {
  open({ problems: { 'tool-shop-1': { kind: 'failed', why: 'network_blocked' } } })
  await press()
  await screen.findByText(/允许访问局域网/)
  open({ problems: {}, answered: ['tool-shop-1'] })
  fireEvent.click(screen.getAllByText('save')[0]!)
  await waitFor(() => expect(checks()).toHaveLength(2))
})
