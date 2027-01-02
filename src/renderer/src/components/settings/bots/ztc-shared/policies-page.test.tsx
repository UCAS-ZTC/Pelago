// @vitest-environment happy-dom
// "Policies & Knowledge": every setting of the former "Skills & Defaults" and of the former side panel is still there,
// is saved by the same call, and the memory of a department is one click from the memory of the company.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const host = vi.hoisted(() => ({ call: vi.fn() }))
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', async (original) => ({
  ...(await original<object>()),
  callRuntimeRpc: host.call
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

import { PelagoDepartmentMemorySection } from '@/components/pelago-org/PelagoDepartmentMemorySection'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store/index'
import type { Bot } from '../../../../../../shared/bot-types'
import type { PelagoDepartmentRecord } from '../../../../../../shared/ztc-bots/pelago-department-schema'
import type { ZtcSharedHubTab } from '@/store/slices/ui/ui-slice-contract-core'
import { ZtcSharedBotHubCard } from './ZtcSharedBotHubCard'

const DEPARTMENTS = ['Market', 'Finance'].map(
  (name, index) => ({ deptId: `d${index}`, name, createdAt: 1 }) as unknown as PelagoDepartmentRecord
)
const BOTS = [
  { id: 'a', name: 'Mei', inheritSharedMemory: false },
  { id: 'b', name: 'Kai' },
  { id: 'c', name: 'Away', paused: true }
] as unknown as Bot[]
const before = useAppStore.getState()
let defaults: Record<string, unknown>

beforeEach(() => {
  defaults = {}
  host.call.mockImplementation(async (_target: unknown, method: string, params: { defaults?: object }) => {
    switch (method) {
      case 'bots.shared.get':
        return {
          folder: '/home/mei/.pelago/bots/_shared',
          soul: 'Be brief.',
          soulSignature: 's1',
          memory: '- one\n- two\n',
          topics: ['brand.md'],
          defaults,
          sharedSkills: [{ name: 'Report', folder: 'report' }]
        }
      case 'bots.shared.saveDefaults':
        defaults = { ...defaults, ...params.defaults }
        return { ok: true, defaults }
      case 'bots.org.departments.memory.get':
        return { deptId: 'd0', text: '- of the department', signature: 'm1' }
      case 'pelago.webSearch.getConfig':
        return { provider: 'auto', searxngBaseUrl: null, providers: {}, protection: null }
      default:
        throw new Error(method)
    }
  })
  useAppStore.setState({
    repos: [{ id: 'shop', displayName: 'shop', path: '/work/shop' }]
  } as never)
  Element.prototype.hasPointerCapture ??= () => false
  Element.prototype.scrollIntoView ??= () => undefined
})
afterEach(() => {
  cleanup()
  useAppStore.setState(before, true)
  vi.clearAllMocks()
})

const onTab = vi.fn()
const page = (activeTab: ZtcSharedHubTab): React.JSX.Element => (
  <TooltipProvider>
    <ZtcSharedBotHubCard
      bots={BOTS}
      departments={DEPARTMENTS}
      renderDepartmentMemory={(scope) => (
        <PelagoDepartmentMemorySection
          hostId="local"
          target={{ kind: 'local' }}
          departments={DEPARTMENTS}
          {...scope}
        />
      )}
      activeTab={activeTab}
      onTabChange={onTab}
    />
  </TooltipProvider>
)
const panel = (): HTMLElement | null => document.querySelector('[data-pelago-shared-brain-rail]')
const saved = (): unknown[] =>
  host.call.mock.calls.filter(([, method]) => method === 'bots.shared.saveDefaults').map((call) => call[2])

describe('New employee defaults', () => {
  it.each([
    ['Company policies', { defaultInheritSharedSoul: false }],
    ['Shared Memory', { defaultInheritSharedMemory: false }],
    ['Shared Skills', { defaultInheritSharedSkills: false }],
    ['Team roster for every employee', { injectTeamRoster: false }],
    ['Use the tools of this computer', { defaultHostMcpEnabled: false }],
    ["Codex and Antigravity employees use Pelago's tools directly", { toolEntranceEnabled: true }],
    ['Use the signed-in Google accounts', { defaultGoogleEnabled: false }],
    ['Use the skills of all local projects', { linkAllLocalProjects: true }],
    ['Employees may search and read webpages', { defaultWebAccessEnabled: false }]
  ])('switches "%s" and saves only that', async (name, change) => {
    render(page('defaults'))
    fireEvent.click(await screen.findByRole('switch', { name }))
    await waitFor(() => expect(saved()).toEqual([{ defaults: change }]))
  })

  it.each(['Default program', 'Default permission'])('has the choice "%s"', async (name) => {
    render(page('defaults'))
    expect(await screen.findByRole('combobox', { name })).toBeTruthy()
  })

  it('has the websites, the search engine, the browser for employees and the projects with skills', async () => {
    render(page('defaults'))
    expect(await screen.findByLabelText('Allowed Websites (optional)')).toBeTruthy()
    expect(screen.getByLabelText('Blocked Websites')).toBeTruthy()
    fireEvent.click(screen.getByRole('checkbox', { name: /shop/ }))
    await waitFor(() => expect(saved()).toEqual([{ defaults: { defaultSkillProjects: ['shop'] } }]))
    expect(host.call.mock.calls.some(([, method]) => method === 'pelago.webSearch.getConfig')).toBe(true)
  })
})

describe('the panel beside', () => {
  it.each([
    ['instructions', true],
    ['memory', true],
    ['departments', false],
    ['defaults', false]
  ] as const)('on the tab %s: %s', async (tab, isShown) => {
    render(page(tab))
    await waitFor(() => expect(screen.queryByText('Loading…')).toBeNull())
    expect(panel() !== null).toBe(isShown)
  })

  it('has the three switches with who uses them, what is stored, and the folder only as a button', async () => {
    render(page('instructions'))
    await waitFor(() => expect(panel()).not.toBeNull())
    const shown = panel()!
    expect(within(shown).getAllByRole('heading').map((heading) => heading.textContent)).toEqual([
      'New employee defaults',
      'Stored content'
    ])
    expect(shown.textContent).toContain('1/2')
    expect(shown.textContent).not.toContain('_shared')
    expect(within(shown).getByRole('button', { name: 'Open Folder' }).title).toContain('_shared')
    fireEvent.click(within(shown).getByRole('switch', { name: 'Shared Skills' }))
    await waitFor(() => expect(saved()).toEqual([{ defaults: { defaultInheritSharedSkills: false } }]))
    fireEvent.click(within(shown).getByRole('button', { name: 'All settings' }))
    expect(onTab).toHaveBeenCalledWith('defaults')
    fireEvent.click(within(shown).getByRole('button', { name: /^Shared Skills/ }))
    await waitFor(() => expect(useAppStore.getState().activeView).toBe('skills'))
  })
})

describe('the memory', () => {
  it('has one small choice: the whole company, or a department', async () => {
    const view = render(page('memory'))
    const choice = await screen.findByRole('group', { name: 'Whose memory' })
    expect(within(choice).getAllByRole('button').map((button) => button.textContent)).toEqual([
      'Whole company',
      'Market',
      'Finance'
    ])
    fireEvent.click(within(choice).getByRole('button', { name: 'Finance' }))
    expect(onTab).toHaveBeenCalledWith('departments')
    view.rerender(page('departments'))
    expect(await screen.findByLabelText(/Finance department memory/i)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Whole company' }))
    await waitFor(() => expect(onTab).toHaveBeenLastCalledWith('memory'))
  })
})
