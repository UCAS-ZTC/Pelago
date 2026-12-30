// @vitest-environment happy-dom
// Passwords pasted or typed into Home's Ask Chief bar are kept in the local vault before anything leaves the box.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetKeptSecretsForTests } from '@/lib/kept-secrets/kept-secrets-state'
import type { Bot } from '../../../../shared/bot-types'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  isWeb: false,
  openBotHomeTab: vi.fn(),
  updateBot: vi.fn(),
  dispatchPelagoDelegation: vi.fn(),
  listProviders: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
  toastWarning: vi.fn()
}))

vi.mock('sonner', () => ({
  toast: {
    success: (...args: unknown[]) => mocks.toastSuccess(...args),
    error: (...args: unknown[]) => mocks.toastError(...args),
    warning: (...args: unknown[]) => mocks.toastWarning(...args)
  }
}))
vi.mock('@/app-shell/platform/web-client-location', () => ({
  isWebClientLocation: () => mocks.isWeb
}))
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  callRuntimeRpc: mocks.rpc
}))
vi.mock('@/lib/bot-catalog', () => ({
  openBotHomeTab: (...args: unknown[]) => mocks.openBotHomeTab(...args),
  updateBot: (...args: unknown[]) => mocks.updateBot(...args)
}))
vi.mock('@/components/settings/bots/ztc-shared/pelago-model-fabric-client', () => ({
  listModelFabricProviders: mocks.listProviders
}))
vi.mock('../pelago-org/pelago-org-client', () => ({
  dispatchPelagoDelegation: (...args: unknown[]) => mocks.dispatchPelagoDelegation(...args)
}))
vi.mock('../pelago-org/pelago-org-display', () => ({
  usePelagoOrgTerminology: () => ({ chiefLabel: 'Chief of Staff' })
}))
vi.mock('@/pelago-shell/pelago-topbar-context', () => ({
  usePelagoTopBarMounted: () => true
}))
vi.mock('@/store/index', () => ({
  useAppStore: (selector: (s: { openModal: () => void; repos: unknown[] }) => unknown) =>
    selector({ openModal: vi.fn(), repos: [] })
}))

import { PelagoAskChiefBar } from './PelagoAskChiefBar'

const WORD = ['Tr1al', 'Only', '9931'].join('-')
const LOGIN = `ssh root@203.0.113.7 -p 22022\n\u5bc6\u7801\uff1a${WORD}`

function makeChief(): Bot {
  return {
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
    updatedAt: 1
  }
}

function vaultCalls(method: string): unknown[] {
  return mocks.rpc.mock.calls.filter((call) => call[1] === method).map((call) => call[2])
}

function pasteText(el: HTMLElement, text: string): void {
  fireEvent.paste(el, { clipboardData: { getData: (type: string) => (type === 'text/plain' ? text : '') } })
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.isWeb = false
  mocks.listProviders.mockRejectedValue(new Error('offline'))
  mocks.dispatchPelagoDelegation.mockResolvedValue({})
  mocks.openBotHomeTab.mockResolvedValue(true)
  let next = 0
  mocks.rpc.mockImplementation(async (_target: unknown, method: string, params: { secrets?: unknown[] }) =>
    method === 'bots.vault.list'
      ? { available: true, protection: { kind: 'os-keychain' }, entries: [] }
      : method === 'bots.vault.keepSecrets'
        ? { refs: (params.secrets ?? []).map(() => `k${next++}abcdef`) }
        : {}
  )
  window.sessionStorage.clear()
})

afterEach(() => {
  cleanup()
  resetKeptSecretsForTests()
})

