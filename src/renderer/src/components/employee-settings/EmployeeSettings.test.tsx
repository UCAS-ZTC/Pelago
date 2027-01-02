// @vitest-environment happy-dom
// An employee's settings in their real drawer with the real stores; only the computer behind the RPC is a stand-in.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openBotSettings } from '@/components/bots/bot-settings-open'
import { setBotSettingsPlace } from '@/components/bots/settings-view/bot-settings-place'
import { ConfirmationDialogProvider } from '@/components/dismiss/confirmation/confirmation-dialog'
import { resetPelagoOrgStateForTests } from '@/components/pelago-org/use-pelago-org-state'
import { askSettingsDraftGuard } from '@/components/settings/page/settings-leave-guard'
import { TooltipProvider } from '@/components/ui/tooltip'
import { closePelagoBotSettingsSheet } from '@/pelago-shell/pelago-context-drawer-events'
import { PelagoBotSettingsSheetHost } from '@/pelago-shell/PelagoBotSettingsSheetHost'
import { useAppStore } from '@/store'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import {
  type EmployeeHost,
  startEmployeeHost,
  testDepartment,
  testEmployee
} from './employee-host.test-fixture'
import { setEmployeeDrafts } from './employee-settings-drafts'
import { EmployeeSettings } from './EmployeeSettings'

vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), {
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn(),
    dismiss: vi.fn()
  })
}))

const initialStore = useAppStore.getState()
let host: EmployeeHost

beforeEach(() => {
  useAppStore.setState(initialStore, true)
  host = startEmployeeHost({
    bots: [
      testEmployee('zhou', 'Zhou Ning', { role: 'chief' }),
      testEmployee('lin', 'Lin Xia', {
        role: 'lead',
        departmentId: 'market',
        level: 'M2',
        authority: { allowShellEventRules: true }
      }),
      testEmployee('he', 'He Xiaoman', { role: 'member', departmentId: 'market' })
    ],
    departments: [testDepartment('market', 'Marketing', 'lin'), testDepartment('ops', 'Operations', null)]
  })
})

afterEach(() => {
  act(() => {
    closePelagoBotSettingsSheet()
    setBotSettingsPlace('page', null)
  })
  cleanup()
  for (const id of ['zhou', 'lin', 'he']) {
    setEmployeeDrafts({ id, hostId: 'local' }, { profile: {}, rights: {} })
  }
  resetPelagoOrgStateForTests()
})

async function openDrawer(...args: Parameters<typeof openBotSettings>): Promise<HTMLElement> {
  render(
    <TooltipProvider>
      <ConfirmationDialogProvider>
        <button type="button">Opener</button>
        <PelagoBotSettingsSheetHost />
      </ConfirmationDialogProvider>
    </TooltipProvider>
  )
  screen.getByRole('button', { name: 'Opener' }).focus()
  act(() => openBotSettings(...args))
  const drawer = await screen.findByRole('dialog')
  expect(within(drawer).getByRole('button', { name: 'Assign a task', hidden: true })).toBeTruthy()
  // The company is read: what belongs to it can be changed.
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
  return drawer
}

const tab = (name: RegExp): HTMLElement => screen.getByRole('tab', { name })
const pick = (name: RegExp): void => {
  const trigger = tab(name)
  fireEvent.mouseDown(trigger, { button: 0 })
}
const field = (name: string): HTMLInputElement => screen.getByRole('textbox', { name })
const type = (name: string, value: string): void => {
  fireEvent.change(field(name), { target: { value } })
}
const save = async (): Promise<void> => {
  fireEvent.click(screen.getByRole('button', { name: 'Save' }))
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Save' })).toBeNull())
}
const escape = (): void => {
  fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' })
}

