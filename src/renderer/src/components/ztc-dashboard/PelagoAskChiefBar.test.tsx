// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../../shared/bot-types'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'

const mocks = vi.hoisted(() => ({
  openBotHomeTab: vi.fn(),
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
vi.mock('@/lib/bot-catalog', () => ({
  openBotHomeTab: (...args: unknown[]) => mocks.openBotHomeTab(...args),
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
vi.mock('../pelago-org/pelago-org-display', () => ({
  usePelagoOrgTerminology: () => ({ chiefLabel: 'Chief of Staff' })
}))
vi.mock('@/pelago-shell/pelago-topbar-context', () => ({
  usePelagoTopBarMounted: () => true
}))
const storeRepos = vi.hoisted(() => ({ current: [] as unknown[] }))
vi.mock('@/store/index', () => ({
  useAppStore: (selector: (s: { openModal: () => void; repos: unknown[] }) => unknown) =>
    selector({ openModal: vi.fn(), repos: storeRepos.current })
}))

import { RuntimeRpcCallError } from '@/runtime/rpc/calls/runtime-rpc-result'
import { PelagoAskChiefBar } from './PelagoAskChiefBar'

function makeChief(paused: boolean): Bot {
  return {
    id: 'bot-chief',
    name: 'Atlas',
    hostId: LOCAL_EXECUTION_HOST_ID,
    folder: 'bot-chief',
    folderWorkspaceId: 'fw-chief',
    agent: 'pelago-direct',
    avatar: null,
    paused,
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

beforeEach(() => {
  vi.clearAllMocks()
  mocks.listProviders.mockRejectedValue(new Error('offline'))
  window.sessionStorage.clear()
})

afterEach(() => {
  cleanup()
})

describe('PelagoAskChiefBar', () => {
  it('suggests everyday tasks, and a code task only when there is a project', () => {
    const chips = (): string[] => {
      cleanup()
      render(
        <PelagoAskChiefBar
          chiefBot={makeChief(false)}
          target={{ kind: 'local' }}
          onNavigateSection={vi.fn()}
          onDispatched={vi.fn(async () => undefined)}
        />
      )
      return screen.getAllByRole('button').map((button) => button.textContent ?? '')
    }
    storeRepos.current = []
    expect(chips()).toEqual(
      expect.arrayContaining(['Write a document', 'Collect information', 'Plan my week'])
    )
    expect(chips()).not.toContain('Change code and test it')
    storeRepos.current = [{ id: 'home', kind: 'folder' }]
    expect(chips()).not.toContain('Change code and test it')
    storeRepos.current = [{ id: 'repo-1' }]
    expect(chips()).toContain('Change code and test it')
    storeRepos.current = []
  })

  it('asks to finish a suggestion before handing it over', () => {
    render(
      <PelagoAskChiefBar
        chiefBot={makeChief(false)}
        target={{ kind: 'local' }}
        onNavigateSection={vi.fn()}
        onDispatched={vi.fn(async () => undefined)}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: /Write a document/ }))
    fireEvent.submit(screen.getByRole('textbox').closest('form')!)
    expect(mocks.toastWarning).toHaveBeenCalledWith('Finish the sentence first, then send it.')
    expect(mocks.dispatchPelagoDelegation).not.toHaveBeenCalled()
  })

  it('shows paused badge & banner with Resume action and blocks submit while chief is paused', async () => {
    const onDispatched = vi.fn(async () => undefined)
    mocks.updateBot.mockResolvedValue(makeChief(false))

    render(
      <PelagoAskChiefBar
        chiefBot={makeChief(true)}
        target={{ kind: 'local' }}
        onNavigateSection={vi.fn()}
        onDispatched={onDispatched}
      />
    )

    expect(screen.getByText('Paused')).toBeTruthy()
    expect(screen.getByText(/Atlas is paused/i)).toBeTruthy()
    const input = screen.getByLabelText(/Directive for Chief of Staff/i)
    fireEvent.change(input, { target: { value: 'Check blockers' } })
    const formSubmit = input.closest('form')!.querySelector('button[type="submit"]') as HTMLButtonElement
    expect(formSubmit.disabled).toBe(true)

    fireEvent.submit(input.closest('form')!)
    expect(mocks.toastWarning).toHaveBeenCalled()
    expect(mocks.openBotHomeTab).not.toHaveBeenCalled()
    expect(mocks.dispatchPelagoDelegation).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: /^Resume$/i }))
    await waitFor(() => {
      expect(mocks.updateBot).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'bot-chief' }),
        { paused: false }
      )
      expect(onDispatched).toHaveBeenCalled()
    })
  })

  it('sends directly in chat mode and opens Home tab with send option', async () => {
    mocks.openBotHomeTab.mockResolvedValue(true)
    render(
      <PelagoAskChiefBar
        chiefBot={makeChief(false)}
        target={{ kind: 'local' }}
        onNavigateSection={vi.fn()}
        onDispatched={vi.fn(async () => undefined)}
      />
    )

    expect(screen.queryByText('Paused')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Direct Chat/i }))
    const input = screen.getByLabelText(/Directive for Chief of Staff/i)
    fireEvent.change(input, { target: { value: 'Review today status' } })
    fireEvent.click(screen.getByRole('button', { name: /Send to Chief of Staff/i }))

    await waitFor(() => {
      expect(mocks.openBotHomeTab).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'bot-chief' }),
        expect.objectContaining({ send: 'Review today status', onSent: expect.any(Function) })
      )
    })
  })

  it('shows resumed success toast and does not falsely report resume failure if onDispatched rejects', async () => {
    mocks.updateBot.mockResolvedValue(makeChief(false))
    const onDispatched = vi.fn(async () => {
      throw new Error('transient refresh error')
    })

    render(
      <PelagoAskChiefBar
        chiefBot={makeChief(true)}
        target={{ kind: 'local' }}
        onNavigateSection={vi.fn()}
        onDispatched={onDispatched}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: /^Resume$/i }))
    await waitFor(() => {
      expect(mocks.updateBot).toHaveBeenCalled()
      expect(onDispatched).toHaveBeenCalled()
      expect(mocks.toastSuccess).toHaveBeenCalledWith(expect.stringContaining('Resumed Atlas'))
    })
    expect(mocks.toastError).not.toHaveBeenCalled()
  })

  it('clears prompt and warns (avoiding duplicate-send) when send succeeded via onSent but opening chat tab failed', async () => {
    mocks.openBotHomeTab.mockImplementation(async (_bot: unknown, opts?: { onSent?: () => void }) => {
      opts?.onSent?.()
      return false
    })
    render(
      <PelagoAskChiefBar
        chiefBot={makeChief(false)}
        target={{ kind: 'local' }}
        onNavigateSection={vi.fn()}
        onDispatched={vi.fn(async () => undefined)}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: /Direct Chat/i }))
    const input = screen.getByLabelText(/Directive for Chief of Staff/i) as HTMLTextAreaElement
    fireEvent.change(input, { target: { value: 'Ship Q4 plan' } })
    fireEvent.click(screen.getByRole('button', { name: /Send to Chief of Staff/i }))

    await waitFor(() => {
      expect(input.value).toBe('')
      expect(mocks.toastWarning).toHaveBeenCalled()
    })
    expect(mocks.toastError).not.toHaveBeenCalled()
  })

  it('[R2-33] wraps empty-input disabled Dispatch button with localized Tooltip', () => {
    render(
      <PelagoAskChiefBar
        chiefBot={makeChief(false)}
        target={{ kind: 'local' }}
        onNavigateSection={vi.fn()}
        onDispatched={vi.fn(async () => undefined)}
      />
    )

    const dispatchBtn = screen.getByRole('button', {
      name: /Dispatch Task/i
    }) as HTMLButtonElement
    expect(dispatchBtn.disabled).toBe(true)
    expect(dispatchBtn.closest('span[title]')?.getAttribute('title')).toBe(
      'Enter a task instruction before dispatching.'
    )
  })

  function send(chief: Bot, modeButton: RegExp, submitButton: RegExp): HTMLTextAreaElement {
    render(
      <PelagoAskChiefBar
        chiefBot={chief}
        target={{ kind: 'local' }}
        onNavigateSection={vi.fn()}
        onDispatched={vi.fn(async () => undefined)}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: modeButton }))
    const input = screen.getByLabelText(/Directive for Chief of Staff/i) as HTMLTextAreaElement
    fireEvent.change(input, { target: { value: 'Hello' } })
    fireEvent.click(screen.getByRole('button', { name: submitButton }))
    return input
  }

  function expectConnectModelToast(): void {
    const [text, options] = mocks.toastWarning.mock.calls[0] as [
      string,
      { action: { label: string; onClick: () => void } }
    ]
    expect(text).toMatch(/No AI model is connected yet/)
    expect(text).not.toMatch(/sign-in/)
    options.action.onClick()
    expect(mocks.openModels).toHaveBeenCalled()
  }

  it.each([
    ['Assign Task', /Assign Task/i, /Dispatch Task/i],
    ['Direct Chat', /Direct Chat/i, /Send to Chief of Staff/i]
  ])(
    '%s without a usable model keeps the words and offers to connect one',
    async (_name, modeButton, submitButton) => {
      mocks.listProviders.mockResolvedValue({ providers: [], routeGroups: [] })
      const input = send(makeChief(false), modeButton, submitButton)

      await waitFor(() => expect(mocks.toastWarning).toHaveBeenCalled())
      expectConnectModelToast()
      expect(input.value).toBe('Hello')
      expect(mocks.openBotHomeTab).not.toHaveBeenCalled()
      expect(mocks.dispatchPelagoDelegation).not.toHaveBeenCalled()
    }
  )

  function rejected(message: string): RuntimeRpcCallError {
    return new RuntimeRpcCallError({
      id: '1',
      ok: false,
      error: { code: 'runtime_error', message, data: { rejection: { kind: 'modelNotSelected' } } },
      _meta: { runtimeId: 'r' }
    })
  }

  it('words a message the host turned down for want of a model the same way', async () => {
    mocks.openBotHomeTab.mockRejectedValue(rejected('Pelago Direct has no model selected.'))
    send(makeChief(false), /Direct Chat/i, /Send to Chief of Staff/i)
    await waitFor(() => expect(mocks.toastWarning).toHaveBeenCalled())
    expectConnectModelToast()
    expect(mocks.toastError).not.toHaveBeenCalled()
  })

  it('leaves agents with their own sign-in to their own words', async () => {
    mocks.openBotHomeTab.mockRejectedValue(rejected('raw'))
    send({ ...makeChief(false), agent: 'claude' }, /Direct Chat/i, /Send to Chief of Staff/i)
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalled())
    expect(mocks.listProviders).not.toHaveBeenCalled()
    expect(mocks.toastError.mock.calls[0]?.[0]).toMatch(/Claude Code has no model selected/)
  })
})
