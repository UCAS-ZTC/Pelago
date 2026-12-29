// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../shared/bot-types'
import { LOCAL_EXECUTION_HOST_ID } from '../../../shared/execution-host/execution-host'

const mocks = vi.hoisted(() => ({ callBotRpc: vi.fn(), open: vi.fn(), status: 'idle' }))

vi.mock('@/lib/bot-hosts', () => ({
  callBotRpc: (...args: unknown[]) => mocks.callBotRpc(...args),
  useStableBotRef: (bot: unknown) => bot
}))
vi.mock('@/i18n/use-translate', () => ({
  useTranslate: () => (_key: string, fallback: string) => fallback,
  useIntlLocale: () => 'en'
}))
vi.mock('@/lib/safe-deliverable-file-open', () => ({
  openLocalDeliverableOrReveal: (path: string) => mocks.open(path),
  revealLocalFileInManager: async () => true,
  formatCompactFileSize: (size: number) => `${size} B`
}))
vi.mock('./PelagoSidebarRosterRows', () => ({ useBotLiveStatus: () => mocks.status }))

import { PelagoEmployeeRecentFiles } from './PelagoEmployeeRecentFiles'

const BOT = { id: 'bot-4', hostId: LOCAL_EXECUTION_HOST_ID } as unknown as Bot
const slides = {
  relativePath: 'sales.pptx',
  name: 'sales.pptx',
  sizeBytes: 14850,
  updatedAt: Date.UTC(2026, 11, 28, 8),
  fullPath: 'C:\\home\\bot-4\\sales.pptx',
  zone: 'channel'
}

describe('PelagoEmployeeRecentFiles', () => {
  beforeEach(() => {
    mocks.status = 'idle'
    mocks.open.mockReset().mockResolvedValue(true)
    mocks.callBotRpc.mockReset().mockResolvedValue({ files: [slides], truncated: false })
  })
  afterEach(cleanup)

  it('lists a file the employee made in a chat, and a click opens it', async () => {
    render(<PelagoEmployeeRecentFiles bot={BOT} offline={false} />)
    fireEvent.click(await screen.findByText('sales.pptx'))
    await waitFor(() => expect(mocks.open).toHaveBeenCalledWith(slides.fullPath))
    expect(mocks.callBotRpc).toHaveBeenCalledWith(BOT, 'bots.files.recent', { botId: 'bot-4' })
  })

  it('looks again when the employee has finished a turn', async () => {
    mocks.status = 'working'
    mocks.callBotRpc.mockResolvedValueOnce({ files: [], truncated: false })
    const view = render(<PelagoEmployeeRecentFiles bot={BOT} offline={false} />)
    await screen.findByText(/No files yet/)
    mocks.status = 'idle'
    view.rerender(<PelagoEmployeeRecentFiles bot={BOT} offline={false} />)
    await screen.findByText('sales.pptx')
  })

  it('says so when the files cannot be listed', async () => {
    mocks.callBotRpc.mockRejectedValue(new Error('unknown method'))
    render(<PelagoEmployeeRecentFiles bot={BOT} offline={false} />)
    await screen.findByText(/Could not list the files/)
  })
})
