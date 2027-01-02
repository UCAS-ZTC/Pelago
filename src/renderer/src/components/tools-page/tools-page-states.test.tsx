// @vitest-environment happy-dom
// What the page says when something is missing, slow, broken or elsewhere, and the online services on it.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PelagoCompanyToolRow } from '../../../../shared/ztc-bots/pelago-company-tool'

const host = vi.hoisted(() => ({
  rpc: vi.fn(),
  hosts: [{ hostId: 'local', target: { kind: 'local' } }] as unknown[],
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() }
}))
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', async (original) => ({
  ...(await original<object>()),
  callRuntimeRpc: host.rpc
}))
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), host.toast, { dismiss: vi.fn() }) }))
vi.mock('@/lib/bot-hosts', async (original) => ({ ...(await original<object>()), useLiveBotHosts: () => host.hosts }))
vi.mock('@/lib/bot-catalog', async (original) => ({ ...(await original<object>()), useBots: () => [] }))
vi.mock('@/components/pelago-org/pelago-org-client', async (original) => ({
  ...(await original<object>()),
  fetchPelagoOrgState: async () => ({ departments: [] }),
  usePelagoOrgState: () => ({ state: null, refresh: async () => undefined })
}))

import { ConfirmationDialogProvider } from '@/components/dismiss/confirmation/confirmation-dialog'
import { openToolsPage } from '@/components/settings/navigation/open-tools-page'
import { TooltipProvider } from '@/components/ui/tooltip'
import { getProviderRuntimeContextKey } from '@/runtime/hosts/observations/provider-runtime-context'
import { RuntimeRpcCallError } from '@/runtime/rpc/calls/runtime-rpc-result'
import { useAppStore } from '@/store'
import { emitBotsChangedWindowEvent } from '@/lib/bots-changed-window-event'
import { ToolsPage } from './ToolsPage'

const tool = (over: Partial<PelagoCompanyToolRow> = {}): PelagoCompanyToolRow => ({
  id: 't1', kind: 'tool_server', name: 'Orders', where: 'https://orders.example.com/mcp', state: 'works', problem: null, detail: null,
  checkedAt: 1, forWhom: { who: 'everyone' }, addedBy: null, addedAt: 1, registered: 'known', plugin: null, howToUse: null, limited: null,
  asksFirst: true, lastUse: null, recentUses: 0, proposalId: null, changesToolId: null, ...over
})
const server = (id: string, name: string) => ({
  id, name, detail: `https://${name}.example.com/mcp`, transport: 'http', remote: true, agentsOff: [], workspaces: { later: true, on: [], off: [] }, sharedProcess: false
})
const OFFICE = { kind: 'environment', environmentId: 'office' } as const
const before = useAppStore.getState()
let answers: Record<string, () => unknown>

beforeEach(() => {
  answers = {
    'bots.companyTool.list': () => ({ tools: [tool()], unread: [] }),
    'bots.vault.list': () => ({ available: true, protection: { kind: 'os-keychain' }, entries: [] }),
    'mcpServers.list': () => ({ servers: [server('t1', 'orders')], agentFiles: {} }),
    'mcpServers.discover': () => ({ servers: [] }),
    'bots.standing.list': () => ({ permissions: [] })
  }
  host.rpc.mockImplementation(async (_target: unknown, method: string) => {
    const answer = answers[method]
    if (!answer) {
      throw new Error(`No such call in this test: ${method}`)
    }
    return answer()
  })
  useAppStore.setState({
    checkLinearConnection: async () => undefined,
    checkJiraConnection: async () => undefined,
    refreshPreflightStatus: vi.fn(async () => undefined)
  } as never)
  Element.prototype.hasPointerCapture ??= () => false
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  useAppStore.setState(before, true)
  host.hosts = [{ hostId: 'local', target: { kind: 'local' } }]
  vi.clearAllMocks()
})

const show = (props: React.ComponentProps<typeof ToolsPage> = {}): void =>
  void render(
    <TooltipProvider>
      <ConfirmationDialogProvider>
        <ToolsPage {...props} />
      </ConfirmationDialogProvider>
    </TooltipProvider>
  )
const rowKeys = (): (string | undefined)[] =>
  [...document.querySelectorAll<HTMLElement>('[data-tools-row]')].map((row) => row.dataset.toolsRow)
