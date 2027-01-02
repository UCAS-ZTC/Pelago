// @vitest-environment happy-dom
// The page of a matter from the places it is opened from, over the company's real tables, the host's own read of them
// and its own supervisor: what the owner sees, and what each button really does to the records.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { addMatterInstructions } from '../../../../main/bots/pelago-matter/matter-instruct'
import { readMatterDetails } from '../../../../main/bots/pelago-matter/matter-details'
import { bindHostModelLedgerWorker } from '../../../../main/bots/pelago-model-routing/pelago-model-ledger-singleton'
import { setStructuredAgentSessionHost } from '../../../../main/native-chat/agent-session-wire/host/structured-agent-session-registry'
import { PelagoDelegationSupervisor } from '../../../../main/bots/pelago-org/pelago-delegation-supervisor'
import { DelegationOpenPartsError } from '../../../../main/bots/pelago-org/pelago-matter-open-parts'
import { inProcessPelagoOrg } from '../../../../main/bots/pelago-org/pelago-org-ops'
import { PelagoOrgStore } from '../../../../main/bots/pelago-org/pelago-org-store'
import { createPelagoTaskReads } from '../../../../main/bots/pelago-org/pelago-task-reads'
import type { MatterStopResult } from '../../../../shared/ztc-bots/pelago-matter-stop-contract'
import type { Bot } from '../../../../shared/bot-types'

const host = vi.hoisted(() => ({
  calls: [] as { method: string; params: Record<string, unknown> }[],
  answer: (async () => ({})) as (method: string, params: Record<string, unknown>) => Promise<unknown>,
  openedChats: [] as string[],
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }
}))
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), host.toast, { dismiss: vi.fn() }) }))
vi.mock('@/components/dashboard/snapshot/useLiveDashboardSnapshot', () => ({
  useLiveDashboardSnapshot: () => ({ cards: [] })
}))
vi.mock('@/components/activity/inbox/use-live-access-requests', () => ({ useLiveAccessRequests: () => [] }))
vi.mock('@/lib/bot-hosts', async (original) => {
  const hosts = [{ hostId: 'local', target: { kind: 'local' } }]
  return { ...(await original<object>()), useLiveBotHosts: () => hosts }
})
vi.mock('@/lib/bot-catalog', async (original) => ({ ...(await original<object>()), useHostBots: () => BOTS }))
vi.mock('@/components/bots/bot-session-open', () => ({
  openBotChatTab: async (_bot: unknown, sessionId: string) => host.openedChats.push(sessionId) > 0,
  openBotSession: () => {}
}))
vi.mock('@/lib/bot-catalog-snapshot', async (original) => ({
  ...(await original<object>()),
  readBots: () => BOTS,
  readHostBots: () => BOTS
}))
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', async (original) => ({
  ...(await original<object>()),
  callRuntimeRpc: async (_target: unknown, method: string, params: Record<string, unknown>) => {
    host.calls.push({ method, params })
    return host.answer(method, params)
  }
}))

import { ConfirmationDialogProvider } from '@/components/dismiss/confirmation/confirmation-dialog'
import { RuntimeRpcCallError } from '@/runtime/rpc/calls/runtime-rpc-result'
import { PelagoChatDelegationPanel } from '../pelago-org/PelagoChatDelegationPanel'
import { resetPelagoOrgStateForTests } from '../pelago-org/use-pelago-org-state'
import { PelagoDelegationsCard } from '../pelago-org/PelagoDelegationsCard'
import { PelagoBriefingDecisionsCard } from '../ztc-dashboard/PelagoBriefingDecisionsCard'
import { PelagoBriefingRecentResultsCard } from '../ztc-dashboard/PelagoBriefingRecentResultsCard'
import { resetOwnerWaitingForTests } from '../ztc-dashboard/pelago-owner-waiting-store'
import type { PelagoMatterEvent } from '../../../../shared/ztc-bots/pelago-matter-contract'
import { FIXTURE_NOW, fixtureEvent, fixturePart, fixtureSheet } from './pelago-matter-fixture-data'
import { PelagoMatterProgress } from './PelagoMatterSections'
import { closePelagoMatter, openPelagoMatter } from './pelago-matter-open'
import { PelagoMatterHost } from './PelagoMatterHost'
import { instructWords } from './pelago-matter-words'

