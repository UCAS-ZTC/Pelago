// @vitest-environment happy-dom
// The page of approval rules over the real table of permissions and the host's own list and take-back; only the
// call to the host itself is replaced.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PelagoOrgStore } from '../../../../../main/bots/pelago-org/pelago-org-store'
import {
  listAllStandingPermissions,
  revokeStandingPermission
} from '../../../../../main/bots/pelago-org/pelago-standing-permissions'
import type { Bot } from '../../../../../shared/bot-types'
import { PelagoStandingRevokeParams } from '../../../../../shared/ztc-bots/pelago-standing-permission'
import type { PelagoGovernancePolicy } from '../../../../../shared/ztc-bots/pelago-org-schema'
import { ZtcSharedSaveDefaultsParams } from '../../../../../shared/ztc-bots/ztc-shared-defaults-schema'

const host = vi.hoisted(() => ({
  store: null as unknown,
  folder: '',
  entries: [] as Record<string, unknown>[],
  settings: { governancePolicy: 'balanced', defaultDelegationTimeoutMinutes: 30, chiefGroupTriage: true } as Record<string, unknown>,
  refuse: new Set<string>(),
  calls: [] as { method: string; params: Record<string, unknown> }[],
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() }
}))

vi.mock('sonner', () => ({ toast: host.toast }))
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', async (original) => ({
  ...(await original<object>()),
  callRuntimeRpc: async (_target: unknown, method: string, params: Record<string, unknown>) => {
    host.calls.push({ method, params })
    if (host.refuse.has(method)) {
      throw new RuntimeRpcCallError({
        ok: false,
        error: { code: 'invalid_argument', message: 'Only the local desktop owner can do this.' }
      } as never)
    }
    switch (method) {
      case 'bots.standing.list':
        return { permissions: await listAllStandingPermissions(runtime(), deps()) }
      case 'bots.standing.revoke':
        return {
          revoked: await revokeStandingPermission(
            runtime(),
            PelagoStandingRevokeParams.parse(params).id,
            deps()
          )
        }
      case 'bots.shared.saveDefaults': {
        const { defaults } = ZtcSharedSaveDefaultsParams.parse(params)
        Object.assign(host.settings, defaults)
        return { defaults: host.settings }
      }
      default:
        throw new Error(`Unexpected call: ${method}`)
    }
  }
}))

import { RuntimeRpcCallError } from '@/runtime/rpc/calls/runtime-rpc-result'
import { PelagoEmployeeStandingLink } from '../PelagoEmployeeStandingLink'
import type { PelagoOrgStateSnapshot } from '../pelago-org-client'
import { requestPelagoOrgStandingNavigation } from '../pelago-org-rail-navigation'
import { PelagoApprovalRulesPage } from './PelagoApprovalRulesPage'

const bot = (id: string, name: string): Bot =>
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the page reads these fields only.
  ({ id, name, hostId: 'local', agent: 'pelago-direct', avatar: null, paused: false }) as Bot
const BOTS = [bot('mei', 'Mei'), bot('lin', 'Lin')]

const store = (): PelagoOrgStore => host.store as PelagoOrgStore
const runtime = () =>
  ({
    bots: { list: () => BOTS },
    pelagoOrg: {
      listStandingPermissions: async () => store().listStandingPermissions(),
      deleteStandingPermission: async (id: string) => store().deleteStandingPermission(id)
    }
  }) as never
const deps = () => ({
  hostListFolder: host.folder,
  vaultStore: {
    listEntries: async () => ({ available: true, protection: null, entries: host.entries }),
    setComputerUse: async (id: string, use: string) => {
      const entry = host.entries.find((item) => item.id === id)
      if (!entry) {
        return false
      }
      entry.computer = { ...(entry.computer as object), use }
      return true
    }
  } as never
})

const snapshot = (): PelagoOrgStateSnapshot =>
  ({ ...host.settings, tree: [], pendingProposals: [], recentAudits: [], delegations: [] }) as never

/** As the dashboard gives the state: read again after every save. */
function show(
  props: Partial<React.ComponentProps<typeof PelagoApprovalRulesPage>> = {}
): { container: HTMLElement; onRefresh: ReturnType<typeof vi.fn> } {
  const page = (): React.JSX.Element => (
    <PelagoApprovalRulesPage
      hostId="local"
      target={{ kind: 'local' }}
      bots={BOTS}
      state={snapshot()}
      error={null}
      onRefresh={onRefresh}
      {...props}
    />
  )
  const onRefresh = vi.fn(async () => view.rerender(page()))
  const view = render(page())
  return { container: view.container, onRefresh }
}

