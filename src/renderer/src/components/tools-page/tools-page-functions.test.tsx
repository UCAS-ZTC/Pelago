// @vitest-environment happy-dom
// Every function the old pages for tools had, at its new place: one test for each line of the plan. The page talks to
// the real calls of the host, over a real vault file and a real list file.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PelagoCredentialVaultStore } from '../../../../main/bots/pelago-vault/pelago-credential-vault-store'

const host = vi.hoisted(() => ({
  answer: (async () => ({})) as (method: string, params: Record<string, unknown>) => Promise<unknown>,
  store: null as unknown,
  listFolder: '',
  proposals: [] as unknown[],
  decide: vi.fn(async (_input: unknown) => ({})),
  openHome: vi.fn(async (_bot: unknown, _options: unknown) => true),
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() }
}))
const staff = vi.hoisted(() => ({ employees: [] as unknown[] }))
vi.mock('../../../../main/bots/pelago-vault/pelago-credential-vault-store', async (original) => ({
  ...(await original<object>()),
  getHostPelagoCredentialVaultStore: () => host.store as PelagoCredentialVaultStore,
  collectAllPelagoCredentialVaultSecrets: () => (host.store as PelagoCredentialVaultStore).listAllSecretValues()
}))
vi.mock('../../../../main/mcp-servers/mcp-host-list-folder', () => ({ mcpHostListFolder: () => host.listFolder }))
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', async (original) => ({
  ...(await original<object>()),
  callRuntimeRpc: (_target: unknown, method: string, params: Record<string, unknown>) => host.answer(method, params)
}))
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), host.toast, { dismiss: vi.fn() }) }))
vi.mock('@/components/pelago-org/pelago-org-client', async (original) => ({
  ...(await original<object>()),
  fetchPelagoOrgState: async () => ({ departments: (await import('./tools-page.test-fixture')).departments }),
  usePelagoOrgState: () => ({ state: { pendingProposals: host.proposals, delegations: [] }, refresh: async () => undefined }),
  decidePelagoProposal: host.decide
}))
vi.mock('@/lib/bot-catalog', async (original) => ({
  ...(await original<object>()),
  useBots: () => staff.employees,
  openBotHomeTab: host.openHome
}))
vi.mock('@/lib/agent-session/launch/inventory/useDetectedAgents', () => ({
  useDetectedAgents: () => ({ detectedIds: ['codex', 'grok'], isLoading: false })
}))

import { ConfirmationDialogProvider } from '@/components/dismiss/confirmation/confirmation-dialog'
import { consumePelagoOrgStandingNavigation, usePendingPelagoOrgStandingNavigation } from '@/components/pelago-org/pelago-org-rail-navigation'
import { TooltipProvider } from '@/components/ui/tooltip'
import { emitBotsChangedWindowEvent } from '@/lib/bots-changed-window-event'
import { useAppStore } from '@/store'
import { commitBotToolOAuth, newBotToolCredentialId, readBotToolOAuth } from '../../../../main/bots/bot-tool-credentials'
import { computerDraft, fakeKey, toolServerDraft, webDraft } from '../../../../main/bots/pelago-company-tools/pelago-company-tool.test-fixture'
import { storeCompanyTool } from '../../../../main/bots/pelago-company-tools/pelago-company-tool-save'
import { noteToolResult, companyToolStates } from '../../../../main/bots/pelago-company-tools/pelago-company-tool-state'
import { changeHostEntries, readHostEntries } from '../../../../main/mcp-servers/mcp-host-list'
import type { PelagoCompanyToolDraft, PelagoCompanyToolProblem } from '../../../../shared/ztc-bots/pelago-company-tool'
import { EMPLOYEES, openToolsHost, type ToolsHost } from './tools-page.test-fixture'
import { ToolsPage } from './ToolsPage'

let tools: ToolsHost
const before = useAppStore.getState()
const checkLinear = vi.fn(async () => undefined)
const checkJira = vi.fn(async () => undefined)
const checkCode = vi.fn(async () => undefined)
const openPage = vi.fn()

