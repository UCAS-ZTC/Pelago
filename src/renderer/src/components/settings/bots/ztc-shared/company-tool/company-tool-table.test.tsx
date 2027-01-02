// @vitest-environment happy-dom
// The table of company tools on the page "Tools and keys": where each tool stands, and what the owner can do.
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  consumePelagoOrgStandingNavigation,
  usePendingPelagoOrgStandingNavigation
} from '@/components/pelago-org/pelago-org-rail-navigation'
import { emitBotsChangedWindowEvent } from '@/lib/bots-changed-window-event'
import { useAppStore } from '@/store'
import type { Bot } from '../../../../../../../shared/bot-types'
import type { PelagoCompanyToolRow } from '../../../../../../../shared/ztc-bots/pelago-company-tool'
import type { PelagoCredentialVaultSummary } from '../../../../../../../shared/ztc-bots/pelago-credential-vault-schema'
import type { PelagoStandingPermission } from '../../../../../../../shared/ztc-bots/pelago-standing-permission'
import { PelagoCredentialVaultTab } from '../PelagoCredentialVaultTab'

const mocks = vi.hoisted(() => ({
  rows: [] as unknown[],
  entries: [] as unknown[],
  proposals: [] as unknown[],
  rpc: vi.fn(),
  decide: vi.fn(async (_input: unknown) => ({})),
  openHome: vi.fn(async (_bot: unknown, _options: unknown) => true)
}))
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  callRuntimeRpc: mocks.rpc
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }))
vi.mock('@/components/pelago-org/pelago-org-client', () => ({
  fetchPelagoOrgState: async () => ({ departments: [] }),
  usePelagoOrgState: () => ({
    state: { pendingProposals: mocks.proposals, delegations: [] },
    refresh: async () => undefined
  }),
  decidePelagoProposal: mocks.decide
}))
vi.mock('@/lib/bot-catalog', () => ({
  useBots: () => [],
  openBotHomeTab: mocks.openHome,
  sendBotChatMessage: vi.fn()
}))

const ADA = {
  id: 'b2',
  name: 'Ada',
  hostId: 'local',
  paused: false,
  org: { role: 'chief' }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: what the page reads of an employee.
} as unknown as Bot

const row = (over: Partial<PelagoCompanyToolRow> = {}): PelagoCompanyToolRow => ({
  id: 'v_1',
  kind: 'computer',
  name: 'Agent box',
  where: 'agent@203.0.113.7:22022',
  state: 'works',
  problem: null,
  detail: null,
  checkedAt: 1,
  forWhom: { who: 'everyone' },
  addedBy: { botId: 'b2', name: 'Ada' },
  addedAt: 1,
  asksFirst: false,
  lastUse: null,
  recentUses: 0,
  proposalId: null,
  changesToolId: null,
  registered: 'known',
  plugin: null,
  howToUse: null,
  limited: null,
  ...over
})

const entry = (over: Partial<PelagoCredentialVaultSummary> = {}): PelagoCredentialVaultSummary => ({
  id: 'v_1',
  label: 'Agent box',
  category: 'dev_service',
  serviceName: 'Agent box',
  loginIdentifier: '',
  url: null,
  notesNonSecret: null,
  tags: [],
  visibility: 'all_bots',
  authorizedDepartmentIds: [],
  authorizedBotIds: [],
  computer: {
    host: '203.0.113.7',
    port: 22022,
    user: 'agent',
    signIn: 'password',
    use: 'free',
    hostKey: 'SHA256:one'
  },
  hasSecret: true,
  hasSecondarySecret: false,
  hasRecoveryNotes: false,
  createdAt: 1,
  updatedAt: 1,
  ...over
})

const line = (id: string): HTMLElement => {
  const found = document.querySelector<HTMLElement>(`[data-company-tool-row="${id}"]`)
  expect(found).toBeTruthy()
  return found!
}
const sent = (method: string) =>
  mocks.rpc.mock.calls.filter((call) => call[1] === method).map((call) => call[2])