const BOTS = ['Nora', 'Ben', 'Kim'].map(
  (name) =>
    ({
      id: name.toLowerCase(), name, hostId: 'local', agent: 'pelago-direct', folderWorkspaceId: `fw-${name}`, paused: false,
      chatSessionId: `home-${name.toLowerCase()}`
    }) as unknown as Bot
)
const TARGET = { kind: 'local' } as const
let store: PelagoOrgStore
/** The owner's orders in Nora's own chat, by the time they were written. */
let orders: { itemId: string; text: string; at: number }[] = []

function openCompany(): void {
  store = PelagoOrgStore.open(':memory:')
  const remote = inProcessPelagoOrg(() => store)
  const supervisor = new PelagoDelegationSupervisor({
    store: () => remote,
    listBots: () => BOTS,
    readPolicy: async () => ({ policy: 'balanced', defaultTimeoutMinutes: 30 }),
    startSubordinateSession: async () => 'chat-new',
    sendToBotSession: async (_bot, sessionId) => sessionId ?? undefined,
    hasActiveWorkersForSession: () => false,
    emitEvent: async () => undefined,
    notifyChanged: () => {}
  })
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the parts of the runtime that the page is read from.
  const runtime = {
    bots: { list: () => BOTS, enabled: () => true },
    botGroups: { store: { memberOf: () => null } },
    listAutomations: () => [],
    listAutomationRuns: () => [],
    pelagoArtifacts: { getManySummaries: async () => [] },
    pelagoPipelines: {
      listRunsKeyset: async () => [], listStepExecutions: async () => [], findLatestStepBySession: async () => ({ kind: 'none' })
    },
    pelagoOrg: {
      ...remote,
      supervisor,
      taskReads: createPelagoTaskReads(async () => true, () => remote),
      automationGuards: { listActiveNeedsOwner: async () => [] }
    }
  } as unknown as Parameters<typeof readMatterDetails>[0]
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only Nora's chat is read, and only the orders in it.
  setStructuredAgentSessionHost({
    deps: {
      store: {
        getConversation: (id: string) => (id.startsWith('home-') || id.startsWith('chat-') ? { location: {} } : null),
        // None of these chats goes on from one that was cleared.
        latestClearedFrom: () => null,
        listRecords: () => []
      }
    },
    conversationOutline: async () => ({ entries: orders.map(({ itemId, text }) => ({ itemId, sequence: 1, preview: text, imageCount: 0 })) }),
    journalReads: async () => ({
      item: async (itemId: string) => {
        const order = orders.find((entry) => entry.itemId === itemId)!
        return { observedAt: order.at, body: { kind: 'message', role: 'user', blocks: [{ type: 'text', text: order.text }] } }
      },
      submission: async () => undefined
    }),
    conversation: async () => ({ journal: { queuedMessages: { list: async () => [] } } }),
    publishedWork: () => ({ working: false }),
    hasSession: () => false
  } as never)
  host.answer = async (method, params) => {
    switch (method) {
      case 'bots.matter.details':
        return { matter: await readMatterDetails(runtime, params.ref as never) }
      case 'bots.matter.instruct':
        return addMatterInstructions(runtime, params.ref as never, String(params.text))
      case 'bots.delegation.answer':
        return supervisor.answerQuestion({ callerBot: null, questionId: String(params.questionId), text: String(params.text) })
      case 'bots.delegation.stopPreview':
        return { preview: await supervisor.previewStop(String(params.delegationId)) }
      case 'bots.delegation.get':
        return { delegation: store.getDelegation(String(params.delegationId)) }
      case 'bots.delegation.action': {
        let stop: MatterStopResult | undefined
        try {
          const delegation = await supervisor.actOnDelegation({
            callerBot: null, ...(params as { delegationId: string; action: 'accept' }), onStopped: (result) => { stop = result }
          })
          return { delegation, ...(stop ? { stop } : {}) }
        } catch (error) {
          if (error instanceof DelegationOpenPartsError) {
            const { code, message, data } = error
            throw new RuntimeRpcCallError({ id: '1', ok: false, error: { code, message, data } } as never)
          }
          throw error
        }
      }
      case 'bots.org.ownerWaiting':
        return store.readOwnerWaiting({ ...(params as { stuckLimit: number; resultLimit: number }), now: Date.now() })
      case 'bots.org.proposals.decide':
        return { proposal: store.decideProposal(String(params.proposalId), params.decision as 'approved', null) }
      case 'bots.org.state':
        return { tree: [], delegations: store.listDelegations(), pendingProposals: [], recentAudits: [] }
      case 'bots.items.owner.list':
        return { items: [] }
      case 'pelago.pipelines.drafts.list':
        return { drafts: [] }
      default:
        throw new RuntimeRpcCallError({ ok: false, error: { code: 'method_not_found', message: method } } as never)
    }
  }
}