beforeEach(async () => {
  tools = await openToolsHost()
  host.answer = tools.answer
  host.store = tools.bench.store
  host.listFolder = tools.bench.listFolder
  host.proposals = []
  staff.employees = [...EMPLOYEES]
  // As the host does it at its start: what a test found out reaches the windows.
  companyToolStates().onChange(() => emitBotsChangedWindowEvent('local', { kinds: ['settings'] }))
  useAppStore.setState({
    settings: { ...before.settings, pelagoEnabledExternalAgents: ['codex', 'grok'] },
    checkLinearConnection: checkLinear,
    checkJiraConnection: checkJira,
    refreshPreflightStatus: checkCode,
    openZtcDashboardPage: openPage
  } as never)
  Element.prototype.scrollIntoView ??= () => undefined
  Element.prototype.hasPointerCapture ??= () => false
})
afterEach(async () => {
  cleanup()
  useAppStore.setState(before, true)
  await companyToolStates().flush().catch(() => undefined)
  await tools.close()
  vi.clearAllMocks()
})

const save = async (draft: PelagoCompanyToolDraft): Promise<string> =>
  (await storeCompanyTool(draft, tools.bench.context)).id
const saveExa = async (over: Record<string, unknown> = {}): Promise<string> =>
  save(webDraft({ secretRef: await tools.bench.keep(fakeKey()), withoutAsking: false, ...over }))
const saveServer = async (over: Record<string, unknown> = {}): Promise<string> =>
  save(computerDraft({ secretRef: await tools.bench.keep(fakeKey(), [], 'password'), ...over }))
/** A tool service that answers. */
const saveOrders = async (over: Record<string, unknown> = {}): Promise<string> => {
  const code = await tools.bench.keep(fakeKey(), ['127.0.0.1'])
  return save(
    toolServerDraft({ by: 'url', url: tools.address, headers: { Authorization: `Bearer ${code}` } }, { name: 'Orders', ...over })
  )
}
const fails = (kind: PelagoCompanyToolDraft['kind'], id: string, problem: PelagoCompanyToolProblem, detail?: string): void =>
  noteToolResult({ kind, id }, { ok: false, problem, ...(detail ? { detail } : {}) })
const listed = async (id: string) => (await readHostEntries(tools.bench.listFolder)).entries.find((entry) => entry.id === id)

const show = (node = <ToolsPage bots={EMPLOYEES} />): void =>
  void render(
    <TooltipProvider>
      <ConfirmationDialogProvider>{node}</ConfirmationDialogProvider>
    </TooltipProvider>
  )
const row = async (name: string): Promise<HTMLElement> => {
  const button = await screen.findByRole('button', { name })
  const found = button.closest<HTMLElement>('[data-tools-row]')
  expect(found).toBeTruthy()
  return found!
}
const open = async (name: string): Promise<HTMLElement> => {
  const line = await row(name)
  fireEvent.click(within(line).getByRole('button', { name }))
  return waitFor(() => {
    const drawer = document.querySelector<HTMLElement>('[data-tool-drawer]')
    expect(drawer?.querySelector('h2')?.textContent).toBe(name)
    return drawer!
  })
}
const press = (inside: HTMLElement, name: string | RegExp): void =>
  void fireEvent.click(within(inside).getByRole('button', { name }))
const advanced = async (drawer: HTMLElement): Promise<void> => {
  press(drawer, 'Advanced')
  await act(async () => undefined)
}
const menu = async (name: string, item: string): Promise<void> => {
  fireEvent.keyDown(within(await row(name)).getByRole('button', { name: `More: ${name}` }), { key: 'Enter' })
  fireEvent.click(await screen.findByRole('menuitem', { name: item }))
}
const choose = async (label: string, option: string): Promise<void> => {
  fireEvent.keyDown(screen.getByRole('combobox', { name: label }), { key: 'Enter' })
  fireEvent.click(await screen.findByRole('option', { name: option }))
}

