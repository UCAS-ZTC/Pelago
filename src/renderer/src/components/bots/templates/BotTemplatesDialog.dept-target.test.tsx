// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store'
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
  useAppStore.getState().closeModal()
})

afterEach(() => {
  cleanup()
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
})
