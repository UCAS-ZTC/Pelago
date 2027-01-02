// Unit & integration tests for superior->subordinate handoff promotion, rework detection,
// validation fences (paused, missing, duplicate names, self, depth, authority, budget), and Direct/CLI parity.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { OWNER_ACTS_FOR } from '../../../shared/bots/bot-acts-for'
import { PELAGO_MAX_DELEGATION_DEPTH } from '../../../shared/ztc-bots/pelago-org-schema'
import { PelagoPolicyRouteBlockedError } from '../pelago-model-routing/pelago-auto-routing'
import type * as RecipientRouting from '../../runtime/rpc/methods/orchestration/messaging/recipient-routing'
import {
  journals,
  sessionsOf
} from '../../runtime/rpc/methods/orchestration/messaging/bot-recipient.test-fixture'
import {
  deriveHandoffDelegationTitle,
  resolveUniqueBotTarget
} from './pelago-handoff-delegation'
import { createOrgHandoffFixture } from './pelago-handoff-delegation.test-fixture'

vi.mock(
  '../bot-session-tabs',
  async () =>
    (await import('../../runtime/rpc/methods/orchestration/messaging/bot-recipient.test-fixture'))
      .botSessionTabsMock
)
vi.mock(
  '../bot-chat-session',
  async () =>
    (await import('../../runtime/rpc/methods/orchestration/messaging/bot-recipient.test-fixture'))
      .botChatSessionMock
)
vi.mock(
  '../bot-chat-mail-hold',
  async () =>
    (await import('../../runtime/rpc/methods/orchestration/messaging/bot-recipient.test-fixture'))
      .botChatMailHoldMock
)
vi.mock(
  '../bot-chat-status-line',
  async () =>
    (await import('../../runtime/rpc/methods/orchestration/messaging/bot-recipient.test-fixture'))
      .botChatStatusLineMock
)
vi.mock(
  '../../runtime/rpc/methods/orchestration/messaging/recipient-routing',
  async (original) =>
    (
      await import('../../runtime/rpc/methods/orchestration/messaging/bot-recipient.test-fixture')
    ).recipientRoutingMock(await original<typeof RecipientRouting>())
)

const cleanups: (() => void)[] = []

afterEach(() => {
  while (cleanups.length > 0) {
    cleanups.pop()?.()
  }
  vi.restoreAllMocks()
})

describe('pure helpers: title derivation and duplicate-name target resolution', () => {
  it('uses explicit subject or extracts and truncates the first sentence without splitting filenames', () => {
    expect(deriveHandoffDelegationTitle('Price list', 'Body text')).toBe('Price list')
    expect(
      deriveHandoffDelegationTitle(
        undefined,
        'Check prices.xlsx and verify v1.2 totals. Then email the summary.'
      )
    ).toBe('Check prices.xlsx and verify v1.2 totals.')
    expect(
      deriveHandoffDelegationTitle('', '请整理第四季度报价单。然后再核对一遍汇总。')
    ).toBe('请整理第四季度报价单。')
    const derived = deriveHandoffDelegationTitle(undefined, `${'word '.repeat(40)}tail`)
    expect(derived.length).toBeLessThanOrEqual(120)
    expect(derived.endsWith('\u2026')).toBe(true)
  })

  it('flags duplicate bot names as ambiguous while allowing exact ID resolution', () => {
    const bots = [
      { id: 'a1', name: 'Analyst' },
      { id: 'a2', name: 'Analyst' }
    ]
    expect(resolveUniqueBotTarget(bots, 'Analyst')).toMatchObject({ kind: 'ambiguous' })
    expect(resolveUniqueBotTarget(bots, 'a2')).toEqual({ kind: 'found', bot: bots[1] })
    expect(resolveUniqueBotTarget(bots, 'Missing')).toEqual({
      kind: 'not_found',
      selector: 'Missing'
    })
  })
})