describe('"Tools and keys"', () => {
  it('shows the state with one thing to do in the row, and the cause with advice in the drawer', async () => {
    fails('web_service', await saveExa(), 'unreachable')
    show()
    const line = await row('Exa search')
    expect(line.textContent).toContain('Not reachable')
    expect(within(line).getByRole('button', { name: 'Retry: Exa search' })).toBeTruthy()
    const drawer = await open('Exa search')
    expect(within(drawer).getByRole('alert').textContent).toContain('It cannot be reached.Check the address and your internet connection.')
  })

  it('opens the sheet of the chat for a request that waits', async () => {
    const draft = computerDraft({ name: 'Agent box', secretRef: 'k3f9a2b7', use: 'ask' })
    const payloadJson = JSON.stringify({
      kind: 'company_tool', draft, forWhomNames: [], secretGoesTo: '203.0.113.7', unknownHost: false, command: null, changes: null, sessionId: 'c'
    })
    const { proposalId } = tools.org.createProposal({
      actorBotId: 'bot-2', actorBotName: 'Emil', action: 'company_tool.save', targetId: 'x', summary: '', payloadJson
    })
    host.proposals = [
      { proposalId, actorBotId: 'bot-2', actorBotName: 'Emil', delegationId: null, action: 'company_tool.save', targetId: 'x', summary: '', reason: null, payloadJson, status: 'pending', decisionNote: null, createdAt: 1 }
    ]
    show()
    const line = await row('Agent box')
    expect(line.textContent).toContain('Waiting for your yes')
    press(line, 'Look and confirm: Agent box')
    expect((await screen.findByRole('dialog')).textContent).toContain('Is sent to 203.0.113.7 only')
  })

  it('leads from a refused key, a missing sign-in and another server to what helps', async () => {
    const exa = await saveExa()
    const box = await saveServer()
    const orders = await saveOrders()
    fails('web_service', exa, 'secret_refused')
    fails('computer', box, 'identity_changed')
    fails('tool_server', orders, 'sign_in_needed')
    tools.outside.set('mcpServers.signIn.start', () => new Promise(() => undefined))
    show()
    press(await row('Orders'), 'Sign in: Orders')
    await waitFor(() => expect(tools.sent('mcpServers.signIn.start')).toEqual([expect.objectContaining({ id: orders })]))
    fireEvent.keyDown(document.body, { key: 'Escape' })
    press(await row('Build server'), 'Trust again: Build server')
    await waitFor(() => expect(tools.sent('bots.vault.upsert')[0]).toMatchObject({ id: box, computer: { hostKey: null } }))
    press(await row('Exa search'), 'Enter key: Exa search')
    expect(await screen.findByRole('dialog', { name: 'Edit Account or Key' })).toBeTruthy()
  })

  it('switches approval in the drawer for all three kinds, and says what it means for each', async () => {
    await saveExa()
    await saveServer({ use: 'ask' })
    const orders = await saveOrders()
    show()
    const cases = [
      ['Exa search', 'Sending to this address is approved first.'],
      ['Build server', 'Changes are approved once for each matter.'],
      ['Orders', 'Every use except reading is approved first.']
    ] as const
    for (const [name, meaning] of cases) {
      expect((await row(name)).textContent).toContain('Changes need approval')
      const drawer = await open(name)
      const toggle = within(drawer).getByRole('switch', { name: 'Changes need approval' })
      expect(drawer.textContent).toContain(meaning)
      fireEvent.click(toggle)
      await waitFor(async () => expect((await row(name)).textContent).toContain('No approval needed'), { timeout: 5_000 })
    }
    expect(tools.org.listStandingPermissions()).toEqual([expect.objectContaining({ serverId: orders, toolName: null })])
    const { entries } = await tools.bench.store.listEntries()
    expect(entries.find(({ label }) => label === 'Build server')?.computer?.use).toBe('free')
    expect(entries.find(({ label }) => label === 'Exa search')?.standingCalls).toHaveLength(1)
  })

  it('has no switch where an address is only read', async () => {
    await saveExa({ method: 'GET' })
    show()
    const drawer = await open('Exa search')
    expect(within(drawer).queryByRole('switch')).toBeNull()
    expect(drawer.textContent).toContain('This address is only read, which needs no approval.')
  })

  it('tests, changes and deletes; deleting says who used it last', async () => {
    const id = await saveOrders()
    noteToolResult({ kind: 'tool_server', id }, { ok: true, use: { botId: 'bot-1', name: 'Nora' } })
    show()
    await menu('Orders', 'Test')
    await waitFor(() => expect(tools.sent('bots.companyTool.try')).toEqual([{ id, kind: 'tool_server' }]))
    const drawer = await open('Orders')
    await waitFor(() => expect(within(drawer).getByText('find_order')).toBeTruthy(), { timeout: 5_000 })
    fireEvent.change(within(drawer).getByLabelText('Name'), { target: { value: 'Order desk' } })
    fireEvent.click(within(drawer).getByRole('radio', { name: 'Departments' }))
    fireEvent.click(within(drawer).getByRole('checkbox', { name: 'Sales' }))
    press(drawer, 'Save')
    expect(await row('Order desk')).toBeTruthy()
    expect((await listed(id))?.extras).toMatchObject({ title: 'Order desk', forWhom: { who: 'departments', departmentIds: ['dept-b'] } })
    await menu('Order desk', 'Delete')
    const question = await screen.findByRole('alertdialog').catch(() => screen.getByRole('dialog', { name: 'Delete Order desk?' }))
    expect(question.textContent).toContain('last by Nora')
    expect(question.textContent).toContain('Chats that run keep it until their next start.')
    expect(await listed(id)).toBeDefined()
    press(question, 'Delete')
    await waitFor(async () => expect(await listed(id)).toBeUndefined())
    await waitFor(() => expect(document.querySelector('[data-tool-drawer]')).toBeNull())
  })

  it('keeps the last answer, the reference and the key itself under "Advanced"', async () => {
    const id = await saveExa()
    fails('web_service', id, 'other', 'HTTP 503')
    show()
    const drawer = await open('Exa search')
    expect(within(drawer).queryByText('HTTP 503')).toBeNull()
    await advanced(drawer)
    expect(within(drawer).getByText('HTTP 503')).toBeTruthy()
    expect(within(drawer).getByText(`\${vault:${id}}`)).toBeTruthy()
    expect(within(drawer).getByText('api.exa.ai')).toBeTruthy()
    const secret = await tools.bench.secretOf(id)
    expect(document.body.innerHTML).not.toContain(secret)
    press(drawer, 'Reveal (15s)')
    await waitFor(() => expect(within(drawer).getByText(secret!, { exact: false })).toBeTruthy())
  })

  it('hands over to the assistant, without any text and with what was pasted', async () => {
    show()
    await waitFor(() => expect(screen.getAllByRole('button', { name: 'Add a tool' })[0]).toHaveProperty('disabled', false))
    fireEvent.click(screen.getAllByRole('button', { name: 'Add a tool' })[0]!)
    fireEvent.click(await screen.findByRole('button', { name: /^Leave it to / }))
    await waitFor(() => expect(host.openHome).toHaveBeenCalledWith(expect.anything(), { hint: expect.stringContaining('register it') }))
  })

  it('adds by pasting, and by the long form with its presets', async () => {
    show()
    await waitFor(() => expect(screen.getAllByRole('button', { name: 'Add a tool' })[0]).toHaveProperty('disabled', false))
    fireEvent.click(screen.getAllByRole('button', { name: 'Add a tool' })[0]!)
    const key = fakeKey()
    fireEvent.change(await screen.findByLabelText('Content from the provider'), { target: { value: `Orders\n${tools.address}\nkey: ${key}` } })
    expect(screen.getByLabelText<HTMLTextAreaElement>('Content from the provider').value).not.toContain(key)
    fireEvent.click(screen.getByRole('button', { name: 'Save and try once' }))
    await screen.findByText('Saved, and it works. Employees can use it from now on.', undefined, { timeout: 10_000 })
    fireEvent.click(screen.getByRole('button', { name: 'Done' }))
    expect((await row('Orders')).textContent).toContain('Works')
    expect(tools.bench.listText()).not.toContain(key)
    fireEvent.click(screen.getByRole('button', { name: 'Add a tool' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Web service' }))
    const form = await screen.findByRole('dialog', { name: 'Add Account or Key' })
    expect(within(form).getByRole('button', { name: /GitHub API/ })).toBeTruthy()
  }, 20_000)

  it('keeps stored logins behind their own filter, with search, category, account and note', async () => {
    const login = { category: 'email' as const, serviceName: 'Mail', loginIdentifier: 'ops@example.com', secretValue: fakeKey() }
    await tools.bench.store.upsertEntry({ label: 'Mailbox', ...login, notesNonSecret: 'Ask Kim first' })
    await tools.bench.store.upsertEntry({ label: 'Forum', ...login, category: 'social_media' })
    await saveExa()
    show()
    await row('Exa search')
    expect(screen.queryByRole('button', { name: 'Mailbox' })).toBeNull()
    await choose('Kind of tool', 'Stored logins only')
    expect(await row('Mailbox')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Exa search' })).toBeNull()
    await choose('Kind of account', 'Social & Media')
    expect(screen.queryByRole('button', { name: 'Mailbox' })).toBeNull()
    await choose('Kind of account', 'All')
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'kim' } })
    expect(screen.queryByRole('button', { name: 'Forum' })).toBeNull()
    const drawer = await open('Mailbox')
    expect(within(drawer).getByText('Ask Kim first')).toBeTruthy()
    expect(within(drawer).getByTitle('Copy account / client ID').textContent).toContain('ops@example.com')
    press(drawer, 'Delete Mailbox')
    press(drawer, 'Delete')
    await waitFor(async () => expect((await tools.bench.store.listEntries()).entries.map(({ label }) => label)).toEqual(expect.not.arrayContaining(['Mailbox'])))
  })

  it('has the record of the keys and the permissions granted in the bar', async () => {
    await saveExa()
    function Pending(): React.JSX.Element {
      const pending = usePendingPelagoOrgStandingNavigation()
      return <output>{pending ? `asked ${pending.nonce}` : 'none'}</output>
    }
    show(
      <>
        <Pending />
        <ToolsPage bots={EMPLOYEES} />
      </>
    )
    await row('Exa search')
    fireEvent.click(screen.getByRole('button', { name: 'Permissions granted' }))
    expect(openPage).toHaveBeenCalledWith('shared', { sharedTab: 'approvals' })
    const asked = screen.getByText(/^asked /).textContent!
    act(() => consumePelagoOrgStandingNavigation(Number(asked.split(' ')[1])))
    fireEvent.click(screen.getByRole('button', { name: 'Key record' }))
    const record = await screen.findByRole('dialog', { name: 'Key record' })
    await waitFor(() => expect(record.textContent).toContain('Exa search'))
  })

  it('says that the system keeps the key, and closes the way in when it does not', async () => {
    await saveExa()
    show()
    expect((await open('Exa search')).textContent).toContain('Stored encrypted by the system')
    cleanup()
    const { _resetSecretStoreForTests, setSecretStore } = await import('../../../../shared/secure-storage/secret-store')
    _resetSecretStoreForTests()
    setSecretStore({
      isEncryptionAvailable: () => false, mockKeychain: () => false, describeProtectionGap: () => null,
      describeSealing: () => null, encryptString: () => Buffer.alloc(0), decryptString: () => ''
    } as never)
    show()
    expect((await screen.findByRole('alert')).textContent).toContain('Vault locked')
    expect(screen.getAllByRole('button', { name: 'Add a tool' }).every((button) => (button as HTMLButtonElement).disabled)).toBe(true)
    expect(screen.getByRole('button', { name: 'Key record' })).toHaveProperty('disabled', true)
  })
})

describe('"Connected Tools"', () => {
  it('asks nobody on opening, and everybody on the click that says so', async () => {
    await saveOrders()
    show()
    await row('Orders')
    expect(tools.sent('mcpServers.problems')).toEqual([])
    expect(tools.sent('bots.companyTool.try')).toEqual([])
    expect(checkCode).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Check the connections' }))
    await waitFor(() => expect(tools.sent('mcpServers.problems')).toHaveLength(1))
    expect(checkCode).toHaveBeenCalledTimes(1)
    await waitFor(async () => expect((await row('Orders')).textContent).toContain('Works'), { timeout: 5_000 })
  })

  it('has the catalog with search and categories, and the form for a service of one’s own', async () => {
    show()
    await waitFor(() => expect(screen.getAllByRole('button', { name: 'Add a tool' })[0]).toHaveProperty('disabled', false))
    fireEvent.click(screen.getAllByRole('button', { name: 'Add a tool' })[0]!)
    fireEvent.click(await screen.findByRole('button', { name: 'Tool server' }))
    const catalog = await screen.findByRole('dialog', { name: 'Add a tool (MCP)' })
    expect(within(catalog).getByRole('textbox', { name: 'Search tools' })).toBeTruthy()
    expect(within(catalog).getByText('Notion')).toBeTruthy()
    press(catalog, 'Custom tool')
    expect(await screen.findByRole('dialog')).toBeTruthy()
    await waitFor(() => expect(screen.getAllByRole('textbox').length).toBeGreaterThan(0))
  })

  it('changes address, header and private network, and says when it was changed elsewhere', async () => {
    const id = await saveOrders()
    show()
    const drawer = await open('Orders')
    press(drawer, 'Edit')
    const address = await within(drawer).findByLabelText('URL')
    expect(within(drawer).queryAllByLabelText('Name')).toHaveLength(1)
    expect(within(drawer).getByRole('checkbox', { name: /private/i })).toBeTruthy()
    await changeHostEntries(tools.bench.listFolder, (entries) =>
      entries.map((entry) => ({ ...entry, server: { ...entry.server, allowPrivateNetwork: undefined } as never }))
    )
    fireEvent.change(address, { target: { value: `${tools.address}?v=2` } })
    press(drawer, 'Save changes')
    await waitFor(() => expect(host.toast.error).toHaveBeenCalledWith('This server changed elsewhere. Showing it as it is now.'))
    fireEvent.change(await within(drawer).findByLabelText('URL'), { target: { value: `${tools.address}?v=3` } })
    await waitFor(() => expect(within(drawer).getByRole('button', { name: 'Save changes' })).toHaveProperty('disabled', false))
    press(drawer, 'Save changes')
    await waitFor(async () => expect((await listed(id))?.server).toMatchObject({ url: `${tools.address}?v=3` }))
  }, 20_000)

  it('changes command, arguments, folder and variables, and shares one process', async () => {
    const id = await save(toolServerDraft({ by: 'command', command: process.execPath, args: ['server.js'], env: { REGION: 'eu' } }))
    show()
    const drawer = await open('Charts')
    await advanced(drawer)
    for (const label of ['Command', 'Arguments']) {
      expect(await within(drawer).findByLabelText(label)).toBeTruthy()
    }
    expect(within(drawer).getByText('Environment')).toBeTruthy()
    expect(within(drawer).getByText('Folder it starts in')).toBeTruthy()
    fireEvent.change(within(drawer).getByLabelText('Arguments'), { target: { value: 'server.js --fast' } })
    // Closed and opened again, it still holds what was typed.
    for (let times = 0; times < 2; times += 1) {
      fireEvent.click(within(drawer).getAllByRole('button', { name: 'Advanced', hidden: true })[0]!)
    }
    press(drawer, 'Save changes')
    await waitFor(async () => expect((await listed(id))?.server).toMatchObject({ args: ['server.js', '--fast'] }))
    if (!within(drawer).queryByRole('switch', { name: /Share one running instance/ })) {
      for (const button of within(drawer).getAllByRole('button', { name: /Advanced/ }).slice(1)) {
        fireEvent.click(button)
      }
    }
    fireEvent.click(await within(drawer).findByRole('switch', { name: /Share one running instance/ }))
    await waitFor(async () => expect((await listed(id))?.extras.sharedProcess).toBe(true))
  })

  it('switches it off for an AI program and a project, asks before it writes into the file of a program, and says "limited"', async () => {
    const id = await saveOrders()
    useAppStore.setState({ repos: [{ id: 'repo-1', displayName: 'Shop', path: '/shop', kind: 'git' }] } as never)
    show()
    const drawer = await open('Orders')
    await advanced(drawer)
    fireEvent.click(await within(drawer).findByRole('switch', { name: /Codex/ }))
    await waitFor(async () => expect((await listed(id))?.extras.agentsOff).toEqual(['codex']))
    await waitFor(async () => expect((await row('Orders')).textContent).toContain('limited'))
    expect(await within(drawer).findByText('AI programs off: 1.')).toBeTruthy()
    fireEvent.click(within(drawer).getByRole('checkbox', { name: /Shop/ }))
    await waitFor(async () => expect((await listed(id))?.extras.workspaces).toMatchObject({ off: ['repo-1'] }))
    // Grok reads only its own file: switching it on asks first.
    fireEvent.click(within(drawer).getByRole('switch', { name: /Grok/ }))
    await waitFor(() => expect(within(drawer).getByRole('switch', { name: /Grok/ }).getAttribute('aria-checked')).toBe('false'))
    await waitFor(() => expect(within(drawer).getByRole('switch', { name: /Grok/ })).toHaveProperty('disabled', false))
    fireEvent.click(within(drawer).getByRole('switch', { name: /Grok/ }))
    await waitFor(() => expect(screen.getAllByText(/config\.toml/).length).toBeGreaterThan(0))
  })

  it('signs in again and out', async () => {
    const credential = newBotToolCredentialId()
    const url = 'https://papers.example.com/mcp'
    await changeHostEntries(
      tools.bench.listFolder,
      () => [{ id: 'papers-one', server: { name: 'papers', url, transport: 'http', credential }, extras: { id: 'papers-one', title: 'Papers' } }],
      { credentials: new Map([[credential, { url, signIn: true }]]) }
    )
    commitBotToolOAuth(tools.bench.listFolder, credential, (current) => ({
      url, grant: current!.grant, record: { ...current!.record, resource: url, tokens: { access_token: fakeKey(), token_type: 'Bearer' } }
    }))
    tools.outside.set('mcpServers.signIn.start', () => new Promise(() => undefined))
    show()
    const drawer = await open('Papers')
    press(drawer, 'Sign in again')
    await waitFor(() => expect(tools.sent('mcpServers.signIn.start')).toHaveLength(1))
    expect((drawer.querySelector('[data-tool-tone]'))?.textContent).toBe('Signing in')
    fireEvent.keyDown(screen.getAllByRole('dialog').at(-1)!, { key: 'Escape' })
    await waitFor(() => expect(within(drawer).getByRole('button', { name: 'Sign out' })).toHaveProperty('disabled', false))
    press(drawer, 'Sign out')
    await waitFor(() => expect(readBotToolOAuth(tools.bench.listFolder, credential)?.record.tokens).toBeUndefined())
  })

  it('takes over what other AI programs have: one, all, a copy, or a look at the file', async () => {
    const found = ['maps', 'notes'].map((name) => ({
      key: `k-${name}`, name, detail: `https://${name}.example.com/mcp`, transport: 'http', agents: ['codex'], removesFrom: ['codex'], files: ['/home/me/.codex/config.toml'], projectNames: [], movable: true
    }))
    tools.outside.set('mcpServers.discover', () => ({ servers: found }))
    const taken = (params: Record<string, unknown>) => ({ server: { id: 'new-one', name: String(params.key), detail: '', transport: 'http' } })
    tools.outside.set('mcpServers.move', taken)
    tools.outside.set('mcpServers.copy', taken)
    const openFilePath = vi.fn(async () => undefined)
    vi.stubGlobal('api', undefined)
    Object.assign(window, { api: { ...window.api, shell: { openFilePath } } })
    await saveOrders()
    show()
    expect(await screen.findByText(/2 more in Codex/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Show' }))
    const dialog = await screen.findByRole('dialog', { name: 'Found in other AI tools' })
    press(dialog, /^Move all/)
    fireEvent.click(await screen.findByRole('button', { name: 'Move' }))
    await waitFor(() => expect(tools.sent('mcpServers.move').map(({ key }) => key)).toEqual(['k-maps', 'k-notes']))
    const [more] = within(dialog).getAllByRole('button', { name: /actions$/, hidden: true })
    await waitFor(() => expect(more).toHaveProperty('disabled', false))
    fireEvent.keyDown(more!, { key: 'Enter' })
    fireEvent.click(await screen.findByRole('menuitem', { name: /Copy to/ }))
    await waitFor(() => expect(tools.sent('mcpServers.copy')).toEqual([{ key: 'k-maps' }]))
    await waitFor(() => expect(more).toHaveProperty('disabled', false))
    fireEvent.keyDown(more!, { key: 'Enter' })
    fireEvent.click(await screen.findByRole('menuitem', { name: /config\.toml/ }))
    expect(openFilePath).toHaveBeenCalled()
  }, 20_000)

  it('shows the tools of a plugin, which only the plugin changes', async () => {
    const id = await saveOrders()
    await changeHostEntries(tools.bench.listFolder, (entries) =>
      entries.map((entry) => ({ ...entry, extras: { ...entry.extras, plugin: { key: 'acme/box', server: 'orders', name: 'Acme' } } }))
    )
    show()
    const drawer = await open('Orders')
    expect(drawer.textContent).toContain('From the plugin Acme')
    expect(within(drawer).getByLabelText('Name')).toHaveProperty('disabled', true)
    expect(within(drawer).queryByRole('button', { name: /^(?:Delete|Save|Edit)$/ })).toBeNull()
    await advanced(drawer)
    fireEvent.click(await within(drawer).findByRole('switch', { name: /Codex/ }))
    await waitFor(async () => expect((await listed(id))?.extras.agentsOff).toEqual(['codex']))
  })

  it('offers to restart what runs after a change', async () => {
    await saveOrders()
    tools.outside.set('mcpServers.sessions.stale', () => ({ count: 2, restartable: 2, busy: 0 }))
    show()
    const drawer = await open('Orders')
    fireEvent.change(within(drawer).getByLabelText('Instructions'), { target: { value: 'Looks up orders.' } })
    press(drawer, 'Save')
    await waitFor(() => expect(tools.sent('mcpServers.sessions.stale').length).toBeGreaterThan(0))
  })
})
