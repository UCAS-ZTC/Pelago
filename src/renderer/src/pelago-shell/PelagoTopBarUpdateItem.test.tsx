// @vitest-environment happy-dom
// A new version waits in the title bar and covers nothing until the reader opens it.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { UpdateCard } from '@/components/maintenance/update-card/UpdateCard'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store/index'
import type { UpdateStatus } from '../../../shared/updater/update-status-types'
import { PelagoTopBarUpdateItem } from './PelagoTopBarUpdateItem'
import { computePelagoTopBarBudget } from './pelago-topbar-context'
import { resolvePelagoUpdateItemKind } from './pelago-update-item-model'

vi.mock('@/hooks/theme/usePrefersReducedMotion', () => ({ usePrefersReducedMotion: () => true }))

const setUi = vi.fn().mockResolvedValue(undefined)
const available: UpdateStatus = { state: 'available', version: '0.2.1', changelog: null }
const itemName = 'v0.2.1 is available. See what is new and update'
const card = (): HTMLElement | null => screen.queryByRole('complementary')
const item = (): HTMLElement | null => screen.queryByRole('button', { name: itemName })
const receive = (status: UpdateStatus): void =>
  act(() => useAppStore.getState().setUpdateStatus(status))

beforeEach(() => {
  setUi.mockClear()
  Object.assign(window, {
    api: {
      ui: { set: setUi },
      updater: {
        download: vi.fn().mockResolvedValue(undefined),
        dismissAvailableUpdate: vi.fn().mockResolvedValue(undefined),
        dismissNudge: vi.fn().mockResolvedValue(undefined)
      }
    }
  })
  useAppStore.setState({
    updateStatus: { state: 'idle' },
    updateDetailsOpen: false,
    updateCardCollapsed: false,
    updateUserInitiatedCycle: false,
    dismissedUpdateVersion: null
  })
  render(
    <TooltipProvider>
      <PelagoTopBarUpdateItem size="full" />
      <UpdateCard />
    </TooltipProvider>
  )
})
afterEach(cleanup)

describe('update item in the title bar', () => {
  it('announces a new version without opening a card', () => {
    receive({ state: 'checking' })
    receive(available)
    expect(screen.getByText('v0.2.1 available')).toBeTruthy()
    expect(item()?.getAttribute('aria-expanded')).toBe('false')
    expect(card()).toBeNull()
  })

  it('opens the card with the note on running work, moves the keyboard there and remembers dismissal on close', () => {
    receive(available)
    item()!.focus()
    fireEvent.click(item()!)
    expect(document.activeElement).toBe(card())
    expect(card()!.textContent).toContain("won't be interrupted during the update")
    fireEvent.keyDown(card()!, { key: 'Escape' })
    expect(card()).toBeNull()
    expect(setUi).toHaveBeenCalledWith({ dismissedUpdateVersion: '0.2.1' })
    expect(item()).toBeNull()

    setUi.mockClear()
    receive({ ...available, version: '0.2.2' })
    fireEvent.click(
      screen.getByRole('button', { name: 'v0.2.2 is available. See what is new and update' })
    )
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss update' }))
    expect(card()).toBeNull()
    expect(setUi).toHaveBeenCalledWith({ dismissedUpdateVersion: '0.2.2' })
    expect(
      screen.queryByRole('button', { name: 'v0.2.2 is available. See what is new and update' })
    ).toBeNull()
  })

  it('stays away for a version the reader put to rest, and comes back for the next one', () => {
    receive(available)
    fireEvent.click(screen.getByRole('button', { name: 'Do not show this version again' }))
    expect(setUi).toHaveBeenCalledWith({ dismissedUpdateVersion: '0.2.1' })
    expect(item()).toBeNull()
    receive({ state: 'checking' })
    receive(available)
    expect(item()).toBeNull()
    expect(card()).toBeNull()
    receive({ ...available, version: '0.2.2' })
    expect(screen.getByText('v0.2.2 available')).toBeTruthy()
  })

  it('opens the answer to a check the reader started, also for a version put to rest', () => {
    act(() => useAppStore.setState({ dismissedUpdateVersion: '0.2.1' }))
    receive({ state: 'checking', userInitiated: true })
    receive(available)
    expect(card()).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss update' }))
    expect(card()).toBeNull()
    expect(item()).toBeNull()
  })

  it('keeps a started download small and lets it go into the title bar', () => {
    receive(available)
    receive({ state: 'downloading', version: '0.2.1', percent: 40 })
    expect(card()!.className).toContain('w-72')
    fireEvent.click(screen.getByRole('button', { name: 'Minimize' }))
    expect(card()).toBeNull()
    fireEvent.click(screen.getByText('Downloading 40%'))
    expect(card()).toBeTruthy()
  })
})

describe('update item rules', () => {
  it.each<[string, UpdateStatus, string | null]>([
    ['quiet failed check', { state: 'error', message: 'offline' }, null],
    ['failed check by hand', { state: 'error', message: 'offline', userInitiated: true }, 'failed'],
    ['failed download', { state: 'error', message: 'x', version: '0.2.1' }, 'failed'],
    ['downloaded', { state: 'downloaded', version: '0.2.1' }, 'ready'],
    ['required', { state: 'downloaded', version: '0.2.1', requiredByTeam: true }, null],
    ['automatic', { ...available, automaticDownload: true }, null],
    ['latest', { state: 'not-available', userInitiated: true }, null]
  ])('%s', (_name, status, kind) => {
    expect(resolvePelagoUpdateItemKind(status, null, false)).toBe(kind)
  })

  it.each([
    [1100, 'full'],
    [640, 'compact'],
    [400, 'icon']
  ])('at %i px takes the room of one version item', (headerInnerWidth, size) => {
    const base = {
      headerInnerWidth,
      activeView: 'ztc-dashboard' as const,
      ztcSection: 'overview' as never,
      multiHost: false
    }
    const both = computePelagoTopBarBudget({
      ...base,
      showWhatsNewPill: true,
      showUpdateItem: true
    })
    const update = computePelagoTopBarBudget({
      ...base,
      showWhatsNewPill: false,
      showUpdateItem: true
    })
    expect(both.updateItemSize).toBe(size)
    expect(both.extraRightReserve).toBe(update.extraRightReserve)
    expect(computePelagoTopBarBudget({ ...base, showWhatsNewPill: true }).updateItemSize).toBeNull()
  })
})
