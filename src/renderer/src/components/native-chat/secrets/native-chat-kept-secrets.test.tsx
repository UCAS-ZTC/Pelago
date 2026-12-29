// @vitest-environment happy-dom
// A password never leaves the message box: what is pasted or sent holds its code, unless the owner says otherwise.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createRef } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import {
  readNativeChatComposerDraft,
  updateNativeChatComposerDraft
} from '../drafts/native-chat-composer-draft-store'
import { clearNativeChatComposerDraftsForTests } from '../drafts/native-chat-draft-reset'
import { NativeChatComposer } from '../composer/NativeChatComposer'
import type { NativeChatComposerHandle, NativeChatComposerProps } from '../composer/native-chat-composer-types'
import { setNativeChatComposerHint } from '../composer/controls/native-chat-composer-hint'
import type { NativeChatStructuredComposerTransport } from '../composer/submit/native-chat-structured-composer-transport'
import { resetKeptSecretsForTests } from './native-chat-kept-secrets-state'

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), isEmployee: true }))
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  callRuntimeRpc: mocks.rpc
}))
vi.mock('./use-native-chat-employee-here', () => ({
  useNativeChatEmployeeHere: () => mocks.isEmployee
}))
// A chat on this computer, whose long pastes become files.
vi.mock('../attachments/uploads/native-chat-attachment-owner', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  resolveNativeChatAttachmentOwner: () => ({ kind: 'local' }),
  resolveNativeChatAttachmentOwnerForWorktree: () => ({ kind: 'local' })
}))

const WORD = ['Tr1al', 'Only', '9931'].join('-')
const OTHER = ['Sec0nd', 'Word', '77'].join('-')
const SCOPE = 'structured:kept-secrets'
const LOGIN = `ssh root@203.0.113.7 -p 22022\n密码：${WORD}`

const send = vi.fn()
const savePastedTextAsFile = vi.fn()
const composer = createRef<NativeChatComposerHandle>()

function kept(method: string): { secrets: { kind: string; value: string }[]; hosts: string[] }[] {
  return mocks.rpc.mock.calls.filter((call) => call[1] === method).map((call) => call[2])
}

function open(editSession?: NativeChatComposerProps['editSession']): void {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the members a plain send reads.
  const transport = {
    runtime: 'local',
    sessionId: 'kept-secrets',
    optionSnapshot: [],
    optionsSurface: null,
    sessionCommands: [],
    optionPickerRequest: null,
    send,
    dispatchCommand: vi.fn(async () => ({ handled: false, accepted: false, error: null })),
    capturePresentation: () => () => true,
    onError: vi.fn(),
    refreshCommands: vi.fn(),
    setCommandsMenuOpen: vi.fn()
  } as unknown as NativeChatStructuredComposerTransport
  render(
    <TooltipProvider>
    <NativeChatComposer
      ref={composer}
      terminalTabId="tab-1"
      paneKey="pane-1"
      draftScopeKey={SCOPE}
      targetPtyId={null}
      agent="pelago-direct"
      structuredTransport={transport}
      editSession={editSession}
    />
    </TooltipProvider>
  )
}

const draft = (): string => readNativeChatComposerDraft(SCOPE).text
const paste = (text: string): void => {
  act(() => {
    composer.current?.insertPastedText?.(text)
  })
}
const type = (text: string): void =>
  act(() => updateNativeChatComposerDraft(SCOPE, { text, document: undefined }, 'immediate'))
const submit = (): void => act(() => composer.current?.submit?.())
const press = (name: string): void => {
  fireEvent.click(screen.getByRole('button', { name }))
}

beforeEach(() => {
  mocks.isEmployee = true
  let next = 0
  mocks.rpc.mockImplementation(async (_target: unknown, method: string, params: { secrets: unknown[] }) =>
    method === 'bots.vault.list'
      ? { available: true, protection: { kind: 'os-keychain' }, entries: [] }
      : method === 'bots.vault.keepSecrets'
        ? { refs: params.secrets.map(() => `k${next++}abcdef`) }
        : {}
  )
  send.mockReturnValue(true)
  savePastedTextAsFile.mockResolvedValue('C:/paste/one.txt')
  vi.stubGlobal('api', { ...window.api, ui: { ...window.api?.ui, savePastedTextAsFile } })
})
afterEach(() => {
  cleanup()
  clearNativeChatComposerDraftsForTests()
  resetKeptSecretsForTests()
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})

it('puts a code where a pasted password was, and sends that', async () => {
  open()
  paste(LOGIN)
  await waitFor(() => expect(draft()).toContain('k0abcdef'))
  expect(draft()).not.toContain(WORD)
  expect(draft()).toContain('ssh root@203.0.113.7 -p 22022')
  expect(kept('bots.vault.keepSecrets')).toEqual([
    { secrets: [{ kind: 'password', value: WORD }], hosts: ['203.0.113.7'] }
  ])
  expect(screen.getByText('The password is stored safely. The employee only sees a code.')).toBeTruthy()
  submit()
  await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
  expect(send.mock.calls[0]![0]).toContain('\u3014Password k0abcdef\u3015')
  expect(JSON.stringify(send.mock.calls)).not.toContain(WORD)
})

