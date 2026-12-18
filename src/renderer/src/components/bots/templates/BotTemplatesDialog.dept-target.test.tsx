// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store'
import { BOT_TEMPLATES } from '../../../../../shared/bots/bot-templates'
import type { BotCreateHost } from '../bot-create-hosts'
import { canonicalizeAllowedHostKey, filterAllowedBotCreateHosts } from '../bot-create-host-filter'
import {
  isTargetDepartmentHostAllowed,
  readModalTargetDepartment
} from '../PelagoNewBotDepartmentBanner'
import { openBotTemplates } from './bot-templates-open'
import BotTemplatesDialog from './BotTemplatesDialog'

vi.mock('@/lib/bot-catalog', () => ({
  useBots: () => [],
  useHostBots: () => []
}))

beforeEach(() => {
  globalThis.ResizeObserver = class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  } as unknown as typeof ResizeObserver
  Element.prototype.scrollIntoView = vi.fn()
  useAppStore.setState((state) => ({
    settings: state.settings
      ? { ...state.settings, pelagoCloudCompatEnabled: false }
      : // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: partial test settings stub.
        ({ pelagoCloudCompatEnabled: false } as unknown as typeof state.settings)
  }))
  useAppStore.getState().closeModal()
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  useAppStore.getState().closeModal()
})

