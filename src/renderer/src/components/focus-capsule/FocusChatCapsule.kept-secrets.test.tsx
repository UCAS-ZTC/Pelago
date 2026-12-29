// @vitest-environment happy-dom
// Focus Capsule keeps passwords back before sending to a local employee and leaves non-employee chats unchanged.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetKeptSecretsForTests } from '@/lib/kept-secrets/kept-secrets-state'
import type { Bot } from '../../../../shared/bot-types'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  bots: [] as Bot[],
  openBotHomeTab: vi.fn()
}))

vi.mock('@/i18n/use-translate', () => ({
  useTranslate: () => (_key: string, fallback: string) => fallback
}))
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  callRuntimeRpc: mocks.rpc
}))
vi.mock('@/lib/bot-catalog', () => ({
  useBots: () => mocks.bots,
  openBotHomeTab: (...args: unknown[]) => mocks.openBotHomeTab(...args)
}))
vi.mock('@/components/bots/bot-send-failure', () => ({
  stopSendWithoutModel: vi.fn(async () => false),
  toastBotSendFailure: vi.fn()
}))

import { FocusChatCapsule } from './FocusChatCapsule'

const WORD = ['Tr1al', 'Only', '9931'].join('-')
const CHIEF: Bot = {
  id: 'bot-chief',
  name: 'Atlas',
  hostId: LOCAL_EXECUTION_HOST_ID,
  folder: 'bot-chief',
  folderWorkspaceId: 'fw-chief',
  agent: 'pelago-direct',
  avatar: null,
  paused: false,
  notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
  members: [],
  slack: null,
  linear: null,
  github: null,
  chatSessionId: 'sess-chief',
  createdAt: 1,
  updatedAt: 1,
  org: { role: 'chief' }
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.bots = [CHIEF]
  mocks.openBotHomeTab.mockResolvedValue(true)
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

describe('FocusChatCapsule kept secrets', () => {
  it('replaces a typed password with a code before submitting to the local chief', async () => {
    const onSubmitPrompt = vi.fn(async () => true)
    render(
      <FocusChatCapsule
        activeView="terminal"
        isEngineeringMode={false}
        zenMode={true}
        rightAgentOpen={false}
        hasActiveWorktree={false}
        showDedicatedIdeEditor={false}
        hasVisibleBrowserPane={false}
        activeWorktreeId={null}
        onSubmitPrompt={onSubmitPrompt}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: 'Ask AI...' }))
    const input = screen.getByPlaceholderText('Ask AI about this workspace...')
    fireEvent.change(input, { target: { value: `password: ${WORD}` } })
    fireEvent.keyDown(input, { key: 'Enter' })

    await waitFor(() => expect(onSubmitPrompt).toHaveBeenCalledTimes(1))
    expect(onSubmitPrompt).toHaveBeenCalledWith('password: \u3014Password k0abcdef\u3015')
    expect(JSON.stringify(onSubmitPrompt.mock.calls)).not.toContain(WORD)
  })

  it('stays open and preserves the text when the vault fails, then allows sending as-is', async () => {
    const usual = mocks.rpc.getMockImplementation()!
    mocks.rpc.mockImplementation(async (target, method, params) => {
      if (method === 'bots.vault.keepSecrets') {
        throw new Error('locked')
      }
      return usual(target, method, params)
    })
    const onSubmitPrompt = vi.fn(async () => true)
    render(
      <FocusChatCapsule
        activeView="terminal"
        isEngineeringMode={false}
        zenMode={true}
        rightAgentOpen={false}
        hasActiveWorktree={false}
        showDedicatedIdeEditor={false}
        hasVisibleBrowserPane={false}
        activeWorktreeId={null}
        onSubmitPrompt={onSubmitPrompt}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: 'Ask AI...' }))
    const input = screen.getByPlaceholderText('Ask AI about this workspace...') as HTMLInputElement
    fireEvent.change(input, { target: { value: `password: ${WORD}` } })
    fireEvent.keyDown(input, { key: 'Enter' })

    await screen.findByText(/so the message was not sent/)
    expect(onSubmitPrompt).not.toHaveBeenCalled()
    expect(input.value).toBe(`password: ${WORD}`)
    expect(screen.getByTestId('focus-chat-capsule-expanded')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Send it as it is' }))
    await waitFor(() => expect(onSubmitPrompt).toHaveBeenCalledTimes(1))
    expect(onSubmitPrompt).toHaveBeenCalledWith(`password: ${WORD}`)
  })

  it('does not call the vault for plain prompts or non-employee worktrees', () => {
    const onSubmitPrompt = vi.fn(async () => true)
    render(
      <FocusChatCapsule
        activeView="terminal"
        isEngineeringMode={true}
        zenMode={false}
        rightAgentOpen={false}
        hasActiveWorktree={true}
        showDedicatedIdeEditor={true}
        hasVisibleBrowserPane={false}
        activeWorktreeId="repo-1::/repo"
        onSubmitPrompt={onSubmitPrompt}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: 'Ask AI...' }))
    const input = screen.getByPlaceholderText('Ask AI about this workspace...')
    fireEvent.change(input, { target: { value: `password: ${WORD}` } })
    fireEvent.keyDown(input, { key: 'Enter' })

    expect(onSubmitPrompt).toHaveBeenCalledWith(`password: ${WORD}`)
    expect(mocks.rpc).not.toHaveBeenCalled()
  })
})
