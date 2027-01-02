// @vitest-environment happy-dom
// Every link that led into the two former editors, opened in the real drawer and in Settings: each lands on a tab with
// what it named in view, or on the subpage over it.
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { botConnectorRowKey, openBotConnectorPage, useBotConnectorPage } from '@/components/bots/bot-connector-page'
import { openBotConnectorsTab, openBotSettings } from '@/components/bots/bot-settings-open'
import {
  type BotSettingsLink,
  type EmployeeSettingsTab,
  setBotSettingsPlace
} from '@/components/bots/settings-view/bot-settings-place'
import { ConfirmationDialogProvider } from '@/components/dismiss/confirmation/confirmation-dialog'
import { resetPelagoOrgStateForTests } from '@/components/pelago-org/use-pelago-org-state'
import { TooltipProvider } from '@/components/ui/tooltip'
import { closePelagoBotSettingsSheet } from '@/pelago-shell/pelago-context-drawer-events'
import { PelagoBotSettingsSheetHost } from '@/pelago-shell/PelagoBotSettingsSheetHost'
import { useAppStore } from '@/store'
import { startEmployeeHost, testDepartment, testEmployee } from './employee-host.test-fixture'
import { EmployeeSettings } from './EmployeeSettings'

vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), dismiss: vi.fn() })
}))

const TAB_NAMES: Record<EmployeeSettingsTab, string> = {
  profile: 'Profile',
  permissions: 'Permissions',
  runtime: 'Runtime',
  tools: 'Tools & skills',
  memory: 'Memory',
  schedule: 'Schedule'
}

type Landing = { tab: EmployeeSettingsTab; subpage?: string; part?: string }

const LANDINGS: Record<BotSettingsLink | 'none', Landing> = {
  none: { tab: 'profile' },
  agent: { tab: 'runtime', part: 'Model and program' },
  permissions: { tab: 'permissions', part: 'Operation permission' },
  computer: { tab: 'runtime', part: 'Computer they work on' },
  'look-around': { tab: 'schedule', subpage: 'Look around' },
  'tidy-up': { tab: 'memory', subpage: 'Memory upkeep' },
  soul: { tab: 'memory', subpage: 'Personality and working style' },
  memory: { tab: 'memory', subpage: 'Memory' },
  'memory-history': { tab: 'memory', subpage: 'Memory' },
  connectors: { tab: 'tools', subpage: 'Connectors' },
  'who-can-ask': { tab: 'permissions', subpage: 'Who can ask' },
  tools: { tab: 'tools', subpage: 'Tools' },
  skills: { tab: 'tools', subpage: 'Skills' },
  sharing: { tab: 'tools', subpage: 'Sharing' },
  'tab:profile': { tab: 'profile' },
  'tab:permissions': { tab: 'permissions' },
  'tab:runtime': { tab: 'runtime' },
  'tab:tools': { tab: 'tools' },
  'tab:memory': { tab: 'memory' },
  'tab:schedule': { tab: 'schedule' }
}

const initialStore = useAppStore.getState()
const mia = {
  ...testEmployee('mia', 'Mia', { role: 'member', departmentId: 'market' }),
  google: true
}
let intoView: Element[] = []

beforeEach(() => {
  useAppStore.setState(initialStore, true)
  startEmployeeHost({ bots: [mia], departments: [testDepartment('market', 'Marketing', null)] })
  Reflect.set(window.api, 'fs', {
    ...window.api.fs,
    readFile: async () => ({ content: '# Memory\n\n- 2026-11-06 Releases go out on Tuesdays\n', isBinary: false }),
    readDir: async () => []
  })
  intoView = []
  Element.prototype.scrollIntoView = function (this: Element) {
    intoView.push(this)
  }
})

afterEach(() => {
  act(() => {
    closePelagoBotSettingsSheet()
    setBotSettingsPlace('page', null)
    openBotConnectorPage(null)
  })
  cleanup()
  resetPelagoOrgStateForTests()
})

function show(children: React.ReactNode): void {
  render(
    <TooltipProvider>
      <ConfirmationDialogProvider>{children}</ConfirmationDialogProvider>
    </TooltipProvider>
  )
}

async function expectLanding({ tab, subpage, part }: Landing): Promise<void> {
  await waitFor(() => expect(document.querySelector('[data-employee-settings="mia"]')).toBeTruthy())
  const tabs = screen.getByRole('tablist', { name: 'Parts of the settings', hidden: true })
  expect(
    within(tabs).getByRole('tab', { selected: true, hidden: true }).textContent
  ).toBe(TAB_NAMES[tab])
  if (subpage) {
    expect(screen.getByRole('region', { name: subpage })).toBeTruthy()
    expect(screen.getByRole('button', { name: `Back to ${TAB_NAMES[tab]}` })).toBeTruthy()
  } else {
    expect(screen.queryByRole('region')).toBeNull()
  }
  if (part) {
    expect(screen.getAllByRole('heading', { level: 3 }).map((entry) => entry.textContent)).toContain(part)
    expect(intoView.some((entry) => entry.querySelector('h3')?.textContent === part)).toBe(true)
  }
}

describe('links into the settings of an employee', () => {
  it.each(Object.entries(LANDINGS))('%s opens in the drawer', async (link, landing) => {
    show(<PelagoBotSettingsSheetHost />)
    act(() => openBotSettings('mia', link === 'none' ? undefined : (link as BotSettingsLink)))
    await expectLanding(landing)
  })

  it.each(Object.entries(LANDINGS))('%s opens in Settings', async (link, landing) => {
    useAppStore.setState({ activeView: 'settings' })
    act(() => openBotSettings('mia', link === 'none' ? undefined : (link as BotSettingsLink)))
    expect(useAppStore.getState().settingsNavigationTarget).toMatchObject({
      pane: 'bots',
      sectionId: 'mia'
    })
    show(<EmployeeSettings bot={mia} host="page" onExit={vi.fn()} onDeleted={vi.fn()} />)
    await expectLanding(landing)
  })

  it('opens Memory on its history', async () => {
    show(<PelagoBotSettingsSheetHost />)
    act(() => openBotSettings('mia', 'memory-history'))
    await waitFor(() =>
      expect(screen.getByRole('tab', { name: 'History' }).getAttribute('aria-selected')).toBe('true')
    )
  })

  it('opens Connectors on the connector a link names', async () => {
    // Google has not answered yet, so the list waits for it instead of forgetting the page.
    const google = { key: 'google' }
    const Page = (): React.JSX.Element => (
      <span data-testid="connector">{useBotConnectorPage(mia, [google], [])}</span>
    )
    show(
      <>
        <PelagoBotSettingsSheetHost />
        <Page />
      </>
    )
    act(() => void openBotConnectorsTab(mia, google.key))
    await expectLanding(LANDINGS.connectors)
    expect(screen.getByTestId('connector').textContent).toBe(botConnectorRowKey(mia, google.key))
  })
})