const sent = (method: string): unknown[][] => host.rpc.mock.calls.filter((call) => call[1] === method)
const drawer = (): HTMLElement | null => document.querySelector('[data-tool-drawer]')
const openOrders = async (name = 'Orders'): Promise<HTMLElement> => {
  fireEvent.click(await screen.findByRole('button', { name }))
  return waitFor(() => drawer()!)
}

describe('this computer', () => {
  it('shows places for the rows while they are read, then the one sentence of an empty company', async () => {
    let arrive = (_answer: unknown): void => {}
    answers['bots.companyTool.list'] = () => new Promise((resolve) => (arrive = resolve))
    answers['mcpServers.list'] = () => ({ servers: [], agentFiles: {} })
    show()
    expect(document.querySelector('[aria-busy="true"]')).toBeTruthy()
    await act(async () => arrive({ tools: [], unread: [] }))
    expect(screen.getByText('There are no tools for employees yet.')).toBeTruthy()
    expect(screen.getAllByRole('button', { name: 'Add a tool' })).toHaveLength(1)
    expect(screen.queryByRole('searchbox')).toBeNull()
  })

  it('names a store that could not be read and keeps the others', async () => {
    answers['bots.companyTool.list'] = () => ({ tools: [tool()], unread: ['vault'] })
    show()
    expect((await screen.findByRole('alert')).textContent).toContain('Web services and servers could not be read.')
    expect(rowKeys()).toEqual(['local:tool_server:t1'])
    // With nothing else to show it does not say that there are none.
    answers['bots.companyTool.list'] = () => ({ tools: [], unread: ['tool_servers'] })
    act(() => emitBotsChangedWindowEvent('local', { kinds: ['settings'] }))
    await waitFor(() => expect(rowKeys()).toEqual([]))
    expect(screen.queryByText('There are no tools for employees yet.')).toBeNull()
    expect(screen.queryByRole('table')).toBeNull()
  })

  it('still shows the tool services when the table of the company cannot be read, without guessing', async () => {
    answers['bots.companyTool.list'] = () => {
      throw new RuntimeRpcCallError({ id: 'x', ok: false, error: { code: 'runtime_error', message: 'x' } } as never)
    }
    show()
    await waitFor(() => expect(rowKeys()).toEqual(['local:tool_server:t1']))
    const row = document.querySelector('[data-tools-row]')!
    expect(row.textContent).not.toContain('Changes need approval')
    expect(screen.getByRole('alert').textContent).toContain('The list of tools could not be read.')
  })

  it('does not call a tool broken while the computer has no network', async () => {
    answers['bots.companyTool.list'] = () => ({ tools: [tool({ state: 'fails', problem: 'unreachable' })], unread: [] })
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    show()
    expect(await screen.findByText(/^No internet connection/)).toBeTruthy()
    await waitFor(() => expect(document.querySelector('[data-tool-tone="idle"]')).toBeTruthy())
    expect(document.querySelector('[data-tool-tone="bad"]')).toBeNull()
  })

  it('says when nothing fits the search, and gives the way back and the way to add', async () => {
    show()
    await screen.findByRole('button', { name: 'Orders' })
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'invoices' } })
    expect(screen.getByText('No tool matches “invoices”.')).toBeTruthy()
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'https://maps.example.com/mcp' } })
    fireEvent.click(screen.getAllByRole('button', { name: 'Add a tool' }).at(-1)!)
    const box = await screen.findByLabelText<HTMLTextAreaElement>('Content from the provider')
    expect(box.value).toBe('https://maps.example.com/mcp')
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    fireEvent.click(await screen.findByRole('button', { name: /^Discard/ }))
    await waitFor(() => expect(screen.queryByLabelText('Content from the provider')).toBeNull())
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }))
    expect(screen.getByRole('button', { name: 'Orders' })).toBeTruthy()
  })

  it('opens a very long list at once and brings the rest on a click', async () => {
    answers['bots.companyTool.list'] = () => ({
      tools: Array.from({ length: 130 }, (_, index) => tool({ id: `t${index}`, name: `Tool ${String(index).padStart(3, '0')}` })), unread: []
    })
    show()
    await waitFor(() => expect(rowKeys()).toHaveLength(100))
    fireEvent.click(screen.getByRole('button', { name: 'Show 30 more' }))
    expect(rowKeys()).toHaveLength(130)
  })

  it('reads as cards in a narrow window, each value with the name of its column', async () => {
    show()
    const row = (await screen.findByRole('button', { name: 'Orders' })).closest<HTMLElement>('[role="row"]')!
    expect(row.className).toContain('grid-cols-1')
    for (const label of ['State', 'Used by', 'Approval', 'Last used']) {
      expect(within(row).getByText(label).className).toContain('@[46rem]/tools:sr-only')
    }
  })

  it('asks before changes are lost when another tool is clicked', async () => {
    answers['bots.companyTool.list'] = () => ({ tools: [tool(), tool({ id: 't2', name: 'Maps' })], unread: [] })
    show()
    const orders = await openOrders()
    fireEvent.change(within(orders).getByLabelText('Name'), { target: { value: 'Order desk' } })
    fireEvent.click(screen.getByRole('button', { name: 'Maps', hidden: true }))
    fireEvent.click(await screen.findByRole('button', { name: 'Keep editing' }))
    expect(within(drawer()!).getByLabelText<HTMLInputElement>('Name').value).toBe('Order desk')
    fireEvent.click(screen.getByRole('button', { name: 'Maps', hidden: true }))
    fireEvent.click(await screen.findByRole('button', { name: 'Discard changes' }))
    await waitFor(() => expect(drawer()?.querySelector('h2')?.textContent).toBe('Maps'))
  })

  it('closes the drawer of a tool that is gone, and does not open it for another with its id', async () => {
    show()
    await openOrders()
    answers['bots.companyTool.list'] = () => ({ tools: [], unread: [] })
    answers['mcpServers.list'] = () => ({ servers: [], agentFiles: {} })
    act(() => emitBotsChangedWindowEvent('local', { kinds: ['settings'] }))
    await waitFor(() => expect(drawer()).toBeNull())
    answers['bots.companyTool.list'] = () => ({ tools: [tool({ name: 'Another' })], unread: [] })
    act(() => emitBotsChangedWindowEvent('local', { kinds: ['settings'] }))
    await screen.findByRole('button', { name: 'Another' })
    expect(drawer()).toBeNull()
  })

  it('stands beside the list in a wide window, else over it below the title bar without locking the window', async () => {
    show()
    expect((await openOrders()).dataset.toolDrawer).toBe('over')
    expect(drawer()!.className).toContain('top-11')
    expect(document.body.style.pointerEvents).not.toBe('none')
    cleanup()
    vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {} }))
    show()
    expect((await openOrders()).dataset.toolDrawer).toBe('beside')
    fireEvent.keyDown(drawer()!, { key: 'Escape' })
    await waitFor(() => expect(drawer()).toBeNull())
  })

  it('names the tools of the last test, and nobody who registered it where that is unknown', async () => {
    answers['bots.companyTool.list'] = () => ({
      tools: [tool({ detail: 'find_order, add_note', registered: 'unknown', addedAt: null })], unread: []
    })
    show()
    const shown = await openOrders()
    expect(within(shown).getAllByRole('listitem').map((item) => item.textContent)).toEqual(['find_order', 'add_note'])
    expect(within(shown).queryByRole('switch', { name: 'find_order' })).toBeNull()
    expect(within(shown).getAllByText('Not recorded')).toHaveLength(2)
    expect(within(shown).queryByText('You')).toBeNull()
  })
})

