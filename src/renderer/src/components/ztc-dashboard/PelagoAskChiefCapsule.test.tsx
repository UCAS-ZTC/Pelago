// @vitest-environment happy-dom
// User-facing behavior of the floating Ask Chief capsule with real draft storage, real terminology store, real BotAvatar, and real IME input.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../../shared/bot-types'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'

const mocks = vi.hoisted(() => ({
  updateBot: vi.fn(),
  dispatchPelagoDelegation: vi.fn(),
  listProviders: vi.fn(),
  openModels: vi.fn(),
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
vi.mock('@/lib/bot-catalog', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  updateBot: (...args: unknown[]) => mocks.updateBot(...args)
}))
vi.mock('@/components/settings/bots/ztc-shared/pelago-model-fabric-client', () => ({
  listModelFabricProviders: mocks.listProviders
}))
vi.mock('@/components/settings/navigation/open-model-connect-dialog', () => ({
  openPelagoModelConnectDialog: mocks.openModels
}))
vi.mock('../pelago-org/pelago-org-client', () => ({
  dispatchPelagoDelegation: (...args: unknown[]) => mocks.dispatchPelagoDelegation(...args)
}))

import { RuntimeRpcCallError } from '@/runtime/rpc/calls/runtime-rpc-result'
import { publishPelagoOrgTerminology } from '../pelago-org/pelago-org-display'
import { writeAskChiefDraft } from './pelago-dashboard-session-storage'
import { PelagoAskChiefCapsule } from './PelagoAskChiefCapsule'

function makeChief(paused = false, overrides: Partial<Bot> = {}): Bot {
  return {
    id: 'bot-chief',
    name: 'Atlas',
    hostId: LOCAL_EXECUTION_HOST_ID,
    folder: 'bot-chief',
    folderWorkspaceId: 'fw-chief',
    agent: 'pelago-direct',
    avatar: 'mascot:A1',
    paused,
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    members: [],
    slack: null,
    linear: null,
    github: null,
    chatSessionId: 'sess-chief',
    createdAt: 1,
    updatedAt: 1,
    ...overrides
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.listProviders.mockRejectedValue(new Error('offline'))
  mocks.dispatchPelagoDelegation.mockResolvedValue({ delegationId: 'del-1' })
  window.sessionStorage.clear()
  publishPelagoOrgTerminology('local', {})
  publishPelagoOrgTerminology(undefined, {})
})

afterEach(() => {
  cleanup()
  publishPelagoOrgTerminology('local', {})
  publishPelagoOrgTerminology(undefined, {})
})

describe('PelagoAskChiefCapsule user-visible behaviors', () => {
  it('shows only the chief avatar, custom-titled prompt input, and circular send button with no extra chrome', () => {
    publishPelagoOrgTerminology('local', { chiefLabel: 'Managing Director' })
    const { container } = render(
      <PelagoAskChiefCapsule
        hostId="local"
        chiefBot={makeChief(false)}
        target={{ kind: 'local' }}
        onNavigateSection={vi.fn()}
        onDispatched={vi.fn(async () => undefined)}
      />
    )

    const capsule = container.querySelector('[data-pelago-chief-capsule]') as HTMLElement
    expect(capsule.getAttribute('data-expanded')).toBe('false')
    // Uses real BotAvatar rendering the mascot image.
    expect(capsule.querySelector('img')).not.toBeNull()
    const input = screen.getByLabelText('What should the Managing Director do?') as HTMLTextAreaElement
    expect(input.placeholder).toBe('What should the Managing Director do?')
    const sendButton = screen.getByRole('button', { name: 'Send' }) as HTMLButtonElement
    expect(sendButton.disabled).toBe(true)
    expect(sendButton.closest('span[title]')?.getAttribute('title')).toBe(
      'Enter a task instruction before dispatching.'
    )
    // No mode switch, starter chips, or card heading.
    expect(screen.queryByText(/Assign Task/i)).toBeNull()
    expect(screen.queryByText(/Direct Chat/i)).toBeNull()
    expect(screen.queryByText(/Write a document/i)).toBeNull()
  })

  it('expands while typing, caps multiline growth at four lines with scrolling, and collapses on Esc while keeping draft text', () => {
    const { container } = render(
      <PelagoAskChiefCapsule
        hostId="local"
        chiefBot={makeChief(false)}
        target={{ kind: 'local' }}
        onNavigateSection={vi.fn()}
        onDispatched={vi.fn(async () => undefined)}
      />
    )

    const shell = container.querySelector('[data-pelago-chief-capsule-shell]') as HTMLElement
    const input = screen.getByRole('textbox') as HTMLTextAreaElement

    act(() => {
      input.focus()
    })
    expect(shell.getAttribute('data-expanded')).toBe('true')

    fireEvent.change(input, { target: { value: 'Line 1\nLine 2\nLine 3\nLine 4\nLine 5' } })
    expect(input.style.height).toBe('96px')
    expect(input.style.overflowY).toBe('auto')

    fireEvent.keyDown(input, { key: 'Escape' })
    expect(document.activeElement).not.toBe(input)
    expect(shell.getAttribute('data-expanded')).toBe('false')
    expect(input.value).toBe('Line 1\nLine 2\nLine 3\nLine 4\nLine 5')
    expect(input.style.height).toBe('22px')
    const preview = container.querySelector('[data-pelago-chief-capsule-preview]') as HTMLElement
    expect(preview.textContent).toBe('Line 1 Line 2 Line 3 Line 4 Line 5')
  })

  it('dispatches a task on Enter, prevents duplicate sends while spinning, and allows Shift+Enter newlines', async () => {
    let resolveRpc: (value: unknown) => void = () => {}
    mocks.dispatchPelagoDelegation.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveRpc = resolve
        })
    )
    const onDispatched = vi.fn(async () => undefined)
    const { container } = render(
      <PelagoAskChiefCapsule
        hostId="local"
        chiefBot={makeChief(false)}
        target={{ kind: 'local' }}
        onNavigateSection={vi.fn()}
        onDispatched={onDispatched}
      />
    )

    const input = screen.getByRole('textbox') as HTMLTextAreaElement
    fireEvent.focus(input)
    fireEvent.change(input, { target: { value: 'Audit weekly spend' } })

    // Shift+Enter does not dispatch.
    fireEvent.keyDown(input, { key: 'Enter', shiftKey: true })
    expect(mocks.dispatchPelagoDelegation).not.toHaveBeenCalled()

    // Plain Enter dispatches once and keeps capsule expanded with spinner while in flight.
    fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() => expect(mocks.dispatchPelagoDelegation).toHaveBeenCalledTimes(1))
    expect(container.querySelector('[data-pelago-chief-capsule-shell]')?.getAttribute('data-expanded')).toBe('true')
    const sendBtn = screen.getByRole('button', { name: 'Send' }) as HTMLButtonElement
    expect(sendBtn.disabled).toBe(true)

    // Duplicate click / Enter while submitting does nothing.
    fireEvent.click(sendBtn)
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(mocks.dispatchPelagoDelegation).toHaveBeenCalledTimes(1)

    resolveRpc({ delegationId: 'del-42' })
    await waitFor(() => expect(onDispatched).toHaveBeenCalledTimes(1))
    expect(input.value).toBe('')
  })

  it('dispatches legacy drafts saved in chat mode as tracked tasks', async () => {
    writeAskChiefDraft('local', 'Legacy direct-chat draft', 'chat')
    render(
      <PelagoAskChiefCapsule
        hostId="local"
        chiefBot={makeChief(false)}
        target={{ kind: 'local' }}
        onNavigateSection={vi.fn()}
        onDispatched={vi.fn(async () => undefined)}
      />
    )

    const input = screen.getByRole('textbox') as HTMLTextAreaElement
    expect(input.value).toBe('Legacy direct-chat draft')
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))

    await waitFor(() =>
      expect(mocks.dispatchPelagoDelegation).toHaveBeenCalledWith(
        expect.objectContaining({
          toBot: 'bot-chief',
          body: 'Legacy direct-chat draft'
        }),
        { kind: 'local' }
      )
    )
  })

  it('restores the user draft when dispatch fails', async () => {
    mocks.dispatchPelagoDelegation.mockRejectedValueOnce(new Error('host unreachable'))
    render(
      <PelagoAskChiefCapsule
        hostId="local"
        chiefBot={makeChief(false)}
        target={{ kind: 'local' }}
        onNavigateSection={vi.fn()}
        onDispatched={vi.fn(async () => undefined)}
      />
    )

    const input = screen.getByRole('textbox') as HTMLTextAreaElement
    fireEvent.change(input, { target: { value: 'Check customer renewals' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))

    await waitFor(() => {
      expect(mocks.toastError).toHaveBeenCalledWith('host unreachable')
      expect(input.value).toBe('Check customer renewals')
    })
  })

  it('keeps the draft and prompts to connect a model when no AI model is available', async () => {
    mocks.listProviders.mockResolvedValue({ providers: [], routeGroups: [] })
    render(
      <PelagoAskChiefCapsule
        hostId="local"
        chiefBot={makeChief(false)}
        target={{ kind: 'local' }}
        onNavigateSection={vi.fn()}
        onDispatched={vi.fn(async () => undefined)}
      />
    )

    const input = screen.getByRole('textbox') as HTMLTextAreaElement
    fireEvent.change(input, { target: { value: 'Draft Q2 priorities' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))

    await waitFor(() => expect(mocks.toastWarning).toHaveBeenCalled())
    const [text, options] = mocks.toastWarning.mock.calls[0] as [
      string,
      { action: { onClick: () => void } }
    ]
    expect(text).toMatch(/No AI model is connected yet/)
    options.action.onClick()
    expect(mocks.openModels).toHaveBeenCalled()
    expect(input.value).toBe('Draft Q2 priorities')
    expect(mocks.dispatchPelagoDelegation).not.toHaveBeenCalled()
  })

  it('surfaces a model-not-selected host rejection with the connect-model prompt', async () => {
    mocks.dispatchPelagoDelegation.mockRejectedValueOnce(
      new RuntimeRpcCallError({
        id: '1',
        ok: false,
        error: {
          code: 'runtime_error',
          message: 'Pelago Direct has no model selected.',
          data: { rejection: { kind: 'modelNotSelected' } }
        },
        _meta: { runtimeId: 'r' }
      })
    )
    render(
      <PelagoAskChiefCapsule
        hostId="local"
        chiefBot={makeChief(false)}
        target={{ kind: 'local' }}
        onNavigateSection={vi.fn()}
        onDispatched={vi.fn(async () => undefined)}
      />
    )

    const input = screen.getByRole('textbox') as HTMLTextAreaElement
    fireEvent.change(input, { target: { value: 'Prepare briefing' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))

    await waitFor(() => expect(mocks.toastWarning).toHaveBeenCalled())
    expect(mocks.toastError).not.toHaveBeenCalled()
    expect(input.value).toBe('Prepare briefing')
  })

  it('does not send on Enter while IME composition is active', async () => {
    render(
      <PelagoAskChiefCapsule
        hostId="local"
        chiefBot={makeChief(false)}
        target={{ kind: 'local' }}
        onNavigateSection={vi.fn()}
        onDispatched={vi.fn(async () => undefined)}
      />
    )

    const input = screen.getByRole('textbox') as HTMLTextAreaElement
    fireEvent.change(input, { target: { value: '整理销售报表' } })

    fireEvent.compositionStart(input)
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true })
    expect(mocks.dispatchPelagoDelegation).not.toHaveBeenCalled()

    fireEvent.keyDown(input, { key: 'Enter', keyCode: 229 })
    expect(mocks.dispatchPelagoDelegation).not.toHaveBeenCalled()

    fireEvent.compositionEnd(input)
    fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() => expect(mocks.dispatchPelagoDelegation).toHaveBeenCalledTimes(1))
  })

  it('warns the user to finish a half-sentence ending in a colon before sending', () => {
    render(
      <PelagoAskChiefCapsule
        hostId="local"
        chiefBot={makeChief(false)}
        target={{ kind: 'local' }}
        onNavigateSection={vi.fn()}
        onDispatched={vi.fn(async () => undefined)}
      />
    )

    const input = screen.getByRole('textbox') as HTMLTextAreaElement
    fireEvent.change(input, { target: { value: '请帮我写一份文档，主题是：' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(mocks.toastWarning).toHaveBeenCalledWith('Finish the sentence first, then send it.')
    expect(mocks.dispatchPelagoDelegation).not.toHaveBeenCalled()
  })

  it('shows paused status with Resume button in the slim capsule and handles transient refresh errors gracefully', async () => {
    mocks.updateBot.mockResolvedValue(makeChief(false))
    const onDispatched = vi.fn(async () => {
      throw new Error('transient refresh error')
    })

    const { container } = render(
      <PelagoAskChiefCapsule
        hostId="local"
        chiefBot={makeChief(true)}
        target={{ kind: 'local' }}
        onNavigateSection={vi.fn()}
        onDispatched={onDispatched}
      />
    )

    expect(container.querySelector('[data-pelago-chief-capsule]')?.getAttribute('data-mode')).toBe('paused')
    expect(screen.getByText('Atlas is paused')).toBeTruthy()
    expect(screen.queryByRole('textbox')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Resume' }))
    await waitFor(() => {
      expect(mocks.updateBot).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'bot-chief' }),
        { paused: false }
      )
      expect(onDispatched).toHaveBeenCalled()
      expect(mocks.toastSuccess).toHaveBeenCalledWith('Resumed Atlas.')
    })
    expect(mocks.toastError).not.toHaveBeenCalled()
  })

  it('shows no-chief status following custom company title with an Add button that opens Org', () => {
    publishPelagoOrgTerminology('local', { chiefLabel: 'Operations Lead' })
    const onNavigateSection = vi.fn()
    const { container } = render(
      <PelagoAskChiefCapsule
        hostId="local"
        chiefBot={null}
        target={{ kind: 'local' }}
        onNavigateSection={onNavigateSection}
        onDispatched={vi.fn(async () => undefined)}
      />
    )

    expect(container.querySelector('[data-pelago-chief-capsule]')?.getAttribute('data-mode')).toBe(
      'no-chief'
    )
    expect(screen.getByText('No Operations Lead yet')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Add' }))
    expect(onNavigateSection).toHaveBeenCalledWith('org')
  })

  it('blocks sending while offline and tells the user why', () => {
    const { rerender } = render(
      <PelagoAskChiefCapsule
        hostId="local"
        chiefBot={makeChief(false)}
        target={{ kind: 'local' }}
        offline
        onNavigateSection={vi.fn()}
        onDispatched={vi.fn(async () => undefined)}
      />
    )

    const input = screen.getByRole('textbox') as HTMLTextAreaElement
    expect(input.placeholder).toBe('Offline — reconnect before sending a task.')
    const sendBtn = screen.getByRole('button', { name: 'Send' }) as HTMLButtonElement
    expect(sendBtn.disabled).toBe(true)

    fireEvent.change(input, { target: { value: 'Run report' } })
    expect(screen.getByRole('status').textContent).toContain(
      'Offline — reconnect before sending a task.'
    )
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(mocks.dispatchPelagoDelegation).not.toHaveBeenCalled()
    expect(mocks.toastWarning).toHaveBeenCalledWith('Offline — reconnect before sending a task.')

    // Offline while paused also disables Resume and explains why.
    rerender(
      <PelagoAskChiefCapsule
        hostId="local"
        chiefBot={makeChief(true)}
        target={{ kind: 'local' }}
        offline
        onNavigateSection={vi.fn()}
        onDispatched={vi.fn(async () => undefined)}
      />
    )
    const resumeBtn = screen.getByRole('button', { name: 'Resume' }) as HTMLButtonElement
    expect(resumeBtn.disabled).toBe(true)
    expect(resumeBtn.closest('span[title]')?.getAttribute('title')).toBe(
      'Offline — reconnect before resuming Atlas.'
    )
  })
})
