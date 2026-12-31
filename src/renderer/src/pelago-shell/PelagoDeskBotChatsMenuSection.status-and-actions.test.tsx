// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DropdownMenu, DropdownMenuContent } from '@/components/ui/dropdown-menu'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { Bot } from '../../../shared/bot-types'
import type { BotChatTreeChat } from '../../../shared/bots/bot-chat-tree'
import type { FinishedTaskFoldContext } from '../../../shared/bots/bot-finished-task-chats'

const mocks = vi.hoisted(() => ({
  callRuntimeRpc: vi.fn(async (..._args: unknown[]) => ({
    messageCount: 4,
    sourceTitle: 'Side research'
  })),
  scheduleDelayedUndoDelete: vi.fn(),
  deleteChat: vi.fn(async () => undefined),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
  pendingKeys: new Set<string>()
}))

vi.mock('sonner', () => ({
  toast: {
    success: (...args: unknown[]) => mocks.toastSuccess(...args),
    error: (...args: unknown[]) => mocks.toastError(...args)
  }
}))

vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({
  callRuntimeRpc: (...args: unknown[]) => mocks.callRuntimeRpc(...args)
}))

vi.mock('@/runtime/rpc/targets/runtime-client-target', () => ({
  ipcOrRuntimeTargetForHostId: () => ({ kind: 'local' })
}))

vi.mock('@/lib/bot-host-views', () => ({
  useBotHostOffline: () => false
}))

vi.mock('@/lib/agent-session/chat-deletion/orca-chat-delete', () => ({
  useDeleteOrcaChat: () => mocks.deleteChat,
  useOrcaChatDeleteHostReason: () => null
}))

vi.mock('@/lib/agent-session/chat-deletion/use-delayed-undo-chat-delete', () => ({
  scheduleDelayedUndoDelete: (...args: unknown[]) => mocks.scheduleDelayedUndoDelete(...args),
  usePendingDeletedChatKeys: () => mocks.pendingKeys
}))

import { PelagoDeskBotChatsMenuSection } from './PelagoDeskBotChatsMenuSection'

const bot = {
  id: 'bot-1',
  hostId: 'local',
  name: 'Mia',
  agent: 'pelago-direct',
  folder: 'mia',
  folderWorkspaceId: 'fw-mia',
  chatSessionId: 'sess-home'
} as unknown as Bot

const foldCtx: FinishedTaskFoldContext = {
  now: 3000,
  activeSessionIds: new Set(['sess-home'])
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.pendingKeys = new Set()
})

afterEach(() => {
  cleanup()
})

describe('PelagoDeskBotChatsMenuSection status, unread styling, merge context, and undoable delete (Y15, Y17)', () => {
  const chats: BotChatTreeChat[] = [
    {
      chatId: 'sess-home',
      liveSessionId: 'sess-home',
      title: 'Home Chat',
      origin: 'home',
      closed: false,
      unread: false,
      live: 'replying',
      lastActiveAt: 1000
    } as BotChatTreeChat,
    {
      chatId: 'sess-side',
      liveSessionId: 'sess-side',
      title: 'Side research',
      origin: 'side',
      closed: false,
      unread: true,
      live: 'needs-you',
      lastActiveAt: 2000
    } as BotChatTreeChat
  ]

  it('shows per-chat live status indicators and unread emphasis for employee chats (Y15)', () => {
    render(
      <TooltipProvider>
        <DropdownMenu open>
          <DropdownMenuContent>
            <PelagoDeskBotChatsMenuSection
              bot={bot}
              chats={chats}
              foldCtx={foldCtx}
              activeSessionId="sess-home"
              showFinished={false}
              onToggleFinished={vi.fn()}
            />
          </DropdownMenuContent>
        </DropdownMenu>
      </TooltipProvider>
    )

    const sideItem = document.querySelector('[data-pelago-desk-chat-item="sess-side"]')!
    expect(sideItem).not.toBeNull()
    // Waiting-for-you status dot from BotChatStatusSlot.
    expect(sideItem.querySelector('.bg-agent-question')).not.toBeNull()
    // Unread chat title gets bold styling.
    const sideTitle = screen.getByText('Side research')
    expect(sideTitle.className).toContain('font-semibold')
  })

  it('lets users merge non-home chat context into Home Chat and delete non-home chats with undo while protecting live Home Chat (Y17)', async () => {
    render(
      <TooltipProvider>
        <DropdownMenu open>
          <DropdownMenuContent>
            <PelagoDeskBotChatsMenuSection
              bot={bot}
              chats={chats}
              foldCtx={foldCtx}
              activeSessionId="sess-home"
              showFinished={false}
              onToggleFinished={vi.fn()}
            />
          </DropdownMenuContent>
        </DropdownMenu>
      </TooltipProvider>
    )

    const mergeButtons = screen.getAllByRole('button', { name: 'Merge context into Home Chat' })
    expect(mergeButtons).toHaveLength(1)
    fireEvent.click(mergeButtons[0]!)
    await waitFor(() => {
      expect(mocks.callRuntimeRpc).toHaveBeenCalledWith(
        { kind: 'local' },
        'bots.chat.mergeContext',
        { botId: 'bot-1', sourceSessionId: 'sess-side' }
      )
    })

    const deleteButtons = screen.getAllByRole('button', { name: 'Delete chat' })
    expect(deleteButtons).toHaveLength(1)
    fireEvent.click(deleteButtons[0]!)
    expect(mocks.scheduleDelayedUndoDelete).toHaveBeenCalledWith(
      expect.objectContaining({
        key: 'bot-chat:local:sess-side',
        label: 'Side research'
      })
    )
  })
})