describe('another computer', () => {
  beforeEach(() => {
    host.hosts = [{ hostId: 'local', target: { kind: 'local' } }, { hostId: 'runtime:office', target: OFFICE }]
  })

  it('shows its tool services only, and no call goes to the vault', async () => {
    answers['mcpServers.list'] = () => ({ servers: [server('t7', 'maps')], agentFiles: {} })
    show({ target: OFFICE })
    await waitFor(() => expect(rowKeys()).toEqual(['runtime:office:tool_server:t7']))
    expect(screen.getByText(/^Web services and servers are kept on this computer only/)).toBeTruthy()
    for (const method of ['bots.vault.list', 'bots.companyTool.list']) {
      expect(sent(method)).toEqual([])
    }
    expect(screen.queryByRole('button', { name: 'Key record' })).toBeNull()
    expect(screen.getByRole('combobox', { name: 'Computer' })).toBeTruthy()
    const shown = await openOrders('Maps')
    expect(within(shown).queryByText('Changes need approval')).toBeNull()
  })

  it('without any tool offers those of this computer', async () => {
    host.rpc.mockImplementation(async (target: { kind: string }, method: string) =>
      method === 'mcpServers.list'
        ? { servers: target.kind === 'local' ? [server('t1', 'orders')] : [], agentFiles: {} }
        : method === 'mcpServers.details'
          ? { id: 't1', version: 'v', server: { name: 'orders', url: 'https://orders.example.com/mcp', headers: [] } }
          : method === 'mcpServers.add'
            ? { server: server('t9', 'orders') }
            : { servers: [], count: 0, restartable: 0 }
    )
    show({ target: OFFICE })
    fireEvent.click(await screen.findByRole('button', { name: 'Copy from This computer' }))
    await waitFor(() =>
      expect(sent('mcpServers.add')).toEqual([
        [OFFICE, 'mcpServers.add', { config: expect.objectContaining({ name: 'orders', headers: [] }) }]
      ])
    )
  })
})