async function open(rows: PelagoCompanyToolRow[], entries: PelagoCredentialVaultSummary[] = []): Promise<void> {
  mocks.rows = rows
  mocks.entries = entries
  render(<PelagoCredentialVaultTab bots={[ADA]} />)
  await waitFor(() => expect(sent('bots.companyTool.list').length).toBeGreaterThan(0))
  await act(async () => undefined)
}

beforeEach(() => {
  mocks.proposals = []
  mocks.rpc.mockImplementation(async (_target: unknown, method: string) => {
    switch (method) {
      case 'bots.companyTool.list':
        return { tools: mocks.rows }
      case 'bots.vault.list':
        return { available: true, protection: { kind: 'os-keychain' }, entries: mocks.entries }
      case 'bots.companyTool.try':
        return { tried: { ok: true, words: 'Signed in.' } }
      default:
        return {}
    }
  })
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('the states', () => {
  it.each([
    ['works', null, ['Works']],
    ['trying', null, ['Being tried']],
    ['not_tried', null, ['Not tried yet']],
    ['off', null, ['Switched off']],
    ['fails', 'unreachable', ['Does not work', 'It cannot be reached.', 'may be switched off']],
    ['fails', 'secret_refused', ['The password or key is not right.', 'Enter it again']],
    ['fails', 'secret_missing', ['The password or key is missing.', 'Enter it again']],
    ['fails', 'identity_changed', ['Another server answers than before.', 'I reinstalled it, trust it again']],
    ['fails', 'timed_out', ['It did not answer in time.']],
    ['fails', 'does_not_start', ['It does not start.']],
    ['fails', 'other', ['Something went wrong.']]
  ] as const)('%s %s is a sign and words', async (state, problem, words) => {
    await open([row({ state, problem })], [entry()])
    const shown = line('v_1')
    for (const text of words) {
      expect(shown.textContent).toContain(text)
    }
    expect(shown.querySelector(`[data-company-tool-state="${state}"] svg`)).toBeTruthy()
  })

  it('says of each tool where it is, who may use it, who registered it and who used it last', async () => {
    await open([
      row({
        lastUse: { at: Date.now() - 3 * 60_000, employee: 'Mei', ok: true },
        recentUses: 12,
        forWhom: { who: 'departments', ids: ['d1', 'd2'], names: ['Web', 'Data'] }
      }),
      row({ id: 'm_1', kind: 'tool_server', name: 'Box', where: 'npx box-mcp', addedBy: null, asksFirst: true })
    ])
    const server = line('v_1').textContent
    for (const text of ['Agent box', 'Server', 'agent@203.0.113.7:22022', 'Web, Data', 'Ada', 'Mei', '3 minutes ago', '12 times in 7 days', 'No approval needed']) {
      expect(server).toContain(text)
    }
    const other = line('m_1').textContent
    for (const text of ['Tool server', 'npx box-mcp', 'You', 'Not used yet', 'Changes need approval']) {
      expect(other).toContain(text)
    }
  })
})

it('goes from waiting to working by itself', async () => {
  await open([
    row({ id: 'P-1', state: 'waiting_for_owner', proposalId: 'P-1', addedAt: null, forWhom: { who: 'everyone' } })
  ])
  expect(line('P-1').textContent).toContain('Waiting for your yes')
  expect(within(line('P-1')).queryByRole('button', { name: /Try once|Delete/ })).toBeNull()
  mocks.rows = [row({ state: 'trying' })]
  act(() => emitBotsChangedWindowEvent('local', { kinds: ['settings'] }))
  await waitFor(() => expect(line('v_1').textContent).toContain('Being tried'))
  mocks.rows = [row({ state: 'works' })]
  act(() => emitBotsChangedWindowEvent('local', { kinds: ['settings'] }))
  await waitFor(() => expect(line('v_1').textContent).toContain('Works'))
})

it('opens the same sheet as the chat for a tool that waits', async () => {
  const request = {
    kind: 'company_tool',
    draft: {
      kind: 'computer', name: 'Agent box', forWhom: { who: 'everyone' }, host: '203.0.113.7', port: 22,
      user: 'agent', signIn: 'password', use: 'ask', secretRef: 'k3f9a2b7'
    },
    forWhomNames: [], secretGoesTo: '203.0.113.7', unknownHost: false, command: null, changes: null,
    sessionId: 'chat-1'
  }
  mocks.proposals = [
    {
      proposalId: 'P-1', actorBotId: 'b2', actorBotName: 'Ada', delegationId: null,
      action: 'company_tool.save', targetId: 'Agent box', summary: '', reason: null,
      payloadJson: JSON.stringify(request), status: 'pending', decisionNote: null, createdAt: 1
    }
  ]
  await open([row({ id: 'P-1', state: 'waiting_for_owner', proposalId: 'P-1' })])
  fireEvent.click(within(line('P-1')).getByRole('button', { name: 'Look and confirm' }))
  const dialog = screen.getByRole('dialog')
  expect(dialog.textContent).toContain('Is sent to 203.0.113.7 only')
  const agree = within(dialog).getByRole('button', { name: 'Agree and try it once' })
  // A click in the first moment is taken for an accident, here as in the chat.
  fireEvent.click(agree)
  expect(mocks.decide).not.toHaveBeenCalled()
  await waitFor(() => expect(agree.getAttribute('aria-disabled')).toBeNull(), { timeout: 15_000 })
  fireEvent.click(agree)
  await waitFor(() =>
    expect(mocks.decide.mock.calls[0]?.[0]).toMatchObject({ proposalId: 'P-1', decision: 'approved' })
  )
}, 30_000)

describe('what can be done with a line', () => {
  it('tries, and shows what the machine said under Details', async () => {
    await open([row({ detail: 'Ubuntu 24.04, 8 GB' })], [entry()])
    expect(screen.queryByText('Ubuntu 24.04, 8 GB')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Details: Agent box' }))
    expect(screen.getByText('Ubuntu 24.04, 8 GB')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Try once: Agent box' }))
    expect(line('v_1').textContent).toContain('Being tried')
    await waitFor(() => expect(sent('bots.companyTool.try')).toEqual([{ id: 'v_1', kind: 'computer' }]))
    await waitFor(() => expect(line('v_1').textContent).toContain('Works'))
  })

  it('trusts another machine only when told so', async () => {
    await open([row({ state: 'fails', problem: 'identity_changed' })], [entry()])
    expect(sent('bots.vault.upsert')).toEqual([])
    fireEvent.click(screen.getByRole('button', { name: 'I reinstalled it, trust it again' }))
    await waitFor(() =>
      expect(sent('bots.vault.upsert')).toEqual([
        expect.objectContaining({ id: 'v_1', computer: { ...entry().computer, hostKey: null } })
      ])
    )
    await waitFor(() => expect(sent('bots.companyTool.try')).toHaveLength(1))
  })

  it('asks before it deletes, and changes a server in the short form', async () => {
    await open([row()], [entry()])
    fireEvent.click(screen.getByRole('button', { name: 'Delete: Agent box' }))
    expect(sent('bots.vault.delete')).toEqual([])
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(sent('bots.vault.delete')).toEqual([{ id: 'v_1' }]))
    // The line is free again once the host has answered.
    const change = screen.getByRole<HTMLButtonElement>('button', { name: 'Change: Agent box' })
    await waitFor(() => expect(change.disabled).toBe(false))
    fireEvent.click(change)
    expect(await screen.findByRole('dialog', { name: 'Change the server' })).toBeTruthy()
  })
})

describe('a tool server in the table', () => {
  const box = (over: Partial<PelagoCompanyToolRow> = {}) =>
    row({ id: 'm_1', kind: 'tool_server', name: 'Box', where: 'https://box.example.com/mcp', addedBy: null, ...over })

  it('is changed in place: only what was changed is sent', async () => {
    await open([box()])
    fireEvent.click(screen.getByRole('button', { name: 'Change: Box' }))
    const dialog = screen.getByRole('dialog', { name: 'Change the tool' })
    fireEvent.change(within(dialog).getByLabelText('Name'), { target: { value: 'Orders' } })
    fireEvent.click(within(dialog).getByRole('radio', { name: 'Chosen employees' }))
    const save = within(dialog).getByRole<HTMLButtonElement>('button', { name: 'Save' })
    // Chosen, but nobody in it yet.
    expect(save.disabled).toBe(true)
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Ada' }))
    fireEvent.click(save)
    await waitFor(() =>
      expect(sent('bots.companyTool.setFacts')).toEqual([
        { id: 'm_1', title: 'Orders', forWhom: { who: 'employees', employeeIds: ['b2'] } }
      ])
    )
  })

  it('is signed in to without leaving the page', async () => {
    await open([box({ state: 'fails', problem: 'sign_in_needed' })])
    fireEvent.click(within(line('m_1')).getByRole('button', { name: 'Sign in' }))
    await waitFor(() => expect(sent('mcpServers.signIn.start')).toEqual([expect.objectContaining({ id: 'm_1' })]))
  })

  it('of a plugin is not changed or deleted here, and nobody is named who is not known', async () => {
    await open([box({ plugin: { name: 'Acme' }, registered: 'unknown' })])
    const shown = line('m_1')
    expect(shown.textContent).toContain('From the plugin Acme')
    expect(shown.textContent).toContain('Not recorded')
    expect(within(shown).queryByRole('button', { name: /Change|Delete/ })).toBeNull()
    expect(within(shown).getByRole('button', { name: 'Try once: Box' })).toBeTruthy()
  })

  it('says which store could not be read, and shows the others', async () => {
    mocks.rpc.mockImplementation(async (_target: unknown, method: string) =>
      method === 'bots.companyTool.list'
        ? { tools: [row()], unread: ['tool_servers'] }
        : method === 'bots.vault.list'
          ? { available: true, protection: { kind: 'os-keychain' }, entries: [entry()] }
          : {}
    )
    await open([])
    expect(screen.getByRole('alert').textContent).toContain('Tool services could not be read.')
    expect(line('v_1')).toBeTruthy()
  })
})

it('names every value in the card a line becomes in a narrow window', async () => {
  await open([row()])
  const table = screen.getByRole('table', { name: 'Company tools' })
  // The width of the table itself decides, not that of the window.
  expect(table.parentElement?.className).toContain('@container/tools')
  const [head] = within(table).getAllByRole('row')
  expect(head?.className).toMatch(/(^|\s)hidden(\s|$)/)
  expect(line('v_1').className).toContain('grid-cols-1')
  for (const name of ['Who may use it', 'Registered by', 'Last used']) {
    const label = within(line('v_1')).getByText(name)
    expect(label.className).toContain('@[46rem]/tools:sr-only')
    expect(label.className).not.toMatch(/(^|\s)(hidden|sr-only)(\s|$)/)
  }
})

it('sends the owner to the assistant first, and keeps mere logins apart', async () => {
  await open([], [entry({ id: 'v_mail', label: 'Mail login', computer: null })])
  expect(screen.getByText('No tools yet')).toBeTruthy()
  expect(screen.getByText(/Send Ada the login of a server/)).toBeTruthy()
  const buttons = screen.getAllByRole('button').map((button) => button.textContent)
  expect(buttons.indexOf('Send to Ada')).toBeLessThan(buttons.indexOf('Add it myself'))
  expect(screen.getByText('Logins that are only stored')).toBeTruthy()
  expect(screen.getByText('Mail login')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Send to Ada' }))
  expect(mocks.openHome).toHaveBeenCalledWith(ADA, {
    hint: expect.stringContaining('register it as a tool of the company')
  })
  fireEvent.click(screen.getByRole('button', { name: 'Add it myself' }))
  expect(screen.getByLabelText('Paste what you were given, just as it is')).toBeTruthy()
})

describe('do-not-ask switch and standing permissions link in the tools table', () => {
  it('switches a tool server between asking and not asking via bots.standing.allow and revoke', async () => {
    let perms: PelagoStandingPermission[] = []
    mocks.rpc.mockImplementation(async (_target: unknown, method: string, params: Record<string, unknown>) => {
      switch (method) {
        case 'bots.companyTool.list':
          return { tools: mocks.rows }
        case 'bots.vault.list':
          return { available: true, protection: { kind: 'os-keychain' }, entries: mocks.entries }
        case 'bots.standing.list':
          return { permissions: perms }
        case 'bots.standing.allow':
          perms = [
            {
              id: 'sp-box',
              bot: null,
              what: { kind: 'tool', serverId: 'm_1', serverName: 'Box', tool: null },
              createdAt: 1,
              lastUsedAt: null,
              uses: 0
            }
          ]
          return { ok: true }
        case 'bots.standing.revoke':
          if (params.id === 'sp-box') {
            perms = []
          }
          return { ok: true }
        default:
          return {}
      }
    })

    await open([row({ id: 'm_1', kind: 'tool_server', name: 'Box', where: 'npx box-mcp', asksFirst: true })])
    const toggle = within(line('m_1')).getByRole('switch', { name: 'Do not ask me: Box' })
    expect(toggle.getAttribute('aria-checked')).toBe('false')
    expect(line('m_1').textContent).toContain('Changes need approval')

    fireEvent.click(toggle)
    await waitFor(() =>
      expect(sent('bots.standing.allow')).toEqual([
        { botId: null, what: { kind: 'tool', serverId: 'm_1', serverName: 'Box', tool: null } }
      ])
    )
    await waitFor(() => expect(toggle.getAttribute('aria-checked')).toBe('true'))
    expect(line('m_1').textContent).toContain('No approval needed')

    fireEvent.click(toggle)
    await waitFor(() => expect(sent('bots.standing.revoke')).toEqual([{ id: 'sp-box' }]))
    await waitFor(() => expect(toggle.getAttribute('aria-checked')).toBe('false'))
    expect(line('m_1').textContent).toContain('Changes need approval')
  })

  it('uses the same switch for servers and web services, and links to Allowed without asking', async () => {
    const openPage = vi.fn()
    const origOpen = useAppStore.getState().openZtcDashboardPage
    useAppStore.setState({ openZtcDashboardPage: openPage })
    const navHook = renderHook(() => usePendingPelagoOrgStandingNavigation())
    try {
      await open(
        [
          row({ id: 'v_1', kind: 'computer', name: 'Agent box', asksFirst: false }),
          row({ id: 'v_2', kind: 'web_service', name: 'Exa', where: 'POST https://api.exa.ai/search', asksFirst: true })
        ],
        [
          entry({ id: 'v_1' }),
          entry({
            id: 'v_2',
            label: 'Exa',
            computer: null,
            proxy: {
              enabled: true,
              allowedHosts: ['api.exa.ai'],
              authScheme: 'header',
              headerName: 'x-api-key',
              secretSlot: 'secretValue',
              allowWriteMethods: false,
              allowReadOnlyGraphql: false,
              allowPrivateNetwork: false,
              mainCall: { method: 'POST', address: 'https://api.exa.ai/search' }
            },
            standingCalls: []
          })
        ]
      )

      fireEvent.click(within(line('v_1')).getByRole('switch', { name: 'Do not ask me: Agent box' }))
      await waitFor(() =>
        expect(sent('bots.vault.upsert')).toContainEqual(
          expect.objectContaining({ id: 'v_1', computer: expect.objectContaining({ use: 'ask' }) })
        )
      )

      fireEvent.click(within(line('v_2')).getByRole('switch', { name: 'Do not ask me: Exa' }))
      await waitFor(() =>
        expect(sent('bots.vault.upsert')).toContainEqual(
          expect.objectContaining({
            id: 'v_2',
            standingCalls: [{ method: 'POST', address: 'https://api.exa.ai/search' }]
          })
        )
      )

      fireEvent.click(screen.getByRole('button', { name: 'See permissions granted' }))
      expect(openPage).toHaveBeenCalledWith('org')
      expect(navHook.result.current).not.toBeNull()
      if (navHook.result.current) {
        consumePelagoOrgStandingNavigation(navHook.result.current.nonce)
      }
    } finally {
      useAppStore.setState({ openZtcDashboardPage: origOpen })
    }
  })
})
