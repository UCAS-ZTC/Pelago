// @vitest-environment happy-dom
// The drawer beside the Organization page: the chart stays usable and shows whose settings are open, and the page's
// layout stays what it was before it made room.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openBotSettings } from '@/components/bots/bot-settings-open'
import { ConfirmationDialogProvider } from '@/components/dismiss/confirmation/confirmation-dialog'
import {
  startEmployeeHost,
  testDepartment,
  testEmployee
} from '@/components/employee-settings/employee-host.test-fixture'
import { setEmployeeDrafts } from '@/components/employee-settings/employee-settings-drafts'
import { PelagoOrgPanel } from '@/components/pelago-org/PelagoOrgPanel'
import { usePelagoOrgState } from '@/components/pelago-org/pelago-org-client'
import { ORG_PANEL_STATE_STORAGE_KEY } from '@/components/pelago-org/pelago-org-panel-state'
import { resetPelagoOrgStateForTests } from '@/components/pelago-org/use-pelago-org-state'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useHostBots } from '@/lib/bot-catalog'
import { useAppStore } from '@/store'
import { closePelagoBotSettingsSheet } from './pelago-context-drawer-events'
import { PelagoBotSettingsSheetHost } from './PelagoBotSettingsSheetHost'

vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), dismiss: vi.fn() })
}))

const initialStore = useAppStore.getState()
const realMatchMedia = window.matchMedia

beforeEach(() => {
  useAppStore.setState(initialStore, true)
  startEmployeeHost({
    bots: [
      testEmployee('zhou', 'Zhou Ning', { role: 'chief' }),
      testEmployee('lin', 'Lin Xia', {
        role: 'lead',
        departmentId: 'market',
        authority: { contactOwner: true }
      }),
      testEmployee('he', 'He Xiaoman', { role: 'member', departmentId: 'market' })
    ],
    departments: [testDepartment('market', 'Marketing', 'lin')]
  })
  useAppStore.setState({ activeView: 'ztc-dashboard', ztcDashboardSection: 'org' })
  Element.prototype.scrollIntoView = vi.fn()
  window.matchMedia = (query) => {
    const list = realMatchMedia.call(window, query)
    Object.defineProperty(list, 'matches', { value: query === '(min-width: 1330px)' })
    return list
  }
})

afterEach(() => {
  act(() => closePelagoBotSettingsSheet())
  cleanup()
  setEmployeeDrafts({ id: 'he', hostId: 'local' }, { profile: {}, rights: {} })
  resetPelagoOrgStateForTests()
  window.localStorage.removeItem(ORG_PANEL_STATE_STORAGE_KEY)
  window.matchMedia = realMatchMedia
})

function Organization(): React.JSX.Element {
  const bots = useHostBots('local')
  const org = usePelagoOrgState({ hostId: 'local', target: { kind: 'local' } })
  return (
    <PelagoOrgPanel
      hostId="local"
      target={{ kind: 'local' }}
      bots={bots}
      state={org.state}
      loading={org.loading}
      error={org.error}
      onRefresh={org.refresh}
    />
  )
}

async function showPage(ready = (): HTMLElement | null => person('he')): Promise<void> {
  render(
    <TooltipProvider>
      <ConfirmationDialogProvider>
        <Organization />
        <PelagoBotSettingsSheetHost />
      </ConfirmationDialogProvider>
    </TooltipProvider>
  )
  await waitFor(() => expect(ready()).toBeTruthy())
}

const person = (id: string): HTMLElement | null =>
  document.querySelector(`[data-pelago-org-bot-node="${id}"]`)
const row = (id: string): HTMLElement | null =>
  document.querySelector(`[data-pelago-org-list-bot="${id}"]`)
const shown = (): string | null =>
  document.querySelector('[data-employee-settings]')?.getAttribute('data-employee-settings') ?? null

describe('an employee’s settings on the Organization page', () => {
  it('stand beside the chart, which stays in reach and marks the employee', async () => {
    await showPage()
    fireEvent.click(person('he')!)
    await waitFor(() => expect(shown()).toBe('he'))
    expect(document.querySelector('[data-employee-drawer="docked"]')).toBeTruthy()
    expect(document.querySelector('[data-slot="sheet-overlay"]')).toBeNull()
    expect(person('he')!.closest('[aria-hidden="true"]')).toBeNull()
    expect(person('he')!.className).toContain('ring-primary/40')

    // A press on the chart does not close them; another employee takes their place.
    fireEvent.pointerDown(person('lin')!)
    expect(shown()).toBe('he')
    fireEvent.click(person('lin')!)
    await waitFor(() => expect(shown()).toBe('lin'))
    expect(person('lin')!.className).toContain('ring-primary/40')
  })

  it('open from the list too, on the profile or, from the mark of own permissions, on those', async () => {
    window.localStorage.setItem(ORG_PANEL_STATE_STORAGE_KEY, JSON.stringify({ viewMode: 'list' }))
    await showPage(() => row('he'))
    fireEvent.click(within(row('he')!).getByRole('button', { name: 'Employee settings' }))
    await waitFor(() => expect(shown()).toBe('he'))
    expect(screen.getByRole('tab', { selected: true }).textContent).toBe('Profile')
    expect(row('he')!.className).toContain('ring-primary/50')
    fireEvent.click(within(row('lin')!).getByRole('button', { name: '1 overrides' }))
    await waitFor(() => expect(shown()).toBe('lin'))
    expect(screen.getByRole('tab', { selected: true }).textContent).toBe('Permissions')
  })

  it('give focus back to the employee in the chart', async () => {
    await showPage()
    person('he')!.focus()
    fireEvent.click(person('he')!)
    await waitFor(() => expect(shown()).toBe('he'))
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(shown()).toBeNull())
    await waitFor(() => expect(document.activeElement).toBe(person('he')))
  })

  it('ask when the page is left with unsaved changes, and stay when they are kept', async () => {
    await showPage()
    fireEvent.click(person('he')!)
    await waitFor(() => expect(shown()).toBe('he'))
    await waitFor(() =>
      expect(
        screen.getByRole<HTMLInputElement>('textbox', { name: 'Level (optional)' }).disabled
      ).toBe(false)
    )
    fireEvent.change(screen.getByRole('textbox', { name: 'Level (optional)' }), {
      target: { value: 'P7' }
    })
    act(() => useAppStore.setState({ ztcDashboardSection: 'cards' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Keep editing' }))
    expect(shown()).toBe('he')
    // No chart is beside them any more, so they cover the page as elsewhere.
    expect(document.querySelector('[data-employee-drawer="over"]')).toBeTruthy()
  })

  it('close with the page when nothing is unsaved', async () => {
    await showPage()
    act(() => openBotSettings('he'))
    await waitFor(() => expect(shown()).toBe('he'))
    act(() => useAppStore.setState({ ztcDashboardSection: 'cards' }))
    await waitFor(() => expect(shown()).toBeNull())
  })
})