const rows = (): string[] =>
  [...document.querySelectorAll<HTMLElement>('[data-pelago-standing-row]')].map(
    (row) => row.textContent ?? ''
  )
const sent = (method: string) =>
  host.calls.filter((call) => call.method === method).map(({ params }) => params)

beforeEach(() => {
  vi.clearAllMocks()
  host.store = PelagoOrgStore.open(':memory:')
  host.folder = mkdtempSync(join(tmpdir(), 'pelago-approval-rules-'))
  host.entries = []
  host.refuse.clear()
  host.calls = []
  host.settings = {
    governancePolicy: 'balanced',
    defaultDelegationTimeoutMinutes: 30,
    chiefGroupTriage: true
  }
})
afterEach(() => {
  cleanup()
  store().dispose()
  rmSync(host.folder, { recursive: true, force: true })
})

describe('the approval method', () => {
  it.each<[PelagoGovernancePolicy, string, string[]]>([
    [
      'balanced',
      'These five kinds of matter are put to you first.',
      ['send', 'pay', 'delete', 'system', 'access']
    ],
    [
      'autonomous',
      'These matters are still put to you first.',
      ['web-pay', 'secret', 'outside', 'server', 'partner', 'chat-permission']
    ],
    [
      'approval',
      'These matters are put to you first, every time.',
      ['files', 'commands', 'web', 'tools', 'send', 'company']
    ]
  ])('says what holds now: %s', async (policy, title, matters) => {
    host.settings.governancePolicy = policy
    const { container } = show()
    expect(screen.getByRole('heading', { level: 2, name: new RegExp(title) })).toBeTruthy()
    expect(
      [...container.querySelectorAll('[data-approval-matter]')].map((item) =>
        item.getAttribute('data-approval-matter')
      )
    ).toEqual(matters)
    // The details stay out of sight until they are asked for.
    expect(container.textContent).not.toContain('a superior manager can answer for you')
    fireEvent.click(screen.getByRole('button', { name: 'Notes' }))
    const text = container.textContent ?? ''
    expect(text.includes('Superior managers cannot approve for you here')).toBe(policy === 'approval')
    expect(text.includes('a superior manager can answer for you')).toBe(policy !== 'approval')
    await screen.findByText(/Nothing was granted yet/)
  })

  it('is chosen with the arrow keys, saved, and the list follows', async () => {
    show()
    const chosen = screen.getByRole('radio', { name: 'Ask if important' })
    expect(chosen.getAttribute('aria-checked')).toBe('true')
    expect(chosen.tabIndex).toBe(0)
    fireEvent.keyDown(chosen, { key: 'ArrowRight' })
    await screen.findByRole('heading', { level: 2, name: /every time/ })
    expect(sent('bots.shared.saveDefaults')).toEqual([{ defaults: { governancePolicy: 'approval' } }])
    expect(screen.getByRole('radio', { name: 'Ask every time' }).getAttribute('aria-checked')).toBe('true')
    expect(screen.getByText('Without effect while every matter is asked about')).toBeTruthy()
  })

  it('stays as it was when the host refuses the change', async () => {
    host.refuse.add('bots.shared.saveDefaults')
    show()
    fireEvent.click(screen.getByRole('radio', { name: 'Employees decide' }))
    await waitFor(() =>
      expect(host.toast.error).toHaveBeenCalledWith('Only the local desktop owner can do this.')
    )
    expect(screen.getByRole('radio', { name: 'Ask if important' }).getAttribute('aria-checked')).toBe('true')
  })

  it('takes 1 to 1440 minutes for the reminder', async () => {
    show()
    const field = screen.getByRole('spinbutton', { name: 'Reminder without progress' })
    fireEvent.change(field, { target: { value: '1441' } })
    fireEvent.blur(field)
    expect(field.getAttribute('aria-invalid')).toBe('true')
    expect(sent('bots.shared.saveDefaults')).toEqual([])
    fireEvent.change(field, { target: { value: '1440' } })
    fireEvent.keyDown(field, { key: 'Enter' })
    await waitFor(() =>
      expect(sent('bots.shared.saveDefaults')).toEqual([
        { defaults: { defaultDelegationTimeoutMinutes: 1440 } }
      ])
    )
  })

  it('does not show a guessed method when the settings could not be read', async () => {
    const { container, onRefresh } = show({ state: null, error: 'Connection lost.' })
    expect(container.querySelector('[data-pelago-approval-method]')).toBeNull()
    const alert = screen.getByRole('alert')
    expect(alert.textContent).toContain('The approval rules could not be read.')
    fireEvent.click(within(alert).getByRole('button', { name: 'Retry' }))
    expect(onRefresh).toHaveBeenCalledTimes(1)
  })
})