describe('Requirement 1 & 2: subordinate handoff promotion vs peer/reverse/new_chat/question', () => {
  it.each(['direct', 'cli'] as const)(
    'promotes direct superior->subordinate handoff (%s) into tracked delegation with inferred parent and notifyPolicy=each',
    async (mode) => {
      const f = createOrgHandoffFixture(cleanups)
      const parent = await f.supervisor.dispatch({
        issuerBot: f.chief,
        issuerSessionId: f.chief.chatSessionId,
        toBot: f.opsLead.id,
        title: 'Q4 pricing',
        body: 'Coordinate price sheet.'
      })
      const leadSession = parent.assigneeSessionId!
      const res =
        mode === 'direct'
          ? await f.viaDirect(f.opsLead, leadSession, {
              toBot: 'OpsSub',
              kind: 'handoff',
              body: 'Build the Q4 price sheet now. Include unit margins.'
            })
          : ((await f.viaCliRpc(leadSession, {
              to: 'bot:OpsSub',
              type: 'handoff',
              subject: 'Build the Q4 price sheet now.',
              body: 'Build the Q4 price sheet now. Include unit margins.'
            })) as Record<string, unknown>)

      expect(res.promotedToDelegation).toBe(true)
      expect(res.handoffAction).toBe('dispatched')
      expect(String(res.delegationId)).toMatch(/^D-/)
      expect(String(res.next)).toContain(String(res.delegationId))
      expect(String(res.next)).toMatch(/formal task/i)
      expect(String(res.next)).toMatch(/wake you/i)

      const created = f.store.getDelegation(String(res.delegationId))
      expect(created).toMatchObject({
        issuerBotId: f.opsLead.id,
        assigneeBotId: f.opsSub.id,
        parentDelegationId: parent.delegationId,
        notifyPolicy: 'each',
        title: 'Build the Q4 price sheet now.',
        body: 'Build the Q4 price sheet now. Include unit margins.',
        status: 'in_progress'
      })
      expect(f.db.listOpenIncomingBotRequests(f.opsSub.id)).toHaveLength(0)
      expect(f.armed).toHaveBeenCalled()
    }
  )

  it.each(['direct', 'cli'] as const)(
    'promotes skip-level superior->grandchild handoff (%s) into a formal delegation',
    async (mode) => {
      const f = createOrgHandoffFixture(cleanups)
      const res =
        mode === 'direct'
          ? await f.viaDirect(f.chief, f.chief.chatSessionId!, {
              toBot: 'OpsSub',
              kind: 'handoff',
              subject: 'Urgent audit',
              body: 'Audit Q4 numbers.'
            })
          : ((await f.viaCliRpc(f.chief.chatSessionId!, {
              to: 'bot:OpsSub',
              type: 'handoff',
              subject: 'Urgent audit',
              body: 'Audit Q4 numbers.'
            })) as Record<string, unknown>)

      expect(res.handoffAction).toBe('dispatched')
      expect(f.store.getDelegation(String(res.delegationId))).toMatchObject({
        issuerBotId: f.chief.id,
        assigneeBotId: f.opsSub.id,
        notifyPolicy: 'each',
        status: 'in_progress'
      })
    }
  )

  it.each(['direct', 'cli'] as const)(
    'keeps peer, cross-department, and reverse (subordinate->superior) handoffs as mail with non-subordinate note (%s)',
    async (mode) => {
      const f = createOrgHandoffFixture(cleanups)
      const cases = [
        { label: 'peer lead', from: f.opsLead, to: f.finLead },
        { label: 'cross-dept', from: f.opsLead, to: f.finSub },
        { label: 'reverse member->lead', from: f.opsSub, to: f.opsLead },
        { label: 'reverse lead->chief', from: f.opsLead, to: f.chief }
      ]
      for (const c of cases) {
        const res =
          mode === 'direct'
            ? await f.viaDirect(c.from, c.from.chatSessionId!, {
                toBot: c.to.name,
                kind: 'handoff',
                subject: `Help (${c.label})`,
                body: `Please take this (${c.label}).`
              })
            : ((await f.viaCliRpc(c.from.chatSessionId!, {
                to: `bot:${c.to.name}`,
                type: 'handoff',
                subject: `Help (${c.label})`,
                body: `Please take this (${c.label}).`
              })) as Record<string, unknown>)
        expect(res.promotedToDelegation, c.label).toBeUndefined()
        expect(String(res.next), c.label).toContain(`${c.to.name} is not your subordinate`)
        expect(String(res.next), c.label).toContain('accept it')
      }
      expect(f.store.listDelegations({})).toHaveLength(0)
    }
  )

  it.each(['direct', 'cli'] as const)(
    'keeps new_chat handoffs and questions to subordinates as ordinary mail (%s)',
    async (mode) => {
      const f = createOrgHandoffFixture(cleanups)
      const qRes =
        mode === 'direct'
          ? await f.viaDirect(f.opsLead, f.opsLead.chatSessionId!, {
              toBot: 'OpsSub',
              kind: 'question',
              subject: 'Status check',
              body: 'How far along is it?'
            })
          : ((await f.viaCliRpc(f.opsLead.chatSessionId!, {
              to: 'bot:OpsSub',
              type: 'question',
              subject: 'Status check',
              body: 'How far along is it?'
            })) as Record<string, unknown>)
      expect(qRes.promotedToDelegation).toBeUndefined()
      expect(String(qRes.next)).not.toContain('not your subordinate')

      const newChatRes =
        mode === 'direct'
          ? await f.viaDirect(f.opsLead, f.opsLead.chatSessionId!, {
              toBot: 'OpsSub',
              kind: 'handoff',
              subject: 'Side chat',
              body: 'Open a separate chat for notes.',
              newChat: true
            })
          : ((await f.viaCliRpc(f.opsLead.chatSessionId!, {
              to: 'bot:OpsSub',
              type: 'handoff',
              subject: 'Side chat',
              body: 'Open a separate chat for notes.',
              chat: 'new'
            })) as Record<string, unknown>)
      expect(newChatRes.promotedToDelegation).toBeUndefined()
      expect(f.store.listDelegations({})).toHaveLength(0)
    }
  )
})

