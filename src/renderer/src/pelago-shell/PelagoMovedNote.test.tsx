// @vitest-environment happy-dom
// Who comes by a former name or an old link reads once where the page is now, for 30 days.
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { openPageOfFormerSettings } from '@/components/settings/navigation/open-whole-page'
import { useAppStore } from '@/store/index'
import { clearMovedPageNote, noteMovedPage } from './pelago-moved-note'
import { noteFormerName } from './pelago-former-names'
import { showPelagoPlace } from './pelago-page-places'
import { PelagoPageTabs } from './PelagoPageTabs'

const english = ((_key: string, fallback: string) => fallback) as never
const before = useAppStore.getState()
const DAY = 86_400_000
const note = (): string | undefined =>
  document.querySelector('[data-pelago-moved-note]')?.textContent ?? undefined

beforeEach(() => window.localStorage.clear())
afterEach(() => {
  cleanup()
  clearMovedPageNote()
  useAppStore.setState(before, true)
})

it('follows a former name in a search, and goes with the next page', () => {
  showPelagoPlace('tools')
  noteFormerName('tools and k', 'tools', english)
  render(<PelagoPageTabs />)
  expect(note()).toBe('“Tools and keys” has moved to Models & Tools › Tools')
  act(() => showPelagoPlace('models'))
  expect(note()).toBeUndefined()
  act(() => showPelagoPlace('tools'))
  expect(note()).toBeUndefined()
})

it.each(['tools', 'password', 'T'])('says nothing for a name of today or another word: %s', (typed) => {
  showPelagoPlace('tools')
  noteFormerName(typed, 'tools', english)
  render(<PelagoPageTabs />)
  expect(note()).toBeUndefined()
})

it('follows a link into a part of Settings that is gone', async () => {
  openPageOfFormerSettings({ pane: 'mcp-servers', repoId: null })
  render(<PelagoPageTabs />)
  expect((await screen.findByRole('status')).textContent).toBe(
    '“Connected tools” has moved to Models & Tools › Tools'
  )
})

it('ends after 30 days', () => {
  showPelagoPlace('tools')
  const start = Date.now()
  noteMovedPage('Integrations', 'tools', start)
  clearMovedPageNote()
  noteMovedPage('Integrations', 'tools', start + 29 * DAY)
  render(<PelagoPageTabs />)
  expect(note()).toContain('Integrations')
  act(() => clearMovedPageNote())
  act(() => noteMovedPage('Integrations', 'tools', start + 31 * DAY))
  expect(note()).toBeUndefined()
})