describe('the permission record', () => {
  it('lists each kind in its columns, newest use included', async () => {
    const work = store().upsertStandingPermission({ botId: 'mei', kind: 'work' }, Date.UTC(2026, 11, 31, 12))
    store().recordStandingPermissionUsesBatch([{ id: work.id, delta: 3, lastUsedAt: Date.now() - 300_000 }])
    host.entries = [
      { id: 'v1', label: 'Agent box', computer: { use: 'free' } },
      {
        id: 'v2',
        label: 'Exa',
        proxy: { enabled: true },
        standingCalls: [{ method: 'POST', address: 'https://api.exa.ai/search' }]
      }
    ]
    show()
    await waitFor(() => expect(rows()).toHaveLength(3))
    const table = screen.getByRole('table', { name: 'Permissions granted' })
    expect(within(table).getAllByRole('columnheader', { hidden: true }).map((cell) => cell.textContent)).toEqual([
      'Permission',
      'Employee',
      'Scope',
      'Date',
      'Actions'
    ])
    const [first, second, third] = rows()
    expect(first).toContain('Run commands and scripts')
    expect(first).toContain('3 times')
    expect(first).toContain('Mei')
    expect(first).toContain('Own folder')
    expect(first).toMatch(/12\/31\/2026|2026/)
    expect(second).toContain('Change the server')
    expect(second).toContain('Server “Agent box”')
    expect(second).toContain('Employees with access')
    expect(second).toContain('Not recorded')
    expect(third).toContain('Call “Exa”')
    expect(third).toContain('POST https://api.exa.ai/search')
  })

  it('takes a permission back for good and keeps the focus on the page', async () => {
    store().upsertStandingPermission({ botId: 'mei', kind: 'work' })
    store().upsertStandingPermission({ botId: 'lin', kind: 'work' })
    show()
    fireEvent.click(
      await screen.findByRole('button', {
        name: 'Take back: Mei — Run commands and scripts in their own folder'
      })
    )
    await waitFor(() => expect(rows()).toHaveLength(1))
    expect(store().listStandingPermissions().map((row) => row.botId)).toEqual(['lin'])
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Permissions granted' }))
  })

  it('keeps the line and says so when it could not be taken back', async () => {
    store().upsertStandingPermission({ botId: 'mei', kind: 'work' })
    host.refuse.add('bots.standing.revoke')
    show()
    fireEvent.click(await screen.findByRole('button', { name: /^Take back: Mei/ }))
    expect((await screen.findByRole('alert')).textContent).toContain('Could not take this back.')
    expect(rows()).toHaveLength(1)
  })

  it('never calls an unreadable record empty', async () => {
    host.refuse.add('bots.standing.list')
    show()
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('Could not load the permissions granted.')
    expect(screen.queryByText(/Nothing was granted/)).toBeNull()
    host.refuse.clear()
    fireEvent.click(within(alert).getByRole('button', { name: 'Retry' }))
    expect(await screen.findByText(/Nothing was granted yet/)).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('does not read, nor call it empty, while the computer is not connected', () => {
    show({ offline: true })
    expect(sent('bots.standing.list')).toEqual([])
    expect(screen.queryByText(/Nothing was granted/)).toBeNull()
    expect(screen.getByText(/so the permissions granted cannot be read/)).toBeTruthy()
    expect(screen.getByRole('radio', { name: 'Ask every time' }).getAttribute('aria-disabled')).toBe('true')
  })

  it('shows one employee after their link, as many lines as the link said, and all on request', async () => {
    store().upsertStandingPermission({ botId: 'mei', kind: 'work' })
    store().upsertStandingPermission({ botId: 'lin', kind: 'work' })
    host.entries = [{ id: 'v1', label: 'Agent box', computer: { use: 'free' } }]
    // As the editor of an employee does it: it asks without a name.
    render(
      <PelagoEmployeeStandingLink
        botId="mei"
        target={{ kind: 'local' }}
        onOpen={() => requestPelagoOrgStandingNavigation()}
      />
    )
    fireEvent.click(await screen.findByRole('button', { name: '2 permissions granted' }))
    cleanup()
    show()
    await waitFor(() => expect(rows()).toHaveLength(2))
    expect(rows().join()).toContain('Mei')
    expect(rows().join()).not.toContain('Lin')
    expect(screen.getByText('Only what applies to Mei')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Show all' }))
    expect(rows()).toHaveLength(3)
    // A later request without a name shows everything.
    act(() => requestPelagoOrgStandingNavigation({ botId: 'lin' }))
    expect(rows()).toHaveLength(2)
    act(() => requestPelagoOrgStandingNavigation())
    expect(rows()).toHaveLength(3)
  })
})