describe('a message to somebody already at work on something for this chat', () => {
  // "60 people now, not 40" became a second task, and one employee changed the same file from two chats at once.
  it.each(['direct', 'cli'] as const)('opens no second task, and asks what it is about (%s)', async (mode) => {
    const f = createOrgHandoffFixture(cleanups)
    // Codex and Claude type commands, and are told the command.
    f.opsLead.agent = mode === 'cli' ? 'codex' : 'pelago-direct'
    const chat = f.opsLead.chatSessionId!
    const tell = (sessionId: string): Promise<unknown> =>
      mode === 'direct'
        ? f.viaDirect(f.opsLead, sessionId, { toBot: 'OpsSub', kind: 'handoff', subject: '60 people', body: '60 people now, not 40.' })
        : f.viaCliRpc(sessionId, { to: 'bot:OpsSub', type: 'handoff', subject: '60 people', body: '60 people now, not 40.' })
    const task = await f.supervisor.dispatch({
      issuerBot: f.opsLead,
      issuerSessionId: chat,
      toBot: f.opsSub.id,
      title: 'Speech',
      body: 'For 40 people.'
    })
    const woken = f.woken.length

    const answer = (await tell(chat)) as Record<string, unknown>
    expect(answer).toMatchObject({
      ok: false,
      handoffAction: 'under_way',
      candidates: [{ delegationId: task.delegationId, title: 'Speech' }]
    })
    expect(answer.next).toContain(mode === 'direct' ? '`delegation_progress`' : 'pelago bot delegation progress')
    expect(answer.next).toContain(mode === 'direct' ? '`delegation_dispatch`' : 'pelago bot dispatch')
    expect(f.store.listDelegations({})).toHaveLength(1)
    expect(f.woken).toHaveLength(woken)

    // Once it is over, a message is a new task again.
    await f.supervisor.actOnDelegation({ callerBot: f.opsLead, delegationId: task.delegationId, action: 'cancel' })
    expect(await tell(chat)).toMatchObject({ ok: true, handoffAction: 'dispatched' })
  })
})