it('has no chooser of computers where there is only one', async () => {
  show()
  await screen.findByRole('button', { name: 'Orders' })
  expect(screen.queryByRole('combobox', { name: 'Computer' })).toBeNull()
})

describe('online services', () => {
  const site = (id: string) => ({ id, siteUrl: `https://${id}.atlassian.net`, email: `${id}@acme.dev`, displayName: id, accountId: id })
  const connect = (test = vi.fn(async (_id: string) => ({ ok: true }) as never)) => {
    const contextKey = getProviderRuntimeContextKey(useAppStore.getState().settings)
    const openSettingsTarget = vi.fn()
    useAppStore.setState({
      jiraStatus: { connected: true, viewer: null, sites: [site('one'), site('two')] },
      jiraStatusChecked: true,
      jiraStatusContextKey: contextKey,
      linearStatus: { connected: true, viewer: null, workspaces: [{ id: 'w1', organizationId: 'o', organizationName: 'Acme', displayName: 'Kim', email: null }] },
      linearStatusChecked: true,
      linearStatusContextKey: contextKey,
      testJiraConnection: test,
      testLinearConnection: test,
      openSettingsTarget,
      openSettingsPage: vi.fn()
    } as never)
    return { test, openSettingsTarget }
  }

  it('have one row for each account, no faces, and approval by the rules of the company', async () => {
    const { test } = connect()
    show()
    await waitFor(() => expect(rowKeys()).toEqual(['local:jira:one', 'local:jira:two', 'local:linear:w1', 'local:tool_server:t1']))
    const row = document.querySelector<HTMLElement>('[data-tools-row="local:jira:one"]')!
    expect(row.textContent).toContain('Key stored')
    expect(row.textContent).toContain('By approval rules')
    expect(row.querySelector('img')).toBeNull()
    // Opening tries no key, which would open the keychain.
    expect(test).not.toHaveBeenCalled()
  })

  it('say on a click whether the key works, and keep that while the page is open', async () => {
    const { test } = connect(vi.fn(async (id: string) => (id === 'one' ? { ok: false, error: 'Site is gone' } : { ok: true }) as never))
    show()
    await waitFor(() => expect(rowKeys()).toContain('local:jira:one'))
    const row = (): HTMLElement => document.querySelector<HTMLElement>('[data-tools-row="local:jira:one"]')!
    fireEvent.keyDown(within(row()).getByRole('button', { name: 'More: Jira' }), { key: 'Enter' })
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Test' }))
    await waitFor(() => expect(row().textContent).toContain('Connection failed'))
    expect(test).toHaveBeenCalledWith('one')
    fireEvent.click(within(row()).getByRole('button', { name: 'Jira' }))
    const shown = await waitFor(() => drawer()!)
    expect(within(shown).getByRole('alert').textContent).toContain('Site is gone')
  })

  it('are named when the same service is added in another way', async () => {
    connect()
    show()
    const add = await screen.findByRole('button', { name: 'Add a tool' })
    await waitFor(() => expect(add).toHaveProperty('disabled', false))
    fireEvent.click(add)
    fireEvent.change(await screen.findByLabelText('Content from the provider'), { target: { value: 'https://mcp.linear.app/mcp' } })
    expect(await screen.findByText('Linear is already connected as an online service.')).toBeTruthy()
  })

  it('open their card as it was, with the ways to the task filters and the skill of Linear', async () => {
    const { openSettingsTarget } = connect()
    show()
    fireEvent.click(await screen.findByRole('button', { name: 'Linear' }))
    const shown = await waitFor(() => drawer()!)
    expect(within(shown).getByRole('button', { name: 'Disconnect Acme' })).toBeTruthy()
    expect(within(shown).getByRole('button', { name: 'Add workspace access' })).toBeTruthy()
    fireEvent.click(within(shown).getByRole('button', { name: 'Linear skill' }))
    fireEvent.click(within(shown).getByRole('button', { name: 'Task filters' }))
    expect(openSettingsTarget.mock.calls.map(([target]) => target.pane)).toEqual(['linear', 'tasks'])
  })

  it('are connected from the window for adding, also by a pasted address', async () => {
    show()
    const add = await screen.findByRole('button', { name: 'Add a tool' })
    await waitFor(() => expect(add).toHaveProperty('disabled', false))
    fireEvent.click(add)
    fireEvent.click(await screen.findByRole('button', { name: 'Online service' }))
    const cards = await screen.findByRole('dialog', { name: 'Online service' })
    for (const name of ['GitHub', 'GitLab', 'Bitbucket', 'Azure DevOps', 'Gitea', 'Linear', 'Jira']) {
      expect(within(cards).getByText(name)).toBeTruthy()
    }
    fireEvent.keyDown(cards, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Online service' })).toBeNull())
    fireEvent.click(add)
    fireEvent.change(await screen.findByLabelText('Content from the provider'), { target: { value: 'https://acme.atlassian.net/jira/software' } })
    fireEvent.click(screen.getByRole('button', { name: 'Connect Jira' }))
    const discard = await screen.findByRole('button', { name: /Discard/ }).catch(() => null)
    if (discard) {
      fireEvent.click(discard)
    }
    await waitFor(() => expect(screen.getByDisplayValue('https://acme.atlassian.net')).toBeTruthy())
  })

  it('are not asked on opening, which would start gh and glab, but on a click', async () => {
    show()
    expect(await screen.findByText(/were not checked yet/)).toBeTruthy()
    const { refreshPreflightStatus } = useAppStore.getState()
    expect(refreshPreflightStatus).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Check' }))
    expect(refreshPreflightStatus).toHaveBeenCalledWith({ force: true, wakeWslDistro: true })
  })
})

describe('a link to the page', () => {
  beforeEach(() => {
    Element.prototype.scrollIntoView ??= () => undefined
  })
  const arrive = async (aim: Parameters<typeof openToolsPage>[0], props = {}): Promise<void> => {
    openToolsPage(aim)
    await waitFor(() => expect(useAppStore.getState().ztcSharedHubTab).toBe('tools'))
    show(props)
    await waitFor(() => expect(rowKeys()).toContain('local:tool_server:t1'))
  }

  it('opens the tool it means, also when the list comes later', async () => {
    await arrive({ toolId: 't1' })
    await waitFor(() => expect(drawer()?.querySelector('h2')?.textContent).toBe('Orders'))
  })

  it('shows the list when the tool is gone', async () => {
    await arrive({ toolId: 'gone' })
    await screen.findByRole('button', { name: 'Orders' })
    expect(drawer()).toBeNull()
  })

  it('opens the window for adding', async () => {
    await arrive({ add: true })
    expect(await screen.findByRole('dialog', { name: 'Add a tool' })).toBeTruthy()
  })

  it('opens an online service that is not connected among those that can be', async () => {
    await arrive({ online: 'github' })
    await waitFor(() => expect(document.querySelector('[role="dialog"] #integrations-github')).not.toBeNull())
  })

  it('does not open a tool of another computer on this one', async () => {
    host.hosts = [...host.hosts, { hostId: 'runtime:office', target: OFFICE }]
    openToolsPage({ target: OFFICE, toolId: 't1' })
    await waitFor(() => expect(useAppStore.getState().ztcSharedHubTab).toBe('tools'))
    show()
    await screen.findByRole('button', { name: 'Orders' })
    expect(drawer()).toBeNull()
    cleanup()
    answers['mcpServers.list'] = () => ({ servers: [server('t1', 'maps')], agentFiles: {} })
    show({ target: OFFICE })
    await waitFor(() => expect(drawer()?.querySelector('h2')?.textContent).toBe('Maps'))
  })

  it('says when a tool of another computer could not be asked', async () => {
    answers['mcpServers.list'] = () => ({ servers: [server('t7', 'maps')], agentFiles: {} })
    answers['mcpServers.problems'] = () => ({ problems: {}, answered: [] })
    show({ target: OFFICE })
    fireEvent.keyDown(await screen.findByRole('button', { name: 'More: Maps' }), { key: 'Enter' })
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Test' }))
    await waitFor(() =>
      expect(host.toast.warning).toHaveBeenCalledWith(expect.stringContaining('could not be checked'))
    )
  })
})
