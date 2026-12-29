// @vitest-environment happy-dom
// Component tests for QuickChatWindowRoot (privacy-first context chip, send, expand)
// and PipMonitorWindowRoot (live frame, animated virtual cursor trail, Emergency Stop, Takeover).
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { QuickChatStateSnapshot } from '../../../../shared/window-surfaces/quick-chat-types'
import type { PipMonitorWindowSnapshot } from '../../../../shared/window-surfaces/pip-monitor-types'
import { QuickChatWindowRoot } from './QuickChatWindowRoot'
import { QuickChatMainBridge } from './QuickChatMainBridge'
import { PipMonitorWindowRoot } from '../pip/PipMonitorWindowRoot'

const bridgeMocks = vi.hoisted(() => ({
  deliverPromptToActiveWorktreeAgent: vi.fn<
    (
      rawText: string,
      options?: { worktreeId?: string | null; mode?: 'send' | 'draft'; switchToTerminalView?: boolean }
    ) => Promise<{ ok: boolean; kind: 'sent' | 'launched' | 'drafted' | 'unavailable'; worktreeId: string | null }>
  >(async () => ({
    ok: true,
    kind: 'sent' as const,
    worktreeId: 'wt-1'
  }))
}))

vi.mock('@/lib/bot-catalog', () => ({
  useBots: () => [],
  openBotHomeTab: vi.fn(async () => true)
}))

vi.mock('@/components/bots/bot-send-failure', () => ({
  botSendFailureText: vi.fn(),
  connectModelFirstText: vi.fn(),
  stopSendWithoutModel: vi.fn(async () => false),
  toastBotSendFailure: vi.fn()
}))

vi.mock('@/pelago-shell/pelago-ide-direct-prompt-delivery', () => ({
  deliverPromptToActiveWorktreeAgent: (
    rawText: string,
    options?: { worktreeId?: string | null; mode?: 'send' | 'draft'; switchToTerminalView?: boolean }
  ) => bridgeMocks.deliverPromptToActiveWorktreeAgent(rawText, options)
}))

vi.mock('@/i18n/use-translate', () => ({
  useTranslate: () => (_key: string, fallback: string) => fallback
}))

vi.mock('@/i18n/i18n', () => ({
  setRendererUiLanguage: vi.fn(async () => {})
}))

function makeQuickChatState(overrides: Partial<QuickChatStateSnapshot> = {}): QuickChatStateSnapshot {
  return {
    visible: true,
    enabled: true,
    shortcut: 'CommandOrControl+Shift+Space',
    shortcutRegistered: true,
    foregroundContextEnabled: false,
    activeContext: { appName: 'VSCode', windowTitle: 'README.md', capturedAt: 1 },
    target: { kind: 'direct-fallback', botId: null, hostId: null, name: 'Pelago Direct' },
    messages: [],
    appearance: {
      theme: 'light',
      shouldUseDarkColors: false,
      palette: 'nebula-aura',
      uiLanguage: 'en',
      reduceVisualEffects: false
    },
    ...overrides
  }
}

function makePipSnapshot(overrides: Partial<PipMonitorWindowSnapshot> = {}): PipMonitorWindowSnapshot {
  return {
    item: {
      id: 'browser:1',
      kind: 'browser',
      title: 'Invoice Portal',
      subtitle: 'https://billing.example.com',
      status: 'active',
      frame: {
        dataUrl: 'data:image/jpeg;base64,AAAA',
        width: 480,
        height: 300,
        capturedAt: 1
      },
      cursorTrail: [
        { x: 0.2, y: 0.3, action: 'move', timestamp: 1 },
        { x: 0.65, y: 0.45, action: 'click', timestamp: 2 }
      ],
      updatedAt: 2
    },
    stackIndex: 0,
    totalCount: 2,
    appearance: {
      theme: 'dark',
      shouldUseDarkColors: true,
      palette: 'nebula-aura',
      uiLanguage: 'en',
      reduceVisualEffects: false
    },
    ...overrides
  }
}

afterEach(cleanup)