describe('a word to a colleague on the same order', () => {
  // It went to their own chat, which knew of no such work: "I have no notice of that", and both kept the old number.
  it.each(['direct', 'cli'] as const)('reaches the chat in which they do their part (%s)', async (mode) => {
    const f = createOrgHandoffFixture(cleanups)
    // The bench opens this one as everybody's own chat.
    const OWN_CHAT = '22222222-2222-4222-8222-222222222222'
    /** The chat the word arrives in. */
    const tell = async (from: typeof f.opsLead, sessionId: string, to: string, body: string): Promise<unknown> => {
      const sent = (await (mode === 'direct'
        ? f.viaDirect(from, sessionId, { toBot: to, kind: 'question', subject: '60 people', body })
        : f.viaCliRpc(sessionId, { to: `bot:${to}`, type: 'question', subject: '60 people', body }))) as Record<string, unknown>
      const { message } = (sent.receipt ?? sent) as { message: { to_handle: string } }
      return message.to_handle.replace('orca_session_id:', '')
    }
    const hand = (toBot: string, title: string, batchId = 'reading-day') =>
      f.supervisor.dispatch({ issuerBot: f.chief, issuerSessionId: f.chief.chatSessionId, toBot, title, body: 'For 40 people.', batchId, expectedCount: 2, notifyPolicy: 'batch_all' })
    const speech = await hand(f.opsLead.id, 'Speech')
    const notice = await hand(f.finLead.id, 'Notice')

    expect(await tell(f.finLead, notice.assigneeSessionId!, 'OpsLead', 'It is 60 now.')).toBe(speech.assigneeSessionId)
    // The chief handed it out from their own chat, and is written to there.
    expect(await tell(f.finLead, notice.assigneeSessionId!, 'Chief', 'Is it 60 now?')).toBe(OWN_CHAT)
    // From a chat that has nothing to do with it, their own chat is the right one.
    expect(await tell(f.finLead, f.finLead.chatSessionId!, 'OpsLead', 'Lunch?')).toBe(OWN_CHAT)

    // And so it is once the work is over.
    await f.supervisor.actOnDelegation({ callerBot: f.chief, delegationId: speech.delegationId, action: 'cancel' })
    expect(await tell(f.finLead, notice.assigneeSessionId!, 'OpsLead', 'Thanks for the speech?')).toBe(OWN_CHAT)
  })
})

describe('Validation fences: paused, missing, duplicate names, self, depth, permission, budget', () => {
  it.each(['direct', 'cli'] as const)(
    'refuses paused target, unknown target, duplicate names, and self cleanly (%s)',
    async (mode) => {
      const f = createOrgHandoffFixture(cleanups, { includeDuplicateNames: true })
      const send = (target: string, fromBot = f.opsLead) =>
        mode === 'direct'
          ? f.viaDirect(fromBot, fromBot.chatSessionId!, {
              toBot: target,
              kind: 'handoff',
              subject: 'Task',
              body: 'Do work.'
            })
          : f.viaCliRpc(fromBot.chatSessionId!, {
              to: `bot:${target}`,
              type: 'handoff',
              subject: 'Task',
              body: 'Do work.'
            })

      await expect(send('PausedSub')).rejects.toThrow(/paused/i)
      await expect(send('NoSuchBot')).rejects.toThrow(/not found|no bot named/i)
      await expect(send('Analyst')).rejects.toThrow(/More than one employee.*dup-1.*dup-2/i)
      await expect(send('OpsLead', f.opsLead)).rejects.toThrow(/yourself|already in that chat/i)
      expect(f.store.listDelegations({})).toHaveLength(0)

      const disambiguated = (await send('dup-1')) as Record<string, unknown>
      expect(disambiguated.handoffAction).toBe('dispatched')
      expect(disambiguated.assigneeBotId).toBe('dup-1')
    }
  )

  it.each(['direct', 'cli'] as const)(
    'fails closed on max depth, revoked manageSubordinates authority, and budget hard cap without falling back to mail (%s)',
    async (mode) => {
      const f = createOrgHandoffFixture(cleanups, {
        resolveDelegationRoute: async (target) => {
          if (target.id === 'ops-sub') {
            throw new PelagoPolicyRouteBlockedError(
              'Pelago budget hard cap reached for "OpsSub" and no compliant Economy model is available.'
            )
          }
          return null
        }
      })

      const sendNoAuth = () =>
        mode === 'direct'
          ? f.viaDirect(f.noAuthLead, f.noAuthLead.chatSessionId!, {
              toBot: 'NoAuthSub',
              kind: 'handoff',
              subject: 'Blocked auth',
              body: 'Should fail.'
            })
          : f.viaCliRpc(f.noAuthLead.chatSessionId!, {
              to: 'bot:NoAuthSub',
              type: 'handoff',
              subject: 'Blocked auth',
              body: 'Should fail.'
            })
      await expect(sendNoAuth()).rejects.toThrow(/not authorized/i)
      expect(f.db.listOpenIncomingBotRequests(f.noAuthSub.id)).toHaveLength(0)

      const sendBudget = () =>
        mode === 'direct'
          ? f.viaDirect(f.opsLead, f.opsLead.chatSessionId!, {
              toBot: 'OpsSub',
              kind: 'handoff',
              subject: 'Blocked budget',
              body: 'Should fail.'
            })
          : f.viaCliRpc(f.opsLead.chatSessionId!, {
              to: 'bot:OpsSub',
              type: 'handoff',
              subject: 'Blocked budget',
              body: 'Should fail.'
            })
      await expect(sendBudget()).rejects.toThrow(/budget hard cap/i)
      expect(f.db.listOpenIncomingBotRequests(f.opsSub.id)).toHaveLength(0)

      const deepSession = '30000000-0000-4000-8000-000000000099'
      sessionsOf[f.opsLead.id]!.push(deepSession)
      f.db.recordBotConversationActsFor(deepSession, { actsFor: [...OWNER_ACTS_FOR] })
      journals[deepSession] = []
      const atMaxDepth = f.store.createDelegation({
        issuerBotId: f.chief.id,
        assigneeBotId: f.opsLead.id,
        assigneeSessionId: deepSession,
        title: 'Deep parent',
        body: 'At max depth',
        depth: PELAGO_MAX_DELEGATION_DEPTH
      })
      f.store.updateDelegation(atMaxDepth.delegationId, { status: 'in_progress' })

      const sendTooDeep = () =>
        mode === 'direct'
          ? f.viaDirect(f.opsLead, deepSession, {
              toBot: 'OpsSub',
              kind: 'handoff',
              subject: 'Too deep',
              body: 'Exceeds max depth.'
            })
          : f.viaCliRpc(deepSession, {
              to: 'bot:OpsSub',
              type: 'handoff',
              subject: 'Too deep',
              body: 'Exceeds max depth.'
            })
      await expect(sendTooDeep()).rejects.toThrow(/exceeds maximum/i)
      expect(f.db.listOpenIncomingBotRequests(f.opsSub.id)).toHaveLength(0)
    }
  )
})