const task = (title: string, to: string, more: Record<string, unknown> = {}, at = Date.now() - 60_000) => {
  const { delegationId } = store.createDelegation(
    { issuerBotId: null, assigneeBotId: to, assigneeSessionId: `chat-${title}`, title, body: `${title}: please do it.`, ...more } as never,
    at
  )
  store.updateDelegation(delegationId, { status: 'in_progress' }, at)
  return delegationId
}
const statusOf = (id: string) => store.getDelegation(id)?.status
const show = (children?: React.ReactNode) =>
  render(
    <TooltipProvider>
      <ConfirmationDialogProvider>
        {children}
        <PelagoMatterHost />
      </ConfirmationDialogProvider>
    </TooltipProvider>
  )
const open = (id: string, kind: 'task' | 'sheet' = 'task') => act(() => openPelagoMatter({ hostId: 'local', ref: { kind, id } }))
const page = () => waitFor(() => {
  const found = document.querySelector<HTMLElement>('[data-pelago-matter] [data-pelago-matter-state]')
  expect(found).not.toBeNull()
  return found!.closest<HTMLElement>('[data-pelago-matter]')!
})
const press = (name: string, scope: HTMLElement = document.body) =>
  fireEvent.click(within(scope).getByRole('button', { name }))

// The dialog is loaded on demand; compiling it for the first time takes longer than a query waits.
beforeAll(async () => {
  await import('./PelagoMatterDialog')
}, 120_000)
beforeEach(() => {
  bindHostModelLedgerWorker({ call: async () => null } as never)
  host.calls.length = 0
  host.openedChats.length = 0
  orders = []
  Object.values(host.toast).forEach((spy) => spy.mockReset())
  resetOwnerWaitingForTests()
  resetPelagoOrgStateForTests()
  openCompany()
})
afterEach(() => {
  act(() => closePelagoMatter())
  cleanup()
  setStructuredAgentSessionHost(null)
  bindHostModelLedgerWorker(null)
  store.dispose()
  vi.restoreAllMocks()
})

