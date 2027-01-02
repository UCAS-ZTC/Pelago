// @vitest-environment happy-dom
// "New workflow" asks one question; the words go to an employee as the owner's message and are never lost.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../../shared/bot-types'
import { ADA, BEN, employee } from './workflow-plan.test-fixture'

const app = vi.hoisted(() => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
  open: vi.fn(async (_bot: unknown, options?: { send?: string; onSent?: () => void }) => {
    options?.onSent?.()
    return true
  }),
  waiting: 0,
  tools: { status: 'ready', tools: { own: [], hostShared: [] } } as unknown,
  facts: { skills: [] as string[], asksEveryCall: false },
  connect: vi.fn(),
  openModal: vi.fn(),
  openPage: vi.fn()
}))
vi.mock('@/components/settings/navigation/open-tools-page', () => ({ openToolsPage: app.openPage }))
vi.mock('sonner', () => ({ toast: app.toast }))
vi.mock('@/lib/bot-catalog', () => ({ openBotHomeTab: app.open, sendBotChatMessage: vi.fn() }))
vi.mock('@/components/bots/bot-send-failure', () => ({
  stopSendWithoutModel: vi.fn(async () => false),
  toastBotSendFailure: vi.fn()
}))
vi.mock('@/components/bots/use-bots-waiting-for-model', () => ({
  useBotsWaitingForModel: (bots: unknown[]) => (bots.length > 0 ? app.waiting : 0)
}))
vi.mock('@/components/bots/bot-tool-checks', () => ({ useBotTools: () => ({ view: app.tools }) }))
vi.mock('./use-workflow-host-facts', () => ({ useWorkflowHostFacts: () => app.facts }))
vi.mock('@/components/settings/navigation/open-model-connect-dialog', () => ({
  openPelagoModelConnectDialog: app.connect
}))
vi.mock('@/store/index', () => ({
  useAppStore: (select: (state: unknown) => unknown) =>
    select({ openModal: app.openModal })
}))

import { PelagoWorkflowRequestDialog } from './PelagoWorkflowRequestDialog'

const onClose = vi.fn()
const onUseTemplate = vi.fn()
const onFillIn = vi.fn()

function show(bots: Bot[] = [BEN, ADA], offline = false): ReturnType<typeof render> {
  return render(
    <PelagoWorkflowRequestDialog
      hostId="local"
      target={{ kind: 'local' }}
      bots={bots}
      offline={offline}
      onUseTemplate={onUseTemplate}
      onFillIn={onFillIn}
      onClose={onClose}
    />
  )
}
const box = (): HTMLTextAreaElement => screen.getByRole('textbox')
const type = (words: string): void => {
  fireEvent.change(box(), { target: { value: words } })
}

beforeEach(() => {
  vi.clearAllMocks()
  window.sessionStorage.clear()
  app.waiting = 0
  app.facts = { skills: [], asksEveryCall: false }
  app.tools = { status: 'ready', tools: { own: [], hostShared: [] } }
})
afterEach(cleanup)

describe('"New workflow"', () => {
  it('sends the words with a sentence in front to the chief by default, and opens the chat', async () => {
    show()
    expect(document.activeElement).toBe(box())
    expect(screen.getByRole('button', { name: 'Send to Ada' }).hasAttribute('disabled')).toBe(true)
    type('Every Monday, count the orders.')
    fireEvent.click(screen.getByRole('button', { name: 'Send to Ada' }))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    const [bot, options] = app.open.mock.calls[0]!
    expect(bot).toMatchObject({ id: 'ada' })
    expect(options?.send).toMatch(/show me the plan first[\s\S]+Every Monday, count the orders\.$/)
    cleanup()
    show()
    expect(box().value).toBe('')
  })

  it('keeps the words when it was closed by accident', () => {
    show().unmount()
    show()
    type('Half a thought')
    cleanup()
    show()
    expect(box().value).toBe('Half a thought')
  })

  it('fills in an example and gives the own words back', () => {
    show()
    type('My own words')
    fireEvent.click(screen.getByRole('button', { name: 'Daily industry news' }))
    expect(box().value).toContain('coffee trade')
    fireEvent.click(screen.getByRole('button', { name: 'Back to my own words' }))
    expect(box().value).toBe('My own words')
  })

  it('puts the name of an own tool where the caret is', () => {
    app.tools = {
      status: 'ready',
      tools: {
        own: [{ name: 'shop' }],
        hostMcpServers: true,
        hostShared: [{ id: '1', name: 'muted', disabled: true }]
      }
    }
    app.facts = { skills: ['invoices'], asksEveryCall: false }
    show()
    type('Use  daily')
    box().setSelectionRange(4, 4)
    fireEvent.click(screen.getByRole('button', { name: 'shop' }))
    expect(box().value).toBe('Use “shop” daily')
    expect(screen.getByRole('button', { name: 'invoices' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'muted' })).toBeNull()
  })

  it('leads to the page where tools are added when there are none', () => {
    show()
    fireEvent.click(screen.getByRole('button', { name: 'Add tools' }))
    expect(app.openPage).toHaveBeenCalledWith()
  })

  it('says when no model is connected, and offers the way to one', () => {
    app.waiting = 1
    show()
    type('Something')
    expect(screen.getByRole('button', { name: 'Send to Ada' }).hasAttribute('disabled')).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Connect a model' }))
    expect(app.connect).toHaveBeenCalledWith({ kind: 'local' })
  })

  it('says when nobody is employed or everybody is paused, and offers the way out', () => {
    show([])
    expect(screen.getByText(/Nobody works for you yet/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Browse employee templates' }))
    expect(app.openModal).toHaveBeenCalledWith('bot-templates')
    cleanup()
    show([employee('cy', 'Cy', { paused: true })])
    expect(screen.getByText(/All your employees are paused/)).toBeTruthy()
  })

  it('has the two other ways at the bottom', () => {
    show()
    fireEvent.click(screen.getByRole('button', { name: 'Start from a ready-made template' }))
    expect(onUseTemplate).toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Fill it in myself' }))
    expect(onFillIn).toHaveBeenCalled()
  })

  it('does not send to a host that is offline', () => {
    show(undefined, true)
    type('Something')
    expect(screen.getByRole('button', { name: 'Send to Ada' }).hasAttribute('disabled')).toBe(true)
    expect(screen.getByText(/not connected right now/)).toBeTruthy()
  })
})