describe('PelagoAskChiefBar kept secrets', () => {
  it('replaces a pasted password immediately with a code and dispatches only the code', async () => {
    render(
      <PelagoAskChiefBar
        chiefBot={makeChief()}
        target={{ kind: 'local' }}
        onNavigateSection={vi.fn()}
        onDispatched={vi.fn(async () => undefined)}
      />
    )
    const input = screen.getByLabelText(/Directive for Chief of Staff/i) as HTMLTextAreaElement
    pasteText(input, LOGIN)

    await waitFor(() => expect(input.value).toContain('\u3014Password k0abcdef\u3015'))
    expect(input.value).not.toContain(WORD)
    expect(screen.getByText('The password is stored safely. The employee only sees a code.')).toBeTruthy()
    expect(vaultCalls('bots.vault.keepSecrets')).toEqual([
      { secrets: [{ kind: 'password', value: WORD }], hosts: ['203.0.113.7'] }
    ])

    fireEvent.click(screen.getByRole('button', { name: /Dispatch Task/i }))
    await waitFor(() => expect(mocks.dispatchPelagoDelegation).toHaveBeenCalledTimes(1))
    expect(JSON.stringify(mocks.dispatchPelagoDelegation.mock.calls)).toContain('k0abcdef')
    expect(JSON.stringify(mocks.dispatchPelagoDelegation.mock.calls)).not.toContain(WORD)
  })

  it('keeps a typed password before Direct Chat send and submits the code', async () => {
    render(
      <PelagoAskChiefBar
        chiefBot={makeChief()}
        target={{ kind: 'local' }}
        onNavigateSection={vi.fn()}
        onDispatched={vi.fn(async () => undefined)}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: /Direct Chat/i }))
    const input = screen.getByLabelText(/Directive for Chief of Staff/i) as HTMLTextAreaElement
    fireEvent.change(input, { target: { value: `Check VPS, password: ${WORD}` } })
    fireEvent.click(screen.getByRole('button', { name: /Send to Chief of Staff/i }))

    await waitFor(() => expect(mocks.openBotHomeTab).toHaveBeenCalledTimes(1))
    expect(mocks.openBotHomeTab).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'bot-chief' }),
      expect.objectContaining({ send: 'Check VPS, password: \u3014Password k0abcdef\u3015' })
    )
    expect(JSON.stringify(mocks.openBotHomeTab.mock.calls)).not.toContain(WORD)
  })

  it('restores the password on Undo, drops its ref, and sends as-is afterwards', async () => {
    render(
      <PelagoAskChiefBar
        chiefBot={makeChief()}
        target={{ kind: 'local' }}
        onNavigateSection={vi.fn()}
        onDispatched={vi.fn(async () => undefined)}
      />
    )
    const input = screen.getByLabelText(/Directive for Chief of Staff/i) as HTMLTextAreaElement
    pasteText(input, LOGIN)
    await waitFor(() => expect(input.value).toContain('k0abcdef'))

    fireEvent.click(screen.getByRole('button', { name: 'Undo, send it as it is' }))
    expect(input.value).toBe(LOGIN)
    expect(vaultCalls('bots.vault.dropKeptSecrets')).toEqual([{ refs: ['k0abcdef'] }])

    fireEvent.click(screen.getByRole('button', { name: /Dispatch Task/i }))
    await waitFor(() => expect(mocks.dispatchPelagoDelegation).toHaveBeenCalledTimes(1))
    expect(mocks.dispatchPelagoDelegation.mock.calls[0]![0]).toMatchObject({ body: LOGIN })
    expect(vaultCalls('bots.vault.keepSecrets')).toHaveLength(1)
  })

  it('refuses to send when the vault fails, keeps the draft, and lets the owner send as-is', async () => {
    const usual = mocks.rpc.getMockImplementation()!
    mocks.rpc.mockImplementation(async (target, method, params) => {
      if (method === 'bots.vault.keepSecrets') {
        throw new Error('locked')
      }
      return usual(target, method, params)
    })
    render(
      <PelagoAskChiefBar
        chiefBot={makeChief()}
        target={{ kind: 'local' }}
        onNavigateSection={vi.fn()}
        onDispatched={vi.fn(async () => undefined)}
      />
    )
    const input = screen.getByLabelText(/Directive for Chief of Staff/i) as HTMLTextAreaElement
    fireEvent.change(input, { target: { value: `password: ${WORD}` } })
    fireEvent.click(screen.getByRole('button', { name: /Dispatch Task/i }))

    await screen.findByText(/so the message was not sent/)
    expect(mocks.dispatchPelagoDelegation).not.toHaveBeenCalled()
    expect(input.value).toBe(`password: ${WORD}`)

    fireEvent.click(screen.getByRole('button', { name: 'Send it as it is' }))
    await waitFor(() => expect(mocks.dispatchPelagoDelegation).toHaveBeenCalledTimes(1))
    expect(mocks.dispatchPelagoDelegation.mock.calls[0]![0]).toMatchObject({
      body: `password: ${WORD}`
    })
  })

  it('leaves plain text, web client, remote chief, and computers without a vault untouched', async () => {
    const { rerender } = render(
      <PelagoAskChiefBar
        chiefBot={makeChief()}
        target={{ kind: 'local' }}
        onNavigateSection={vi.fn()}
        onDispatched={vi.fn(async () => undefined)}
      />
    )
    const input = screen.getByLabelText(/Directive for Chief of Staff/i) as HTMLTextAreaElement
    fireEvent.change(input, { target: { value: 'Summarize weekly revenue' } })
    fireEvent.click(screen.getByRole('button', { name: /Dispatch Task/i }))
    await waitFor(() => expect(mocks.dispatchPelagoDelegation).toHaveBeenCalledTimes(1))
    expect(mocks.rpc).not.toHaveBeenCalled()

    // Remote target: never calls local vault.
    mocks.dispatchPelagoDelegation.mockClear()
    rerender(
      <PelagoAskChiefBar
        chiefBot={makeChief()}
        target={{ kind: 'environment', environmentId: 'office' }}
        onNavigateSection={vi.fn()}
        onDispatched={vi.fn(async () => undefined)}
      />
    )
    fireEvent.change(input, { target: { value: `password: ${WORD}` } })
    fireEvent.click(screen.getByRole('button', { name: /Dispatch Task/i }))
    await waitFor(() => expect(mocks.dispatchPelagoDelegation).toHaveBeenCalledTimes(1))
    expect(mocks.rpc).not.toHaveBeenCalled()

    // Web client: never calls local vault.
    mocks.dispatchPelagoDelegation.mockClear()
    mocks.isWeb = true
    rerender(
      <PelagoAskChiefBar
        chiefBot={makeChief()}
        target={{ kind: 'local' }}
        onNavigateSection={vi.fn()}
        onDispatched={vi.fn(async () => undefined)}
      />
    )
    fireEvent.change(input, { target: { value: `password: ${WORD}` } })
    fireEvent.click(screen.getByRole('button', { name: /Dispatch Task/i }))
    await waitFor(() => expect(mocks.dispatchPelagoDelegation).toHaveBeenCalledTimes(1))
    expect(mocks.rpc).not.toHaveBeenCalled()

    // Local vault unavailable: sends as-is without error.
    mocks.dispatchPelagoDelegation.mockClear()
    mocks.isWeb = false
    mocks.rpc.mockResolvedValue({ available: false, protection: null, entries: [] })
    rerender(
      <PelagoAskChiefBar
        chiefBot={makeChief()}
        target={{ kind: 'local' }}
        onNavigateSection={vi.fn()}
        onDispatched={vi.fn(async () => undefined)}
      />
    )
    fireEvent.change(input, { target: { value: `password: ${WORD}` } })
    fireEvent.click(screen.getByRole('button', { name: /Dispatch Task/i }))
    await waitFor(() => expect(mocks.dispatchPelagoDelegation).toHaveBeenCalledTimes(1))
    expect(vaultCalls('bots.vault.keepSecrets')).toEqual([])
  })
})