describe('Requirement 3: structural rework detection on submitted delegations', () => {
  it.each(['direct', 'cli'] as const)(
    'returns 1 matching submitted task for rework, lists 2+ without guessing, and opens a new task after accept (%s)',
    async (mode) => {
      const f = createOrgHandoffFixture(cleanups)
      const parent = await f.supervisor.dispatch({
        issuerBot: f.chief,
        issuerSessionId: f.chief.chatSessionId,
        toBot: f.opsLead.id,
        title: 'Quarterly deck',
        body: 'Coordinate slides.'
      })
      const leadSession = parent.assigneeSessionId!
      const child1 = await f.supervisor.dispatch({
        issuerBot: f.opsLead,
        issuerSessionId: leadSession,
        toBot: f.opsSub.id,
        parentDelegationId: parent.delegationId,
        title: 'Draft slide 1',
        body: 'Make slide 1.'
      })
      await f.supervisor.report({
        callerBot: f.opsSub,
        callerSessionId: child1.assigneeSessionId!,
        delegationId: child1.delegationId,
        summary: 'Draft v1 done.'
      })

      const sendHandoff = (subject: string, body: string) =>
        mode === 'direct'
          ? f.viaDirect(f.opsLead, leadSession, {
              toBot: 'OpsSub',
              kind: 'handoff',
              subject,
              body
            })
          : (f.viaCliRpc(leadSession, {
              to: 'bot:OpsSub',
              type: 'handoff',
              subject,
              body
            }) as Promise<Record<string, unknown>>)

      const reworkRes = await sendHandoff('Fix numbers', 'Row 3 margin is off by 2%.')
      expect(reworkRes.handoffAction).toBe('rework_requested')
      expect(reworkRes.delegationId).toBe(child1.delegationId)
      expect(String(reworkRes.next)).toContain(child1.delegationId)
      expect(String(reworkRes.next)).toMatch(/rework/i)
      expect(f.store.getDelegation(child1.delegationId)).toMatchObject({
        status: 'in_progress',
        revisionCount: 1,
        feedback: 'Fix numbers\n\nRow 3 margin is off by 2%.'
      })

      await f.supervisor.report({
        callerBot: f.opsSub,
        callerSessionId: child1.assigneeSessionId!,
        delegationId: child1.delegationId,
        summary: 'Draft v2 done.'
      })
      const child2 = await f.supervisor.dispatch({
        issuerBot: f.opsLead,
        issuerSessionId: leadSession,
        toBot: f.opsSub.id,
        parentDelegationId: parent.delegationId,
        title: 'Draft slide 2',
        body: 'Make slide 2.'
      })
      await f.supervisor.report({
        callerBot: f.opsSub,
        callerSessionId: child2.assigneeSessionId!,
        delegationId: child2.delegationId,
        summary: 'Slide 2 done.'
      })

      const countBefore = f.store.listDelegations({}).length
      const ambigRes = await sendHandoff('Please fix', 'Update header.')
      expect(ambigRes.ok).toBe(false)
      expect(ambigRes.handoffAction).toBe('ambiguous_rework')
      expect(ambigRes.candidates).toHaveLength(2)
      expect(String(ambigRes.next)).toContain(child1.delegationId)
      expect(String(ambigRes.next)).toContain(child2.delegationId)
      expect(String(ambigRes.next)).toContain('delegation_action')
      expect(f.store.listDelegations({})).toHaveLength(countBefore)
      expect(f.store.getDelegation(child1.delegationId)?.status).toBe('submitted')
      expect(f.store.getDelegation(child2.delegationId)?.status).toBe('submitted')

      await f.supervisor.actOnDelegation({
        callerBot: f.opsLead,
        delegationId: child1.delegationId,
        action: 'accept'
      })
      await f.supervisor.actOnDelegation({
        callerBot: f.opsLead,
        delegationId: child2.delegationId,
        action: 'accept'
      })
      const freshRes = await sendHandoff('Draft slide 3', 'Add summary slide.')
      expect(freshRes.handoffAction).toBe('dispatched')
      expect(freshRes.delegationId).not.toBe(child1.delegationId)
      expect(freshRes.delegationId).not.toBe(child2.delegationId)
      expect(f.store.getDelegation(String(freshRes.delegationId))?.parentDelegationId).toBe(
        parent.delegationId
      )
    }
  )

  it('does not cross-reject a submitted delegation under a different parent or escalate non-owner turns', async () => {
    const f = createOrgHandoffFixture(cleanups)
    const parentA = await f.supervisor.dispatch({
      issuerBot: f.chief,
      issuerSessionId: f.chief.chatSessionId,
      toBot: f.opsLead.id,
      title: 'Project A',
      body: 'Work A.'
    })
    const parentB = await f.supervisor.dispatch({
      issuerBot: f.chief,
      issuerSessionId: f.chief.chatSessionId,
      toBot: f.opsLead.id,
      title: 'Project B',
      body: 'Work B.'
    })
    const childA = await f.supervisor.dispatch({
      issuerBot: f.opsLead,
      issuerSessionId: parentA.assigneeSessionId,
      toBot: f.opsSub.id,
      parentDelegationId: parentA.delegationId,
      title: 'Task A',
      body: 'Do A.'
    })
    await f.supervisor.report({
      callerBot: f.opsSub,
      callerSessionId: childA.assigneeSessionId!,
      delegationId: childA.delegationId,
      summary: 'A done.'
    })

    const res = await f.viaDirect(f.opsLead, parentB.assigneeSessionId!, {
      toBot: 'OpsSub',
      kind: 'handoff',
      subject: 'Task B',
      body: 'Do B.'
    })
    expect(res.handoffAction).toBe('dispatched')
    expect(res.delegationId).not.toBe(childA.delegationId)
    expect(f.store.getDelegation(childA.delegationId)?.status).toBe('submitted')
    expect(f.store.getDelegation(String(res.delegationId))?.parentDelegationId).toBe(
      parentB.delegationId
    )

    const extSession = '40000000-0000-4000-8000-000000000042'
    sessionsOf[f.opsLead.id]!.push(extSession)
    f.db.recordBotConversationActsFor(extSession, {
      actsFor: [
        { kind: 'person', source: 'slack', userId: 'U_EXT', name: 'Guest', workspaceId: null, role: 'member' }
      ]
    })
    journals[extSession] = []
    const extRes = (await f.viaCliRpc(extSession, {
      to: 'bot:OpsSub',
      type: 'handoff',
      subject: 'Guest request',
      body: 'Handle guest question.'
    })) as Record<string, unknown>
    expect(extRes.promotedToDelegation).toBeUndefined()
  })
})
