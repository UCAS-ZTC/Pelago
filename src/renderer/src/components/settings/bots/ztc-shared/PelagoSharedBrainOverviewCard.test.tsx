// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { PelagoSharedBrainOverviewCard } from './PelagoSharedBrainOverviewCard'

const FOLDER = 'C:\\Users\\mei\\.pelago\\bots\\_shared'
const openInFileManager = vi.fn(async () => ({ ok: true }))

beforeEach(() => {
  vi.stubGlobal('api', { shell: { openInFileManager } })
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  openInFileManager.mockClear()
})

const card = (isLocalHost: boolean) =>
  render(
    <PelagoSharedBrainOverviewCard
      factCount={1}
      topicCount={2}
      sharedSkillCount={3}
      folder={FOLDER}
      isLocalHost={isLocalHost}
    />
  )

it('opens the folder; the path stands only in the tooltip', () => {
  const { container } = card(true)
  const button = screen.getByRole('button', { name: /open folder/i })
  expect(container.textContent).not.toContain('bots')
  expect(button.getAttribute('title')).toBe(FOLDER)
  fireEvent.click(button)
  expect(openInFileManager).toHaveBeenCalledWith(FOLDER, 'local')
})

it('offers no button for a folder on another computer', () => {
  card(false)
  expect(screen.queryByRole('button', { name: /open folder/i })).toBeNull()
  expect(screen.getByTitle(FOLDER)).toBeTruthy()
})
