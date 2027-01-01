// @vitest-environment happy-dom
// Employee question cards keep secrets in custom answers — including bare single-word answers to password/key questions.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { resetKeptSecretsForTests } from '@/lib/kept-secrets/kept-secrets-state'

const mocks = vi.hoisted(() => ({
  rpc: vi.fn()
}))

vi.mock('@/runtime/rpc/calls/runtime-rpc-call', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  callRuntimeRpc: mocks.rpc
}))

import { NativeChatQuestionCard } from './NativeChatQuestionCard'

const WORD = ['Tr1al', 'Only', '9931'].join('-')
const KEY_WORD = ['Exa', 'Token', '9876543210'].join('_')

function vaultCalls(method: string): unknown[] {
  return mocks.rpc.mock.calls.filter((call) => call[1] === method).map((call) => call[2])
}

beforeEach(() => {
  vi.clearAllMocks()
  let next = 0
  mocks.rpc.mockImplementation(async (_target: unknown, method: string, params: { secrets?: unknown[] }) =>
    method === 'bots.vault.list'
      ? { available: true, protection: { kind: 'os-keychain' }, entries: [] }
      : method === 'bots.vault.keepSecrets'
        ? { refs: (params.secrets ?? []).map(() => `k${next++}abcdef`) }
        : {}
  )
})

afterEach(() => {
  cleanup()
  resetKeptSecretsForTests()
})