describe('opened from', () => {
  const decisions = () => (
    <PelagoBriefingDecisionsCard
      hostId="local" bots={BOTS} target={TARGET} refreshSeq={0} onNavigateSection={() => {}} onRefreshOrg={async () => {}}
      orgState={{ pendingProposals: store.listOwnerProposals(10), delegations: [] } as never}
    />
  )

  it('the name of a row on Home, while its button still opens the request itself', async () => {
    const top = task('Sale', 'nora')
    const post = task('Post', 'ben', { issuerBotId: 'nora', issuerSessionId: 'chat-Sale', parentDelegationId: top })
    store.createProposal({
      actorBotId: 'ben', actorBotName: 'Ben', delegationId: post, action: 'exec.browser_action', targetId: 'blog.example',
      summary: 'Publish', payloadJson: JSON.stringify({ sessionId: 'chat-Post', purpose: 'Publish the post' })
    })
    show(decisions())
    const row = await waitFor(() => document.querySelector<HTMLElement>('[data-pelago-briefing-decision-row]')!)
    const [name, button] = within(row).getAllByRole('button')
    fireEvent.click(name!)
    const dialog = await page()
    expect(within(dialog).getByRole('heading', { level: 2, name: 'Sale' })).toBeTruthy()
    expect(dialog.textContent).toContain('Needs your action')
    expect(dialog.textContent).toContain('Publish the post')
    // The request is settled in the dialog that Home has for it, and the page follows.
    press('Review request', dialog)
    const request = await waitFor(() => document.querySelector<HTMLElement>('[data-pelago-briefing-approval-dialog]')!)
    // A click in the first moment does not count there, so that none lands by mistake.
    await waitFor(() => {
      const yes = within(request).queryByRole('button', { name: 'Approve' })
      if (yes) {
        fireEvent.click(yes)
      }
      expect(store.listProposals('approved')).toHaveLength(1)
    })
    await waitFor(() => expect(document.querySelector('[data-pelago-matter-state="running"]')).not.toBeNull())
    act(() => closePelagoMatter())

    fireEvent.click(button!)
    await waitFor(() => expect(document.querySelector('[data-pelago-briefing-approval-dialog]')).not.toBeNull())
    expect(document.querySelector('[data-pelago-matter]')).toBeNull()
  })

  it('a row with no matter behind it goes where it always went', async () => {
    store.createProposal({
      actorBotId: 'ben', actorBotName: 'Ben', action: 'exec.shell', targetId: 'x', summary: 'Look',
      payloadJson: JSON.stringify({ sessionId: 'gone' })
    })
    show(decisions())
    const row = await waitFor(() => document.querySelector<HTMLElement>('[data-pelago-briefing-decision-row]')!)
    fireEvent.click(within(row).getAllByRole('button')[0]!)
    await waitFor(() => expect(document.querySelector('[data-pelago-briefing-approval-dialog]')).not.toBeNull())
    expect(document.querySelector('[data-pelago-matter]')).toBeNull()
  })

  it('the name of a task on the team page; its chat keeps a button of its own', async () => {
    const top = task('Stock', 'nora')
    show(
      <PelagoDelegationsCard
        target={TARGET} delegations={store.listDelegations()} botNameById={new Map([['nora', 'Nora']])} onChanged={async () => {}}
      />
    )
    press('Stock')
    expect((await page()).dataset.pelagoMatter).toBe(top)
    expect(host.openedChats).toEqual([])
    act(() => closePelagoMatter())
    press('Open Session')
    await waitFor(() => expect(host.openedChats).toEqual(['chat-Stock']))
  })

  it('the name of a result on Home and a task in the chat that gave it', async () => {
    const top = task('Shop', 'nora')
    const part = task('Posters', 'ben', { issuerBotId: 'nora', issuerSessionId: 'home-nora', parentDelegationId: top })
    const row = {
      id: 'run:1', source: 'unified_run', title: 'Shop', who: 'Nora', occurredAt: 1, timeText: '', outcome: 'done', deliverable: null,
      unifiedRun: { id: '1', openTarget: { kind: 'delegation', delegationId: top, botId: 'nora' } }
    } as never
    show(
      <>
        <PelagoBriefingRecentResultsCard
          hostId="local" target={TARGET} offline={false} bots={BOTS} botNameById={new Map()} rows={[row]} doneCount={1} failedCount={0}
          loading={false} error={null} onRetry={() => {}} onRefreshOrg={async () => {}} onRefreshCards={async () => {}}
          onSelectDrillDown={() => {}}
        />
        <PelagoChatDelegationPanel sessionId="home-nora" target={TARGET} />
      </>
    )
    press('Shop')
    expect((await page()).dataset.pelagoMatter).toBe(top)
    act(() => closePelagoMatter())

    fireEvent.click(await waitFor(() => document.querySelector<HTMLElement>('[data-pelago-chat-tasks-toggle]')!))
    fireEvent.click(document.querySelector<HTMLElement>(`[data-pelago-open-matter="${part}"]`)!)
    expect((await page()).dataset.pelagoMatter).toBe(top)
  })
})