describe('BotTemplatesDialog with department target (v0.1.16 crash regression)', () => {
  it('mounts cleanly with department modalData without Zustand getSnapshot infinite loop and lets user detach', () => {
    act(() => {
      openBotTemplates(undefined, {
        departmentId: 'dept-ops',
        departmentName: '运营部',
        hostId: 'local'
      })
    })

    const { unmount } = render(
      <TooltipProvider>
        <BotTemplatesDialog />
      </TooltipProvider>
    )

    expect(screen.getByText(/运营部/)).toBeTruthy()
    const detachBtn = screen.getByRole('button', { name: /Detach from department/i })
    fireEvent.click(detachBtn)
    expect(screen.queryByRole('button', { name: /Detach from department/i })).toBeNull()

    // Updating modalData to another department resets the detached state cleanly.
    act(() => {
      openBotTemplates(undefined, {
        departmentId: 'dept-growth',
        departmentName: '增长部',
        hostId: 'local'
      })
    })
    expect(screen.getByText(/增长部/)).toBeTruthy()

    unmount()
  })

  it('fails closed on host allowlists and canonicalizes department target hosts without falling back to local', () => {
    const t = (_key: string, fallback: string) => fallback
    const allHosts: BotCreateHost[] = [
      { hostId: 'local', label: 'Local Windows', platform: 'win32' },
      { hostId: 'runtime:wsl%3AUbuntu', label: 'Ubuntu WSL', environmentId: 'wsl:Ubuntu' },
      { hostId: 'ssh:box-1', label: 'Box 1', blocked: 'needs-server' }
    ]

    // Unencoded WSL host spelling canonicalizes and matches runtime:wsl%3AUbuntu.
    const parsedDept = readModalTargetDepartment({
      departmentId: 'dept-ops',
      departmentName: '运营部',
      targetHostId: 'runtime:wsl:Ubuntu'
    })
    expect(parsedDept).toEqual({
      deptId: 'dept-ops',
      name: '运营部',
      hostId: 'runtime:wsl%3AUbuntu'
    })
    expect(
      filterAllowedBotCreateHosts(
        allHosts,
        canonicalizeAllowedHostKey(['runtime:wsl:Ubuntu']),
        'runtime:wsl%3AUbuntu',
        undefined,
        t
      )
    ).toEqual([allHosts[1]])

    // Unpaired/offline remote host NEVER fails open to local.
    const offlineOnly = filterAllowedBotCreateHosts(
      allHosts,
      canonicalizeAllowedHostKey(['runtime:env-offline']),
      'runtime:env-offline',
      undefined,
      t
    )
    expect(offlineOnly).toHaveLength(1)
    expect(offlineOnly[0]?.hostId).toBe('runtime:env-offline')
    expect(offlineOnly[0]?.blocked).toBe('offline')

    // Explicit empty allowlist NEVER fails open to local or all hosts.
    const emptyOnly = filterAllowedBotCreateHosts(
      allHosts,
      canonicalizeAllowedHostKey([]),
      'local',
      undefined,
      t
    )
    expect(emptyOnly).toHaveLength(1)
    expect(emptyOnly[0]?.blocked).toBe('offline')

    // Hostless department modalData fails closed; cross-host mismatch is rejected.
    expect(
      readModalTargetDepartment({ departmentId: 'dept-ops', departmentName: '运营部' })
    ).toBeNull()
    expect(
      isTargetDepartmentHostAllowed('local', {
        deptId: 'dept-ops',
        hostId: 'runtime:env-offline'
      })
    ).toBe(false)
    expect(
      isTargetDepartmentHostAllowed('runtime:wsl%3AUbuntu', {
        deptId: 'dept-ops',
        hostId: 'runtime:wsl:Ubuntu'
      })
    ).toBe(true)
  })

  it('hides cloud share link button and cloud-only templates when pelagoCloudCompatEnabled is false', () => {
    act(() => {
      openBotTemplates()
    })
    const { unmount } = render(
      <TooltipProvider>
        <BotTemplatesDialog />
      </TooltipProvider>
    )

    expect(screen.queryByRole('button', { name: /From a link/i })).toBeNull()
    const options = screen.getAllByRole('option')
    const expectedLocalCount = BOT_TEMPLATES.filter(
      (tpl) => !tpl.connectors.some((c) => c === 'slack' || c === 'linear' || c === 'github')
    ).length
    expect(expectedLocalCount).toBeGreaterThanOrEqual(21)
    expect(options).toHaveLength(expectedLocalCount)
    // Cloud-only templates requiring GitHub/Slack/Linear must not appear.
    expect(screen.queryByText('Pull request review')).toBeNull()
    expect(screen.queryByText('Support triage')).toBeNull()
    // 100%-local Pelago templates and local BYO Google templates remain visible.
    expect(screen.getAllByText('Executive secretary').length).toBeGreaterThan(0)
    expect(screen.getAllByText('Email digest').length).toBeGreaterThan(0)

    unmount()
  })

  it('shows cloud share link button and cloud templates when pelagoCloudCompatEnabled is true', () => {
    useAppStore.setState((state) => ({
      settings: state.settings
        ? { ...state.settings, pelagoCloudCompatEnabled: true }
        : // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: partial test settings stub.
          ({ pelagoCloudCompatEnabled: true } as unknown as typeof state.settings)
    }))
    act(() => {
      openBotTemplates()
    })
    const { unmount } = render(
      <TooltipProvider>
        <BotTemplatesDialog />
      </TooltipProvider>
    )

    expect(screen.getByRole('button', { name: /From a link/i })).toBeTruthy()
    expect(screen.getAllByRole('option')).toHaveLength(BOT_TEMPLATES.length)
    expect(screen.getAllByText('Pull request review').length).toBeGreaterThan(0)

    unmount()
  })

  it('[P1 A-09a] prefills Name (not Purpose) when creating a blank employee from an unmatched search query', () => {
    vi.stubGlobal('api', {
      preflight: { detectAgents: async () => ['pelago-direct'] }
    })
    act(() => {
      openBotTemplates()
    })
    const { unmount } = render(
      <TooltipProvider>
        <BotTemplatesDialog />
      </TooltipProvider>
    )

    fireEvent.change(screen.getByRole('textbox', { name: /Search templates/i }), {
      target: { value: '首席财务官' }
    })
    fireEvent.click(screen.getByRole('button', { name: /Blank bot for “首席财务官”/i }))

    const nameInput = screen.getByLabelText('Name') as HTMLInputElement
    expect(nameInput.value).toBe('首席财务官')
    const identityInput = screen.queryByRole('textbox', { name: /Identity/i }) as
      | HTMLTextAreaElement
      | null
    if (identityInput) {
      expect(identityInput.value).toBe('')
    }

    unmount()
  })
})
