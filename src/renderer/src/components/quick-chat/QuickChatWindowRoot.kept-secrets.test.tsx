// @vitest-environment happy-dom
// Quick Chat replaces passwords on paste and before send through its least-privilege quickChat IPC channel.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetKeptSecretsForTests } from '@/lib/kept-secrets/kept-secrets-state'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import type { QuickChatStateSnapshot } from '../../../../shared/window-surfaces/quick-chat-types'
import { QuickChatWindowRoot } from './QuickChatWindowRoot'

vi.mock('@/i18n/use-translate', () => ({
  useTranslate: () => (_key: string, fallback: string) => fallback
}))
vi.mock('@/i18n/i18n', () => ({
  setRendererUiLanguage: vi.fn(async () => undefined)
}))

const WORD = ['Tr1al', 'Only', '9931'].join('-')
const LOGIN = `ssh root@203.0.113.7 -p 22022\n\u5bc6\u7801\uff1a${WORD}`

function makeState(overrides: Partial<QuickChatStateSnapshot> = {}): QuickChatStateSnapshot {
  return {
    visible: true,
    enabled: true,
    shortcut: 'CommandOrControl+Shift+Space',
    shortcutRegistered: true,
    foregroundContextEnabled: false,
    activeContext: null,
    target: {
      kind: 'chief',
      botId: 'bot-chief',
      hostId: LOCAL_EXECUTION_HOST_ID,
      name: 'Atlas'
    },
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

function pasteText(el: HTMLElement, text: string): void {
  fireEvent.paste(el, { clipboardData: { getData: (type: string) => (type === 'text/plain' ? text : '') } })
}

describe('QuickChatWindowRoot kept secrets', () => {
  let state = makeState()
  let nextRef = 0
  const quickChatMock = {
    getState: vi.fn(async () => state),
    send: vi.fn(async ({ text }: { text: string }) => {
      state = {
        ...state,
        messages: [...state.messages, { id: 'm1', role: 'user', text, createdAt: 1 }]
      }
      return state
    }),
    setContextOptIn: vi.fn(async () => state),
    dismissContext: vi.fn(async () => state),
    keepSecrets: vi.fn(async ({ secrets }: { secrets: unknown[] }) => ({
      available: true,
      refs: secrets.map(() => `k${nextRef++}abcdef`)
    })),
    dropKeptSecrets: vi.fn(async ({ refs }: { refs: string[] }) => ({ dropped: refs.length })),
    expand: vi.fn(async () => undefined),
    close: vi.fn(async () => undefined),
    onStateChanged: vi.fn(() => () => undefined)
  }

  beforeEach(() => {
    state = makeState()
    nextRef = 0
    vi.clearAllMocks()
    quickChatMock.keepSecrets.mockImplementation(async ({ secrets }: { secrets: unknown[] }) => ({
      available: true,
      refs: secrets.map(() => `k${nextRef++}abcdef`)
    }))
    ;(window as unknown as { api: Record<string, unknown> }).api = { quickChat: quickChatMock }
  })

  afterEach(() => {
    cleanup()
    resetKeptSecretsForTests()
  })

  it('replaces a pasted password immediately and sends only the code', async () => {
    render(<QuickChatWindowRoot />)
    await waitFor(() => expect(quickChatMock.getState).toHaveBeenCalled())
    const input = screen.getByPlaceholderText(
      'Ask Chief anything... (Enter to send, Esc to hide)'
    ) as HTMLTextAreaElement

    pasteText(input, LOGIN)
    await waitFor(() => expect(input.value).toContain('\u3014Password k0abcdef\u3015'))
    expect(input.value).not.toContain(WORD)
    expect(screen.getByText('The password is stored safely. The employee only sees a code.')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Send message' }))
    await waitFor(() => expect(quickChatMock.send).toHaveBeenCalledTimes(1))
    expect(quickChatMock.send.mock.calls[0]![0].text).toContain('\u3014Password k0abcdef\u3015')
    expect(quickChatMock.send.mock.calls[0]![0].text).not.toContain(WORD)
  })

  it('holds a failed send, preserves text, and sends raw only when owner chooses as-is', async () => {
    quickChatMock.keepSecrets.mockRejectedValueOnce(new Error('locked'))
    render(<QuickChatWindowRoot />)
    await waitFor(() => expect(quickChatMock.getState).toHaveBeenCalled())
    const input = screen.getByPlaceholderText(
      'Ask Chief anything... (Enter to send, Esc to hide)'
    ) as HTMLTextAreaElement

    fireEvent.change(input, { target: { value: `password: ${WORD}` } })
    fireEvent.keyDown(input, { key: 'Enter' })

    await screen.findByText(/so the message was not sent/)
    expect(quickChatMock.send).not.toHaveBeenCalled()
    expect(input.value).toBe(`password: ${WORD}`)

    fireEvent.click(screen.getByRole('button', { name: 'Send it as it is' }))
    await waitFor(() => expect(quickChatMock.send).toHaveBeenCalledTimes(1))
    expect(quickChatMock.send.mock.calls[0]![0].text).toBe(`password: ${WORD}`)
  })

  it('supports Undo on paste and skips keeping when there is no password or target is not a local employee', async () => {
    render(<QuickChatWindowRoot />)
    await waitFor(() => expect(quickChatMock.getState).toHaveBeenCalled())
    const input = screen.getByPlaceholderText(
      'Ask Chief anything... (Enter to send, Esc to hide)'
    ) as HTMLTextAreaElement

    pasteText(input, LOGIN)
    await waitFor(() => expect(input.value).toContain('k0abcdef'))
    fireEvent.click(screen.getByRole('button', { name: 'Undo, send it as it is' }))
    expect(input.value).toBe(LOGIN)
    expect(quickChatMock.dropKeptSecrets).toHaveBeenCalledWith({ refs: ['k0abcdef'] })

    // Plain message without secrets makes no keepSecrets call.
    quickChatMock.keepSecrets.mockClear()
    fireEvent.change(input, { target: { value: 'Check build status' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }))
    await waitFor(() => expect(quickChatMock.send).toHaveBeenCalledTimes(1))
    expect(quickChatMock.keepSecrets).not.toHaveBeenCalled()

    // Non-local / direct-fallback target skips keeping secrets.
    cleanup()
    resetKeptSecretsForTests()
    state = makeState({
      target: { kind: 'direct-fallback', botId: null, hostId: null, name: 'Pelago Direct' }
    })
    quickChatMock.send.mockClear()
    render(<QuickChatWindowRoot />)
    await waitFor(() => expect(quickChatMock.getState).toHaveBeenCalledTimes(2))
    const fallbackInput = screen.getByPlaceholderText(
      'Ask Chief anything... (Enter to send, Esc to hide)'
    ) as HTMLTextAreaElement
    fireEvent.change(fallbackInput, { target: { value: `password: ${WORD}` } })
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }))
    await waitFor(() => expect(quickChatMock.send).toHaveBeenCalledTimes(1))
    expect(quickChatMock.keepSecrets).not.toHaveBeenCalled()
  })
})