describe('the page', () => {
  it('stays light for one task, and shows four levels as a tree', async () => {
    const top = task('Shop', 'nora')
    show()
    open(top)
    const dialog = await page()
    expect(dialog.querySelector('[data-pelago-matter-parts]')).toBeNull()
    expect(dialog.textContent).toContain('In progress')
    act(() => closePelagoMatter())

    let parent = top
    for (const [title, to] of [['Posters', 'ben'], ['Print', 'kim'], ['Paper', 'ben']]) {
      parent = task(title!, to!, { issuerBotId: 'nora', parentDelegationId: parent })
    }
    open(parent)
    const tree = await page()
    expect(tree.dataset.pelagoMatter).toBe(top)
    expect([...tree.querySelectorAll<HTMLElement>('[data-pelago-matter-part]')].map((row) => row.dataset.level)).toEqual(['0', '1', '2', '3'])
  })

  it('says what could not be read and reads it again on request', async () => {
    const top = task('Shop', 'nora')
    const broken = vi.spyOn(store, 'listMatterSheetsOfAllTime').mockImplementation(() => { throw new Error('locked') })
    show()
    open(top)
    const dialog = await page()
    expect(dialog.querySelector('[data-pelago-matter-unread]')?.textContent).toContain('Could not be read: approvals')
    broken.mockRestore()
    press('Retry', dialog)
    await waitFor(() => expect(dialog.querySelector('[data-pelago-matter-unread]')).toBeNull())
  })

  it('says that it cannot be read instead of showing nothing', async () => {
    const top = task('Shop', 'nora')
    const broken = vi.spyOn(store, 'readMatterTopTask').mockImplementation(() => { throw new Error('locked') })
    show()
    open(top)
    await screen.findByText('This matter could not be read.')
    broken.mockRestore()
    press('Retry')
    expect((await page()).textContent).toContain('Shop')
  })

  it('accepts after asking about open parts, in the words chosen', async () => {
    const top = task('Shop', 'nora')
    const part = task('Posters', 'ben', { issuerBotId: 'nora', parentDelegationId: top })
    store.updateDelegation(top, { status: 'submitted', summary: 'All done.', settledAt: Date.now() })
    show()
    open(top)
    press('Accept', await page())
    const question = await screen.findByText('Open parts: 1')
    const dialog = question.closest<HTMLElement>('[role="dialog"]')!
    fireEvent.click(within(dialog).getByRole('radio', { name: 'Accept and stop the rest' }))
    press('Accept', dialog)
    await waitFor(() => expect([statusOf(top), statusOf(part)]).toEqual(['accepted', 'canceled']))
    await waitFor(() => expect(document.querySelector('[data-pelago-matter-state="done"]')).not.toBeNull())
  })

  it('stops the matter with all below it, only after a yes', async () => {
    const top = task('Shop', 'nora')
    const part = task('Posters', 'ben', { issuerBotId: 'nora', parentDelegationId: top })
    show()
    open(top)
    press('Stop this matter', await page())
    const ask = async () => (await screen.findByText('Stop this matter?')).closest<HTMLElement>('[role="dialog"]')!
    press('Back', await ask())
    await waitFor(() => expect(screen.queryByText('Stop this matter?')).toBeNull())
    expect([statusOf(top), statusOf(part)]).toEqual(['in_progress', 'in_progress'])
    press('Stop this matter', await page())
    press('Stop this matter', await ask())
    await waitFor(() => expect([statusOf(top), statusOf(part)]).toEqual(['canceled', 'canceled']))
  })

  it('stops an order in a chat with one question for all its tasks, and leaves the next order alone', async () => {
    const at = Date.now() - 100_000
    orders = [{ itemId: 'm1', text: 'Get prices', at }, { itemId: 'm2', text: 'Write the menu', at: at + 50_000 }]
    const fromChat = { issuerBotId: 'nora', issuerSessionId: 'home-nora' }
    const first = task('Supplier A', 'ben', fromChat, at + 1_000)
    const second = task('Supplier B', 'kim', fromChat, at + 2_000)
    const menu = task('Menu', 'kim', fromChat, at + 60_000)
    show()
    open(second)
    const dialog = await page()
    expect(within(dialog).getByRole('heading', { level: 2, name: 'Get prices' })).toBeTruthy()
    press('Stop this matter', dialog)
    const question = (await screen.findByText('Stop this matter?')).closest<HTMLElement>('[role="dialog"]')!
    expect(question.textContent).toContain('Supplier A')
    expect(question.textContent).toContain('Supplier B')
    expect(question.textContent).not.toContain('Menu')
    press('Stop this matter', question)
    await waitFor(() => expect([first, second, menu].map(statusOf)).toEqual(['canceled', 'canceled', 'in_progress']))
  })

  it('sends added words as the answer to the one open question, or as more instructions, as the owner says', async () => {
    const top = task('Shop', 'nora')
    const ask = (text: string) =>
      store.createDelegationQuestion({
        direction: 'upward', sourceKind: 'delegation', delegationId: top, taskTitle: 'Shop', askerBotId: 'nora',
        askerSessionId: 'chat-Shop', questionText: text, questionNorm: text, hopChain: [], currentTargetBotId: null
      }).questionId
    const name = ask('What is the name of the shop?')
    show()
    open(top)
    const dialog = await page()
    const write = (text: string): void => {
      press('Add instructions', dialog)
      fireEvent.change(within(dialog).getByRole('textbox', { name: 'Add instructions' }), { target: { value: text } })
    }
    write('Galaxy')
    expect(dialog.querySelector('[data-pelago-matter-open-question]')?.textContent).toContain('What is the name of the shop?')
    expect(within(dialog).queryByRole('button', { name: 'Send' })).toBeNull()
    // The keyboard does not choose between the two.
    fireEvent.keyDown(within(dialog).getByRole('textbox'), { key: 'Enter', ctrlKey: true })
    expect(host.calls.filter(({ method }) => /instruct|delegation\.answer/.test(method))).toEqual([])
    press('Send as answer', dialog)
    await waitFor(() => expect(store.getDelegationQuestion(name)).toMatchObject({ status: 'answered', answerText: 'Galaxy' }))
    await waitFor(() => expect(within(dialog).queryByRole('textbox')).toBeNull())
    expect(host.calls.some(({ method }) => method === 'bots.matter.instruct')).toBe(false)
    await waitFor(() => expect(dialog.querySelector('[data-pelago-matter-owner-waits]')).toBeNull())
    act(() => closePelagoMatter())

    // With two open questions nobody can say which one is meant.
    ask('Which street?')
    ask('Which colour?')
    open(top)
    const again = await page()
    press('Add instructions', again)
    expect(within(again).getByRole('button', { name: 'Send' })).toBeTruthy()
    expect(again.querySelector('[data-pelago-matter-open-question]')).toBeNull()
  })

  it('says once what is waited for, and names a workflow as what it is', () => {
    const waits = { note: '', updatedAt: FIXTURE_NOW, source: 'waiting_approval', waitingOnKind: 'approval' } as const
    const gate = fixtureSheet({
      action: 'pipeline.gate_approval', actorBotName: 'Good morning',
      payloadJson: JSON.stringify({ title: 'Publish it?', prompt: '', pausedReason: 'human_approval' })
    })
    const progress = (events: PelagoMatterEvent[]) =>
      render(<PelagoMatterProgress matter={{ state: 'needs_owner', parts: [fixturePart({ progress: waits })], events }} now={FIXTURE_NOW} />).container
    const asked = progress([fixtureEvent({ kind: 'sheet', who: 'Good morning', outcome: 'open', sheet: gate })])
    expect(asked.querySelectorAll('li')).toHaveLength(1)
    expect(asked.textContent).toContain('The workflow \u201cGood morning\u201d asked you to confirm')
    expect(asked.textContent?.match(/Good morning/g)).toHaveLength(1)
    // Nothing in the list says it: then the last line does.
    expect(progress([]).textContent).toContain('Waiting for your approval')
  })

  it('says of added words whether they still wait or have arrived', () => {
    const events = [
      fixtureEvent({ kind: 'instructed', who: null, note: 'Large cups too.' }),
      fixtureEvent({ kind: 'instructed', who: null, note: 'Name the price.', outcome: 'open' })
    ]
    const list = render(<PelagoMatterProgress matter={{ state: 'running', parts: [], events }} now={FIXTURE_NOW} />).container
    expect([...list.querySelectorAll('li')].map((line) => /added instructions( \(queued\))?/.exec(line.textContent ?? '')?.[0])).toEqual([
      'added instructions',
      'added instructions (queued)'
    ])
    const say = (key: string, words: string) => (key.endsWith('.queued') ? words : '')
    expect(instructWords({ outcome: 'waits', name: 'Nora' }, say as never)).toEqual({
      isSent: true,
      text: 'Queued. {{name}} gets it once the approval of the current step is decided.'
    })
  })

  it('shows the whole order on request exactly when it is cut', async () => {
    const cut = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(60)
    const shown = vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(40)
    const top = task('Shop', 'nora')
    show()
    open(top)
    press('Show all', await page())
    expect(document.querySelector('[data-pelago-matter-order]')?.className).not.toContain('line-clamp')
    press('Show less', await page())
    act(() => closePelagoMatter())
    cut.mockReturnValue(40)
    open(top)
    expect(within(await page()).queryByRole('button', { name: 'Show all' })).toBeNull()
    shown.mockRestore()
  })

  it('keeps the words of an instruction that was not sent, and Escape closes only its field', async () => {
    const top = task('Shop', 'nora')
    show()
    open(top)
    const dialog = await page()
    press('Add instructions', dialog)
    const field = within(dialog).getByRole('textbox', { name: 'Add instructions' })
    await waitFor(() => expect(document.activeElement).toBe(field))
    fireEvent.change(field, { target: { value: 'Open at nine.' } })
    // Meanwhile Nora handed in: her report is not written round.
    store.updateDelegation(top, { status: 'submitted', summary: 'Ready.', settledAt: Date.now() })
    press('Send', dialog)
    await waitFor(() => expect(host.toast.warning).toHaveBeenCalledWith(expect.stringContaining('Nora has reported the result')))
    expect((within(dialog).getByRole('textbox') as HTMLTextAreaElement).value).toBe('Open at nine.')
    fireEvent.keyDown(within(dialog).getByRole('textbox'), { key: 'Escape' })
    await waitFor(() => expect(within(dialog).queryByRole('textbox')).toBeNull())
    expect(document.querySelector('[data-pelago-matter]')).not.toBeNull()
  })
})