describe('NativeChatQuestionCard kept secrets', () => {
  it('keeps a bare single-word password answer using the question text and submits only the code', async () => {
    const onAnswer = vi.fn()
    render(
      <TooltipProvider>
        <NativeChatQuestionCard
          keepSecretsEnabled
          prompt={{
            questions: [
              {
                question: '\u8bf7\u63d0\u4f9b 203.0.113.7 \u670d\u52a1\u5668\u7684\u767b\u5f55\u5bc6\u7801',
                multiSelect: false,
                options: []
              }
            ]
          }}
          onAnswer={onAnswer}
          onCancel={vi.fn()}
        />
      </TooltipProvider>
    )
    const field = screen.getByPlaceholderText('Type your answer') as HTMLTextAreaElement
    fireEvent.change(field, { target: { value: WORD } })
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }))

    await waitFor(() => expect(onAnswer).toHaveBeenCalledTimes(1))
    expect(onAnswer).toHaveBeenCalledWith([{ indices: [], other: '\u3014Password k0abcdef\u3015' }])
    expect(JSON.stringify(onAnswer.mock.calls)).not.toContain(WORD)
    expect(vaultCalls('bots.vault.keepSecrets')).toEqual([
      { secrets: [{ kind: 'password', value: WORD }], hosts: ['203.0.113.7'] }
    ])
  })

  it('keeps a bare single-word API key answer when the question asks for a key', async () => {
    const onAnswer = vi.fn()
    render(
      <TooltipProvider>
        <NativeChatQuestionCard
          keepSecretsEnabled
          prompt={{
            questions: [
              {
                question: '\u8bf7\u8f93\u5165\u8be5\u670d\u52a1\u7684 API \u5bc6\u94a5',
                multiSelect: false,
                options: []
              }
            ]
          }}
          onAnswer={onAnswer}
          onCancel={vi.fn()}
        />
      </TooltipProvider>
    )
    const field = screen.getByPlaceholderText('Type your answer') as HTMLTextAreaElement
    fireEvent.change(field, { target: { value: KEY_WORD } })
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }))

    await waitFor(() => expect(onAnswer).toHaveBeenCalledTimes(1))
    expect(onAnswer).toHaveBeenCalledWith([{ indices: [], other: '\u3014Key k0abcdef\u3015' }])
    expect(JSON.stringify(onAnswer.mock.calls)).not.toContain(KEY_WORD)
  })

  it('replaces a pasted bare password immediately and supports Undo before submit', async () => {
    const onAnswer = vi.fn()
    render(
      <TooltipProvider>
        <NativeChatQuestionCard
          keepSecretsEnabled
          prompt={{
            questions: [
              { question: '\u8bf7\u8f93\u5165\u670d\u52a1\u5668\u53e3\u4ee4', multiSelect: false, options: [] }
            ]
          }}
          onAnswer={onAnswer}
          onCancel={vi.fn()}
        />
      </TooltipProvider>
    )
    const field = screen.getByPlaceholderText('Type your answer') as HTMLTextAreaElement
    fireEvent.paste(field, {
      clipboardData: { getData: (type: string) => (type === 'text/plain' ? WORD : '') }
    })

    await waitFor(() => expect(field.value).toBe('\u3014Password k0abcdef\u3015'))
    fireEvent.click(screen.getByRole('button', { name: 'Undo, send it as it is' }))
    expect(field.value).toBe(WORD)
    expect(vaultCalls('bots.vault.dropKeptSecrets')).toEqual([{ refs: ['k0abcdef'] }])

    fireEvent.click(screen.getByRole('button', { name: 'Submit' }))
    expect(onAnswer).toHaveBeenCalledWith([{ indices: [], other: WORD }])
    expect(vaultCalls('bots.vault.keepSecrets')).toHaveLength(1)
  })

  it('refuses to submit when vault fails, keeps the typed answer, and allows Send it as it is', async () => {
    const usual = mocks.rpc.getMockImplementation()!
    mocks.rpc.mockImplementation(async (target, method, params) => {
      if (method === 'bots.vault.keepSecrets') {
        throw new Error('locked')
      }
      return usual(target, method, params)
    })
    const onAnswer = vi.fn()
    render(
      <TooltipProvider>
        <NativeChatQuestionCard
          keepSecretsEnabled
          prompt={{
            questions: [
              {
                question: 'What is the SSH passphrase?',
                multiSelect: false,
                options: []
              }
            ]
          }}
          onAnswer={onAnswer}
          onCancel={vi.fn()}
        />
      </TooltipProvider>
    )
    const field = screen.getByPlaceholderText('Type your answer') as HTMLTextAreaElement
    fireEvent.change(field, { target: { value: WORD } })
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }))

    await screen.findByText(/so the message was not sent/)
    expect(onAnswer).not.toHaveBeenCalled()
    expect(field.value).toBe(WORD)

    fireEvent.click(screen.getByRole('button', { name: 'Send it as it is' }))
    await waitFor(() => expect(onAnswer).toHaveBeenCalledTimes(1))
    expect(onAnswer).toHaveBeenCalledWith([{ indices: [], other: WORD }])
  })

  it('keeps non-secret answers, prose replies, and non-employee cards unchanged with zero vault calls', () => {
    const onAnswer = vi.fn()
    const { rerender } = render(
      <TooltipProvider>
        <NativeChatQuestionCard
          keepSecretsEnabled
          prompt={{
            questions: [{ question: 'Which port should I use?', multiSelect: false, options: [] }]
          }}
          onAnswer={onAnswer}
          onCancel={vi.fn()}
        />
      </TooltipProvider>
    )
    const field = screen.getByPlaceholderText('Type your answer') as HTMLTextAreaElement
    fireEvent.change(field, { target: { value: '22022' } })
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }))
    expect(onAnswer).toHaveBeenCalledWith([{ indices: [], other: '22022' }])
    expect(mocks.rpc).not.toHaveBeenCalled()

    // Chinese prose answer to a password question is not a secret.
    onAnswer.mockClear()
    rerender(
      <TooltipProvider>
        <NativeChatQuestionCard
          key="q2"
          keepSecretsEnabled
          prompt={{
            questions: [{ question: '\u670d\u52a1\u5668\u5bc6\u7801\u662f\u4ec0\u4e48\uff1f', multiSelect: false, options: [] }]
          }}
          onAnswer={onAnswer}
          onCancel={vi.fn()}
        />
      </TooltipProvider>
    )
    const field2 = screen.getByPlaceholderText('Type your answer') as HTMLTextAreaElement
    fireEvent.change(field2, { target: { value: '\u4e0d\u77e5\u9053' } })
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }))
    expect(onAnswer).toHaveBeenCalledWith([{ indices: [], other: '\u4e0d\u77e5\u9053' }])
    expect(mocks.rpc).not.toHaveBeenCalled()

    // Non-employee card leaves password untouched.
    onAnswer.mockClear()
    rerender(
      <TooltipProvider>
        <NativeChatQuestionCard
          key="q3"
          keepSecretsEnabled={false}
          prompt={{
            questions: [{ question: 'What is the password?', multiSelect: false, options: [] }]
          }}
          onAnswer={onAnswer}
          onCancel={vi.fn()}
        />
      </TooltipProvider>
    )
    const field3 = screen.getByPlaceholderText('Type your answer') as HTMLTextAreaElement
    fireEvent.change(field3, { target: { value: WORD } })
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }))
    expect(onAnswer).toHaveBeenCalledWith([{ indices: [], other: WORD }])
    expect(mocks.rpc).not.toHaveBeenCalled()
  })

  it('shows Sending and locks controls while saving a secret on submit, ignoring a second click and never re-firing on a later paste', async () => {
    let releaseKeep: ((value: { refs: string[] }) => void) | null = null
    const usual = mocks.rpc.getMockImplementation()!
    let keepCalls = 0
    mocks.rpc.mockImplementation(async (target, method, params) => {
      if (method === 'bots.vault.keepSecrets') {
        keepCalls += 1
        if (keepCalls === 1) {
          return await new Promise<{ refs: string[] }>((resolve) => {
            releaseKeep = resolve
          })
        }
      }
      return usual(target, method, params)
    })

    const onAnswer = vi.fn()
    render(
      <TooltipProvider>
        <NativeChatQuestionCard
          keepSecretsEnabled
          prompt={{
            questions: [
              { question: 'What is the SSH passphrase?', multiSelect: false, options: [] }
            ]
          }}
          onAnswer={onAnswer}
          onCancel={vi.fn()}
        />
      </TooltipProvider>
    )
    const field = screen.getByPlaceholderText('Type your answer') as HTMLTextAreaElement
    fireEvent.change(field, { target: { value: WORD } })

    const submitBtn = screen.getByRole('button', { name: 'Submit' }) as HTMLButtonElement
    fireEvent.click(submitBtn)

    await waitFor(() => expect(keepCalls).toBe(1))
    // While saving the secret, the UI must show Sending… and disable the textarea + submit button.
    const sendingBtn = screen.getByRole('button', { name: 'Sending…' }) as HTMLButtonElement
    expect(sendingBtn.disabled).toBe(true)
    expect(field.disabled).toBe(true)

    // Even if another submit trigger arrives while saving (e.g. Enter key or click), it must not queue a stale second submit.
    fireEvent.keyDown(field, { key: 'Enter', metaKey: true })
    fireEvent.click(sendingBtn)

    releaseKeep!({ refs: ['k0abcdef'] })
    await waitFor(() => expect(onAnswer).toHaveBeenCalledTimes(1))
    expect(onAnswer).toHaveBeenCalledWith([{ indices: [], other: '\u3014Password k0abcdef\u3015' }])

    // A later paste while the card is still mounted must not re-fire any stale queued submit.
    fireEvent.paste(field, {
      clipboardData: { getData: (type: string) => (type === 'text/plain' ? KEY_WORD : '') }
    })
    await waitFor(() => expect(keepCalls).toBe(2))
    await waitFor(() => expect(field.disabled).toBe(false))
    expect(onAnswer).toHaveBeenCalledTimes(1)
  })

  it('queues a submit triggered while an in-flight paste save finishes and submits once with the masked value', async () => {
    let releasePasteKeep: ((value: { refs: string[] }) => void) | null = null
    const usual = mocks.rpc.getMockImplementation()!
    let keepCalls = 0
    mocks.rpc.mockImplementation(async (target, method, params) => {
      if (method === 'bots.vault.keepSecrets') {
        keepCalls += 1
        if (keepCalls === 1) {
          return await new Promise<{ refs: string[] }>((resolve) => {
            releasePasteKeep = resolve
          })
        }
      }
      return usual(target, method, params)
    })

    const onAnswer = vi.fn()
    render(
      <TooltipProvider>
        <NativeChatQuestionCard
          keepSecretsEnabled
          prompt={{
            questions: [
              { question: 'What is the SSH passphrase?', multiSelect: false, options: [] }
            ]
          }}
          onAnswer={onAnswer}
          onCancel={vi.fn()}
        />
      </TooltipProvider>
    )
    const field = screen.getByPlaceholderText('Type your answer') as HTMLTextAreaElement
    fireEvent.change(field, { target: { value: 'prefix ' } })
    fireEvent.paste(field, {
      clipboardData: { getData: (type: string) => (type === 'text/plain' ? WORD : '') }
    })
    await waitFor(() => expect(keepCalls).toBe(1))

    fireEvent.click(screen.getByRole('button', { name: 'Submit' }))
    expect(onAnswer).not.toHaveBeenCalled()

    releasePasteKeep!({ refs: ['k0abcdef'] })
    await waitFor(() => expect(onAnswer).toHaveBeenCalledTimes(1))
    expect(onAnswer).toHaveBeenCalledWith([
      { indices: [], other: 'prefix \u3014Password k0abcdef\u3015' }
    ])
  })
})