describe('what a tab saves', () => {
  it('sends only the changed profile fields, and clears the department the head leaves', async () => {
    await openDrawer('lin')
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull()
    type('Title (optional)', ' Brand lead ')
    fireEvent.click(screen.getByRole('combobox', { name: 'Department' }))
    fireEvent.click(await screen.findByRole('option', { name: 'Operations' }))
    await save()
    expect(host.writes).toEqual([
      {
        method: 'bots.org.departments.upsert',
        params: { deptId: 'market', name: 'Marketing', headBotId: null }
      },
      {
        method: 'bots.org.assign',
        params: { botId: 'lin', title: 'Brand lead', departmentId: 'ops' }
      }
    ])
    expect(host.bot('lin').org).toMatchObject({
      role: 'lead',
      level: 'M2',
      title: 'Brand lead',
      departmentId: 'ops',
      authority: { allowShellEventRules: true }
    })
    expect(host.department('market').headBotId).toBeNull()
    expect(field('Title (optional)').value).toBe('Brand lead')
  })

  it('puts the former chief in second place, and then asks for neither department nor reporting line', async () => {
    await openDrawer('he')
    fireEvent.click(screen.getByRole('radio', { name: 'Executive Coordinator' }))
    expect(screen.queryByRole('combobox', { name: 'Department' })).toBeNull()
    await save()
    expect(host.writes).toEqual([
      {
        method: 'bots.org.assign',
        params: {
          botId: 'he',
          role: 'chief',
          departmentId: null,
          managerBotId: null,
          demoteExistingChief: true
        }
      }
    ])
    expect(host.bot('zhou').org).toMatchObject({ role: 'lead', managerBotId: 'he' })
    expect(screen.queryByRole('button', { name: /^Set as/ })).toBeNull()
    expect(screen.queryByRole('combobox', { name: 'Reporting Line' })).toBeNull()
  })

  it('keeps the refused name with its reason while the rest is saved', async () => {
    await openDrawer('he')
    host.refuse('bots.update', { code: 'bot_name_taken', message: 'bot_name_taken' })
    type('Name', 'Lin Xia')
    type('Level (optional)', 'P6')
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect((await screen.findByRole('alert')).textContent).toContain('already has that name')
    expect(host.bot('he').org?.level).toBe('P6')
    expect(host.bot('he').name).toBe('He Xiaoman')
    expect(field('Name').value).toBe('Lin Xia')
    expect(screen.getByText('Unsaved changes')).toBeTruthy()

    host.refuse('bots.update', null)
    await save()
    expect(host.writes.at(-1)).toEqual({
      method: 'bots.update',
      params: { botId: 'he', updates: { name: 'Lin Xia' } }
    })
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('keeps a name for the department of somebody who is in none of the company', async () => {
    await openDrawer('he')
    expect(screen.queryByRole('textbox', { name: 'Department name (optional)' })).toBeNull()
    act(() => host.writeElsewhere('he', { org: { role: 'member', departmentId: null } }))
    await waitFor(() => expect(field('Department name (optional)').disabled).toBe(false))
    type('Department name (optional)', ' Front desk ')
    await save()
    expect(host.writes).toEqual([
      { method: 'bots.org.assign', params: { botId: 'he', department: 'Front desk' } }
    ])
    expect(host.bot('he').org?.department).toBe('Front desk')
  })

  it('does not send an empty name', async () => {
    await openDrawer('he')
    type('Name', '  ')
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect((await screen.findByRole('alert')).textContent).toBe('Enter a name.')
    expect(host.writes).toEqual([])
  })

  it('saves the permission switches apart from the profile, over the ones set before', async () => {
    await openDrawer('lin')
    type('Level (optional)', 'M3')
    pick(/^Permissions/)
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull()
    const ask = screen.getByRole('switch', { name: /Turn to you directly/ })
    fireEvent.click(ask)
    // What the position gives anyway is no choice of its own.
    const manage = screen.getByRole('switch', { name: /Set up their team members/ })
    fireEvent.click(manage)
    fireEvent.click(manage)
    await save()
    expect(host.writes).toEqual([
      {
        method: 'bots.org.assign',
        params: { botId: 'lin', authority: { allowShellEventRules: true, contactOwner: true } }
      }
    ])
    expect(document.querySelector('[data-employee-settings-unsaved="profile"]')).toBeTruthy()
    expect(document.querySelector('[data-employee-settings-unsaved="permissions"]')).toBeNull()
    pick(/^Profile/)
    expect(field('Level (optional)').value).toBe('M3')
  })

  it('keeps refused permissions with the reason', async () => {
    await openDrawer('he')
    pick(/^Permissions/)
    host.refuse('bots.org.assign', { code: 'permission_denied', message: 'Only the owner may.' })
    fireEvent.click(screen.getByRole('switch', { name: /Change the rules in Event Links/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect((await screen.findByRole('alert')).textContent).toContain('Only the owner may.')
    expect(
      screen.getByRole('switch', { name: /Change the rules in Event Links/ }).getAttribute('aria-checked')
    ).toBe('true')
  })

  it('sends everything else at once, without a footer', async () => {
    await openDrawer('he')
    fireEvent.click(screen.getByRole('switch', { name: 'Task complete' }))
    await waitFor(() => expect(host.bot('he').notifications.taskComplete).toBe(false))
    pick(/^Permissions/)
    fireEvent.click(screen.getByRole('combobox', { name: 'Operation permission' }))
    fireEvent.click(await screen.findByRole('option', { name: 'Same as chats' }))
    await waitFor(() => expect(host.bot('he').permissionMode ?? null).toBeNull())
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull()
    for (const name of [/^Runtime/, /^Tools & skills/, /^Memory/, /^Schedule/]) {
      pick(name)
      expect(document.querySelector('[data-slot="employee-settings-footer"]')).toBeNull()
    }
    const lookAround = screen.getByRole('switch', { name: 'Look around' })
    const before = lookAround.getAttribute('aria-checked') === 'true'
    fireEvent.click(lookAround)
    await waitFor(() => expect(host.bot('he').lookAround?.on).toBe(!before))
  })
})

describe('the head of the drawer', () => {
  it('says who they are and who they report to, and changes their picture, work and position at once', async () => {
    const drawer = await openDrawer('he')
    expect(within(drawer).getByText('Marketing · Reports to Team Lead Lin Xia')).toBeTruthy()
    expect(within(drawer).getByRole('button', { name: /Edit bot picture/i })).toBeTruthy()
    expect(within(drawer).getByRole('button', { name: 'Direct Chat' })).toBeTruthy()

    fireEvent.click(within(drawer).getByRole('button', { name: 'Pause bot' }))
    await waitFor(() => expect(host.bot('he').paused).toBe(true))
    await within(drawer).findByRole('button', { name: 'Resume bot' })
    expect(
      within(drawer).getByRole('button', { name: 'Assign a task' }).hasAttribute('disabled')
    ).toBe(true)

    // An older position still unsaved must not take the new one back.
    type('Level (optional)', 'P9')
    fireEvent.click(screen.getByRole('radio', { name: 'Team Lead' }))
    fireEvent.click(within(drawer).getByRole('button', { name: 'Set as Executive Coordinator' }))
    await waitFor(() => expect(host.bot('he').org?.role).toBe('chief'))
    expect(host.bot('zhou').org).toMatchObject({ role: 'lead', managerBotId: 'he' })
    await waitFor(() => expect(within(drawer).getByText('Reports to Founder')).toBeTruthy())
    expect(field('Level (optional)').value).toBe('P9')
    expect(
      screen.getByRole('radio', { name: 'Executive Coordinator' }).getAttribute('aria-checked')
    ).toBe('true')
  })
})

describe('changes from elsewhere', () => {
  it('shows them in untouched fields and leaves touched ones alone', async () => {
    await openDrawer('he')
    type('Level (optional)', 'P7')
    act(() =>
      host.writeElsewhere('he', {
        name: 'He Man',
        org: { role: 'member', departmentId: 'ops', level: 'P5', title: 'Writer' }
      })
    )
    await waitFor(() => expect(field('Title (optional)').value).toBe('Writer'))
    expect(field('Name').value).toBe('He Man')
    expect(screen.getByRole('combobox', { name: 'Department' }).textContent).toContain('Operations')
    expect(field('Level (optional)').value).toBe('P7')
    await save()
    expect(host.writes).toEqual([
      { method: 'bots.org.assign', params: { botId: 'he', level: 'P7' } }
    ])
  })

  it('is no change of the owner when the company is read after the drawer opened', async () => {
    const answer = host.hold('bots.org.state')
    await openDrawer('he')
    expect(screen.getByRole('combobox', { name: 'Department' }).hasAttribute('disabled')).toBe(true)
    act(answer)
    await waitFor(() =>
      expect(screen.getByRole('combobox', { name: 'Department' }).textContent).toContain('Marketing')
    )
    expect(document.querySelector('[data-employee-settings-unsaved]')).toBeNull()
  })

  it('closes when the employee is deleted elsewhere', async () => {
    await openDrawer('he')
    act(() => host.removeElsewhere('he'))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })
})

describe('leaving', () => {
  it('asks once about unsaved changes, and only then', async () => {
    await openDrawer('he')
    type('Level (optional)', 'P7')
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Keep editing' }))
    await waitFor(() => expect(screen.queryByText('Discard unsaved changes?')).toBeNull())
    expect(field('Level (optional)').value).toBe('P7')

    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Discard changes' }))
    await waitFor(() => expect(document.querySelector('[data-employee-settings]')).toBeNull())
    act(() => openBotSettings('he'))
    await waitFor(() => expect(field('Level (optional)').value).toBe(''))
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(document.querySelector('[data-employee-settings]')).toBeNull())
  })

  it('asks before another employee takes the place', async () => {
    await openDrawer('he')
    type('Level (optional)', 'P7')
    act(() => openBotSettings('lin', 'tools'))
    fireEvent.click(await screen.findByRole('button', { name: 'Keep editing' }))
    await waitFor(() => expect(screen.queryByText('Discard unsaved changes?')).toBeNull())
    expect(document.querySelector('[data-employee-settings="he"]')).toBeTruthy()

    act(() => openBotSettings('lin', 'tools'))
    fireEvent.click(await screen.findByRole('button', { name: 'Discard changes' }))
    await waitFor(() => expect(document.querySelector('[data-employee-settings="lin"]')).toBeTruthy())
    expect(screen.getByRole('region', { name: 'Tools' })).toBeTruthy()
  })

  it('goes back to the tab, its place and the row, one step per Escape, and then to the opener', async () => {
    await openDrawer('he', 'tab:tools')
    const scroller = document.querySelector<HTMLElement>('[data-employee-settings-screen="tabs"]')!
    scroller.scrollTop = 140
    const row = screen.getByRole('button', { name: /^Skills/ })
    fireEvent.click(row)
    const skills = await screen.findByRole('region', { name: 'Skills' })
    await waitFor(() => expect(document.activeElement).toBe(skills))
    escape()
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Skills' })).toBeNull())
    expect(tab(/^Tools & skills/).getAttribute('aria-selected')).toBe('true')
    expect(scroller.scrollTop).toBe(140)
    expect(document.activeElement).toBe(row)
    escape()
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Opener' }))
    )
  })

  it('leaves the drawer open when Escape closes a list in it', async () => {
    await openDrawer('he')
    fireEvent.click(screen.getByRole('combobox', { name: 'Department' }))
    fireEvent.keyDown(await screen.findByRole('listbox'), { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull())
    expect(document.querySelector('[data-employee-settings="he"]')).toBeTruthy()
  })
})

describe('in Settings', () => {
  it('asks when Settings is left with unsaved changes', async () => {
    render(
      <TooltipProvider>
        <ConfirmationDialogProvider>
          <EmployeeSettings bot={host.bot('he')} host="page" onExit={vi.fn()} onDeleted={vi.fn()} />
        </ConfirmationDialogProvider>
      </TooltipProvider>
    )
    expect(await askSettingsDraftGuard()).toBe(true)
    await waitFor(() => expect(field('Level (optional)').disabled).toBe(false))
    type('Level (optional)', 'P7')
    let allowed: boolean | null = null
    void askSettingsDraftGuard().then((answer) => (allowed = answer))
    fireEvent.click(await screen.findByRole('button', { name: 'Discard changes' }))
    await waitFor(() => expect(allowed).toBe(true))
    await waitFor(() => expect(field('Level (optional)').value).toBe(''))
  })

  it('asks before a link opens another employee there', async () => {
    useAppStore.setState({ activeView: 'settings' })
    act(() => openBotSettings('he'))
    render(
      <TooltipProvider>
        <ConfirmationDialogProvider>
          <EmployeeSettings bot={host.bot('he')} host="page" onExit={vi.fn()} onDeleted={vi.fn()} />
        </ConfirmationDialogProvider>
      </TooltipProvider>
    )
    await waitFor(() => expect(field('Level (optional)').disabled).toBe(false))
    type('Level (optional)', 'P7')
    act(() => openBotSettings('he', 'tab:runtime'))
    expect(tab(/^Runtime/).getAttribute('aria-selected')).toBe('true')
    act(() => openBotSettings('lin'))
    fireEvent.click(await screen.findByRole('button', { name: 'Keep editing' }))
    await waitFor(() => expect(screen.queryByText('Discard unsaved changes?')).toBeNull())
    expect(useAppStore.getState().settingsNavigationTarget?.sectionId).toBe('he')
    act(() => openBotSettings('lin'))
    fireEvent.click(await screen.findByRole('button', { name: 'Discard changes' }))
    await waitFor(() =>
      expect(useAppStore.getState().settingsNavigationTarget?.sectionId).toBe('lin')
    )
  })
})

describe('deleting', () => {
  it('asks with the folder that stays, then leaves their page for Organization', async () => {
    useAppStore.setState({
      activeView: 'terminal',
      activeWorktreeId: folderWorkspaceKey('fw-he')
    })
    await openDrawer('he')
    fireEvent.click(screen.getByRole('button', { name: 'Delete Employee' }))
    expect((await screen.findByText(/stay in \/home\/owner\/\.orca\/bots\/he\./)).textContent).toMatch(
      /scheduled tasks are deleted/
    )
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Delete' }))
    await waitFor(() => expect(document.querySelector('[data-employee-settings]')).toBeNull())
    expect(host.writes).toEqual([{ method: 'bots.delete', params: { botId: 'he' } }])
    await waitFor(() => expect(useAppStore.getState().activeView).toBe('ztc-dashboard'))
    expect(useAppStore.getState().ztcDashboardSection).toBe('org')
  })

  it('stays open when the computer refuses', async () => {
    await openDrawer('he')
    host.refuse('bots.delete', { code: 'bot_busy', message: 'Still at work.' })
    fireEvent.click(screen.getByRole('button', { name: 'Delete Employee' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm Delete' }))
    await waitFor(() => expect(host.writes).toHaveLength(1))
    expect(document.querySelector('[data-employee-settings="he"]')).toBeTruthy()
  })
})