describe('QuickChatWindowRoot', () => {
  let state = makeQuickChatState()
  const quickChatMock = {
    getState: vi.fn(async () => state),
    send: vi.fn(async ({ text }: { text: string }) => {
      state = {
        ...state,
        messages: [...state.messages, { id: 'm1', role: 'user', text, createdAt: 1 }]
      }
      return state
    }),
    setContextOptIn: vi.fn(async (enabled: boolean) => {
      state = { ...state, foregroundContextEnabled: enabled }
      return state
    }),
    dismissContext: vi.fn(async () => {
      state = { ...state, activeContext: null }
      return state
    }),
    expand: vi.fn(async () => {}),
    close: vi.fn(async () => {}),
    onStateChanged: vi.fn(() => () => {})
  }

  beforeEach(() => {
    state = makeQuickChatState()
    vi.clearAllMocks()
    ;(window as unknown as { api: Record<string, unknown> }).api = {
      quickChat: quickChatMock
    }
  })

  it('keeps what a click changed when the state read on opening arrives late', async () => {
    const opened = state
    let deliverFirst = (): void => undefined
    quickChatMock.getState.mockImplementationOnce(
      () => new Promise((resolve) => (deliverFirst = () => resolve(opened)))
    )
    render(<QuickChatWindowRoot />)
    fireEvent.click(screen.getByRole('button', { name: 'Toggle active window context chip' }))
    await waitFor(() => expect(screen.getByTestId('quick-chat-context-chip')).toBeTruthy())
    await act(async () => deliverFirst())
    expect(screen.getByTestId('quick-chat-context-chip')).toBeTruthy()
  })

  it('hides foreground context chip by default, reveals on opt-in, sends message, and expands to main', async () => {
    render(<QuickChatWindowRoot />)
    await waitFor(() => expect(quickChatMock.getState).toHaveBeenCalled())

    // Privacy-first: context chip MUST NOT show while opt-in is disabled.
    expect(screen.queryByTestId('quick-chat-context-chip')).toBeNull()

    // Opt in to active window context chip.
    fireEvent.click(screen.getByRole('button', { name: 'Toggle active window context chip' }))
    await waitFor(() => expect(screen.getByTestId('quick-chat-context-chip')).toBeTruthy())
    expect(screen.getByText(/VSCode/)).toBeTruthy()

    // Dismiss chip cleanly.
    fireEvent.click(screen.getByRole('button', { name: 'Remove active window context' }))
    await waitFor(() => expect(screen.queryByTestId('quick-chat-context-chip')).toBeNull())

    // Send a prompt.
    const textarea = screen.getByPlaceholderText('Ask Chief anything... (Enter to send, Esc to hide)')
    fireEvent.change(textarea, { target: { value: 'Draft daily brief' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }))
    await waitFor(() =>
      expect(quickChatMock.send).toHaveBeenCalledWith(
        expect.objectContaining({ text: 'Draft daily brief' })
      )
    )

    // One-click expand to main window.
    fireEvent.click(screen.getByRole('button', { name: 'Expand to main Pelago window' }))
    expect(quickChatMock.expand).toHaveBeenCalledTimes(1)

    // Sleek scrollbar styling applied on document root, stream, and textarea (#338 P2-4).
    expect(document.documentElement.getAttribute('data-orca-scrollbars')).toBe('sleek')
    expect(screen.getByTestId('quick-chat-stream').className).toContain('scrollbar-sleek')
    expect(textarea.className).toContain('scrollbar-sleek')
  })
})

describe('QuickChatMainBridge direct-fallback delivery (W2-02 P1)', () => {
  it('delivers formatted message on dispatch and carries payload.draft on expand when no Chief of Staff exists', async () => {
    const dispatchHandlers: ((payload: unknown) => void)[] = []
    const expandHandlers: ((payload: unknown) => void)[] = []
    const syncFromMain = vi.fn(async () => {})
    bridgeMocks.deliverPromptToActiveWorktreeAgent.mockClear()

    ;(window as unknown as { api: Record<string, unknown> }).api = {
      quickChat: {
        syncFromMain,
        onDispatchToMain: (fn: (payload: unknown) => void) => {
          dispatchHandlers.push(fn)
          return () => {}
        },
        onExpandInMain: (fn: (payload: unknown) => void) => {
          expandHandlers.push(fn)
          return () => {}
        }
      }
    }

    render(<QuickChatMainBridge />)

    for (const handler of dispatchHandlers) {
      handler({
        messageId: 'qc-msg-1',
        text: 'Check failing build',
        target: { kind: 'direct-fallback', botId: null, hostId: null, name: 'Pelago Direct' },
        contextChip: { appName: 'VSCode', windowTitle: 'main.ts', capturedAt: 1 }
      })
    }

    await waitFor(() => {
      expect(bridgeMocks.deliverPromptToActiveWorktreeAgent).toHaveBeenCalledWith(
        '[Context: VSCode — main.ts]\nCheck failing build',
        { mode: 'send', switchToTerminalView: true }
      )
    })

    for (const handler of expandHandlers) {
      handler({
        botId: null,
        hostId: null,
        targetKind: 'direct-fallback',
        draft: 'Carry this draft into composer',
        messages: []
      })
    }

    await waitFor(() => {
      expect(bridgeMocks.deliverPromptToActiveWorktreeAgent).toHaveBeenCalledWith(
        'Carry this draft into composer',
        { mode: 'draft', switchToTerminalView: true }
      )
    })
  })
})

describe('PipMonitorWindowRoot', () => {
  const pipMock = {
    getSnapshot: vi.fn(async () => makePipSnapshot()),
    emergencyStop: vi.fn(async () => ({ ok: true, id: 'browser:1', action: 'emergency-stop' })),
    takeover: vi.fn(async () => ({ ok: true, id: 'browser:1', action: 'takeover' })),
    dismiss: vi.fn(async () => ({ ok: true, id: 'browser:1', action: 'dismiss' })),
    onSnapshotChanged: vi.fn(() => () => {})
  }

  beforeEach(() => {
    vi.clearAllMocks()
    ;(window as unknown as { api: Record<string, unknown> }).api = {
      pip: pipMock
    }
  })

  it('renders live thumbnail, virtual cursor trail SVG, Emergency Stop and Take Over controls', async () => {
    render(<PipMonitorWindowRoot monitorId="browser:1" />)
    await waitFor(() => expect(screen.getByAltText('Invoice Portal')).toBeTruthy())
    expect(screen.getByTestId('pip-cursor-trail')).toBeTruthy()
    expect(screen.getByText('1/2')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Emergency Stop' }))
    await waitFor(() => expect(pipMock.emergencyStop).toHaveBeenCalledWith('browser:1'))

    fireEvent.click(screen.getByRole('button', { name: 'Take Over' }))
    await waitFor(() => expect(pipMock.takeover).toHaveBeenCalledWith('browser:1'))
  })
})