it('keeps a typed password before the message exists, and sends once', async () => {
  open()
  type(`Log in as root, password: ${WORD}`)
  submit()
  expect(send).not.toHaveBeenCalled()
  await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
  expect(send.mock.calls[0]![0]).toBe('Log in as root, password: \u3014Password k0abcdef\u3015')
})

it('waits with a send that comes while a paste is being kept', async () => {
  const keeping = Promise.withResolvers<{ refs: string[] }>()
  const usual = mocks.rpc.getMockImplementation()!
  mocks.rpc.mockImplementation((target, method, params) =>
    method === 'bots.vault.keepSecrets' ? keeping.promise : usual(target, method, params)
  )
  open()
  paste(LOGIN)
  submit()
  expect(send).not.toHaveBeenCalled()
  await act(async () => keeping.resolve({ refs: ['k5abcdef'] }))
  await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
  expect(send.mock.calls[0]![0]).toContain('k5abcdef')
  expect(JSON.stringify(send.mock.calls)).not.toContain(WORD)
})

it('puts the password back when the owner wants it so, and then leaves it alone', async () => {
  open()
  paste(LOGIN)
  await waitFor(() => expect(draft()).toContain('k0abcdef'))
  press('Undo, send it as it is')
  expect(draft()).toBe(LOGIN)
  expect(kept('bots.vault.dropKeptSecrets')).toEqual([{ refs: ['k0abcdef'] }])
  submit()
  await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
  expect(send.mock.calls[0]![0]).toBe(LOGIN)
  expect(kept('bots.vault.keepSecrets')).toHaveLength(1)
})

it('loses nothing when a paste cannot be kept, and lets the owner decide', async () => {
  const usual = mocks.rpc.getMockImplementation()!
  mocks.rpc.mockImplementation(async (target, method, params) => {
    if (method === 'bots.vault.keepSecrets') {
      throw new Error('locked')
    }
    return usual(target, method, params)
  })
  open()
  paste(LOGIN)
  await screen.findByText(/so the text is not in the box yet/)
  expect(draft()).toBe('')
  mocks.rpc.mockImplementation(usual)
  press('Try again')
  await waitFor(() => expect(draft()).toContain('k0abcdef'))
})

it('sends nothing when a typed password cannot be kept, until the owner says so', async () => {
  const usual = mocks.rpc.getMockImplementation()!
  mocks.rpc.mockImplementation(async (target, method, params) => {
    if (method === 'bots.vault.keepSecrets') {
      throw new Error('locked')
    }
    return usual(target, method, params)
  })
  open()
  type(`password: ${WORD}`)
  submit()
  await screen.findByText(/so the message was not sent/)
  expect(send).not.toHaveBeenCalled()
  expect(draft()).toBe(`password: ${WORD}`)
  press('Send it as it is')
  await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
  expect(send.mock.calls[0]![0]).toBe(`password: ${WORD}`)
})

it('covers a long paste that becomes a file, and its undo', async () => {
  const long = `${'A page of the vendor, line by line.\n'.repeat(1_000)}${LOGIN}\nsecond password: ${OTHER}`
  open()
  paste(long)
  await waitFor(() => expect(savePastedTextAsFile).toHaveBeenCalledTimes(1))
  const { text } = savePastedTextAsFile.mock.calls[0]![0]
  expect(text).toContain('k0abcdef')
  expect(text).toContain('k1abcdef')
  expect(text).not.toContain(WORD)
  expect(text).not.toContain(OTHER)
  await waitFor(() => screen.getByRole('button', { name: 'Undo, send it as it is' }))
  press('Undo, send it as it is')
  await waitFor(() => expect(savePastedTextAsFile).toHaveBeenCalledTimes(2))
  expect(savePastedTextAsFile.mock.calls[1]![0].text).toBe(long)
  expect(draft().match(/orca-paste/g)).toHaveLength(1)
})

it('leaves other chats, and computers that cannot keep a secret, as they were', async () => {
  mocks.isEmployee = false
  open()
  paste(LOGIN)
  expect(draft()).toBe(LOGIN)
  expect(kept('bots.vault.keepSecrets')).toEqual([])
  cleanup()
  clearNativeChatComposerDraftsForTests()
  mocks.isEmployee = true
  mocks.rpc.mockImplementation(async () => ({ available: false, protection: null, entries: [] }))
  open()
  paste(LOGIN)
  await waitFor(() => expect(draft()).toBe(LOGIN))
  submit()
  await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
  expect(kept('bots.vault.keepSecrets')).toEqual([])
})

it('takes the password out of a queued message when its edit is saved', async () => {
  const save = vi.fn()
  open({ save, cancel: vi.fn(), canSave: true })
  type(`password: ${WORD}`)
  submit()
  expect(save).not.toHaveBeenCalled()
  await waitFor(() => expect(save).toHaveBeenCalledTimes(1))
  expect(draft()).toBe('password: \u3014Password k0abcdef\u3015')
})

it('shows in the empty box how to say it, until the first words', async () => {
  open()
  act(() => setNativeChatComposerHint(SCOPE, 'Paste the login'))
  expect(screen.getByRole('textbox', { name: 'Paste the login' })).toBeTruthy()
  type('Hello')
  await waitFor(() => expect(screen.queryByRole('textbox', { name: 'Paste the login' })).toBeNull())
})
