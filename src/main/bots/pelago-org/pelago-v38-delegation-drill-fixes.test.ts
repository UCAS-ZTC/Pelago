// Regression fences for Pelago v0.1.38 coordination drill fixes:
// P0 #1 (queued delivery acceptance, idempotent wake keys, terminal/stale wake withdrawal),
// P0 #2 (headless department dispatch routing),
// P1 #9 (rework revision history persistence & same-agent in-place rework escalation),
// P2 #10 & #11a (rework escalation trigger reason & directive conversation title seed).
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../shared/bot-types'
import { conversationNameSeed } from '../../../shared/source-control/ai/generation/conversation-name-generation'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import { buildPelagoDirectivePrompt } from './pelago-delegation-prompts'
import { PelagoDelegationSupervisor } from './pelago-delegation-supervisor'
import type { PelagoSupervisorDeps } from './pelago-delegation-supervisor-types'
import { wakeDelegationSuperior } from './pelago-delegation-wake'
import {
  buildDelegationWakeMessageId,
  isDeliveredTurnAccepted
} from './pelago-delegation-wake-guard'
import { PelagoOrgStore } from './pelago-org-store'

const tempDirs: string[] = []
const stores: PelagoOrgStore[] = []

afterEach(() => {
  while (stores.length > 0) {
    stores.pop()?.dispose()
  }
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

function makeBot(id: string, name: string, org: Bot['org'], agent: Bot['agent'] = 'opencode'): Bot {
  return {
    id,
    name,
    agent,
    folderWorkspaceId: `ws-${id}`,
    chatSessionId: `home-${id}`,
    paused: false,
    org
  } as unknown as Bot
}

function makeDept(deptId: string, name: string, headBotId: string | null): PelagoDepartmentRecord {
  return {
    deptId,
    name,
    kind: 'department',
    kindLabel: null,
    parentDeptId: null,
    headBotId,
    charter: '',
    accentToken: 'primary',
    sortOrder: 0,
    linkedGroupId: null,
    autoSyncChannel: true,
    createdAt: 1,
    updatedAt: 1
  }
}

function createHarness(opts: {
  bots: Bot[]
  departments?: PelagoDepartmentRecord[]
  escalation?: PelagoSupervisorDeps['resolveDelegationEscalation']
}) {
  const dir = mkdtempSync(join(tmpdir(), 'pelago-v38-drill-'))
  tempDirs.push(dir)
  const store = PelagoOrgStore.open(join(dir, 'pelago-org.sqlite'))
  stores.push(store)

  const sent: { botId: string; sessionId: string | null; prompt: string; routing?: unknown }[] = []
  const started: { botId: string; prompt: string }[] = []
  const withdrawn: { botId: string; sessionId: string | null; delegationId: string; keepMessageId?: string }[] = []
  let seq = 0

  const deps: PelagoSupervisorDeps = {
    store: () => store as never,
    listBots: () => opts.bots,
    listDepartments: async () => opts.departments ?? [],
    readPolicy: async () => ({ policy: 'balanced', defaultTimeoutMinutes: 30 }),
    startSubordinateSession: async (bot, prompt) => {
      seq += 1
      started.push({ botId: bot.id, prompt })
      return `del-sess-${seq}`
    },
    resolveDelegationEscalation: opts.escalation,
    withdrawQueuedDelegationWakes: async (bot, sessionId, delegationId, options) => {
      withdrawn.push({
        botId: bot.id,
        sessionId,
        delegationId,
        keepMessageId: options?.keepMessageId
      })
    },
    sendToBotSession: async (bot, sessionId, prompt, routing) => {
      sent.push({ botId: bot.id, sessionId, prompt, routing })
      return sessionId ?? bot.chatSessionId ?? 'home-fallback'
    },
    hasActiveWorkersForSession: () => false,
    emitEvent: async () => undefined,
    notifyChanged: () => undefined
  }
  return { store, deps, supervisor: new PelagoDelegationSupervisor(deps), sent, started, withdrawn }
}

describe('Pelago v0.1.38 coordination drill fixes', () => {
  it('P0 #1: treats queued turns as delivered, attaches deterministic wake messageId, and blocks/withdraws stale & terminal wakes', async () => {
    expect(
      isDeliveredTurnAccepted({
        kind: 'queued',
        clientMessageId: 'm1',
        commandFingerprint: 'fp',
        queued: {} as never
      })
    ).toBe(true)
    expect(
      isDeliveredTurnAccepted({
        kind: 'sent',
        clientMessageId: 'm2',
        commandFingerprint: 'fp',
        submission: { dispatchState: 'accepted' } as never
      })
    ).toBe(true)
    expect(
      isDeliveredTurnAccepted({
        kind: 'sent',
        clientMessageId: 'm3',
        commandFingerprint: 'fp',
        submission: { dispatchState: 'rejected' } as never
      })
    ).toBe(false)
    expect(isDeliveredTurnAccepted({ kind: 'refused', refusal: {} as never })).toBe(false)

    const chief = makeBot('chief', 'Chief', { role: 'chief', managerBotId: null, departmentId: null })
    const sys = makeBot('sys', 'SysOps', { role: 'member', managerBotId: 'chief', departmentId: 'eng' })
    const h = createHarness({ bots: [chief, sys] })

    const active = await h.supervisor.dispatch({
      issuerBot: chief,
      issuerSessionId: 'home-chief',
      toBot: 'SysOps',
      title: 'Read-only self check',
      body: 'Check status'
    })
    const reported = await h.supervisor.report({
      callerBot: sys,
      callerSessionId: active.assigneeSessionId!,
      delegationId: active.delegationId,
      summary: 'Round 0 done'
    })
    expect(h.sent).toHaveLength(1)
    const expectedMsgId = buildDelegationWakeMessageId(active.delegationId, 0, 'reported')
    expect(h.sent[0]!.routing).toEqual({ messageId: expectedMsgId })
    expect(h.withdrawn).toContainEqual({
      botId: 'chief',
      sessionId: 'home-chief',
      delegationId: active.delegationId,
      keepMessageId: expectedMsgId
    })

    // Accepting withdraws any queued wakes and blocks any late/out-of-order wake for the closed delegation.
    h.withdrawn.length = 0
    h.sent.length = 0
    await h.supervisor.actOnDelegation({
      callerBot: chief,
      delegationId: active.delegationId,
      action: 'accept'
    })
    expect(h.withdrawn).toContainEqual({
      botId: 'chief',
      sessionId: 'home-chief',
      delegationId: active.delegationId,
      keepMessageId: undefined
    })
    await wakeDelegationSuperior(h.deps, reported, 'reported', 'stale late wake')
    expect(h.sent).toHaveLength(0)
  })

  it('P0 #2: routes headless single-member department to that member and gives actionable error for multi-member headless department', async () => {
    const chief = makeBot('chief', 'Chief', { role: 'chief', managerBotId: null, departmentId: null })
    const sys = makeBot('sys', 'SysOps', { role: 'member', managerBotId: null, departmentId: 'eng' })
    const xOps = makeBot('xops', 'XOps', { role: 'member', managerBotId: null, departmentId: 'ops' })
    const xhsOps = makeBot('xhs', 'XhsOps', { role: 'member', managerBotId: null, departmentId: 'ops' })
    const departments = [
      makeDept('eng', 'Engineering', null),
      makeDept('ops', 'Operations', null),
      makeDept('empty', 'EmptyDept', null)
    ]
    const h = createHarness({ bots: [chief, sys, xOps, xhsOps], departments })

    // Single-member headless department routes cleanly to SysOps (never to Chief itself)
    const engDel = await h.supervisor.dispatch({
      issuerBot: chief,
      issuerSessionId: 'home-chief',
      toBot: 'dept:Engineering',
      title: 'Check engineering',
      body: 'Run check'
    })
    expect(engDel.assigneeBotId).toBe('sys')

    // Multi-member headless department gives clear actionable error naming members (never "cannot dispatch to itself")
    await expect(
      h.supervisor.dispatch({
        issuerBot: chief,
        issuerSessionId: 'home-chief',
        toBot: 'dept:Operations',
        title: 'Campaign check',
        body: 'Run ops check'
      })
    ).rejects.toThrow(/Department "Operations" has no active head assigned.*XOps, XhsOps/)

    // Empty headless department gives clear availability error
    await expect(
      h.supervisor.dispatch({
        issuerBot: chief,
        issuerSessionId: 'home-chief',
        toBot: 'dept:EmptyDept',
        title: 'Empty check',
        body: 'Run'
      })
    ).rejects.toThrow(/no active head or active subordinate members/)
  })

  it('P1 #9 & P2 #10: preserves revision history across reject/accept and reuses live session in-place on same-agent rework escalation', async () => {
    const chief = makeBot('chief', 'Chief', { role: 'chief', managerBotId: null, departmentId: null })
    const sys = makeBot('sys', 'SysOps', { role: 'member', managerBotId: 'chief', departmentId: 'eng' }, 'opencode')
    const escalationSpy = vi.fn(async (_target, _rec, _err, trigger) => ({
      bot: sys,
      turnModelId: 'gpt-5-balanced',
      routingHint: {
        tier: 'balanced' as const,
        routingSource: 'escalation' as const,
        taskKind: 'delegation_general' as const,
        escalatedFromTier: 'economy' as const,
        routingReason:
          trigger === 'rework_rejected'
            ? 'Auto-escalated economy -> balanced after rework rejection'
            : 'Auto-escalated economy -> balanced after failure'
      },
      meta: {
        taskKind: 'delegation_general' as const,
        tier: 'balanced' as const,
        agent: 'opencode',
        model: 'gpt-5-balanced',
        routingSource: 'escalation',
        routingReason:
          trigger === 'rework_rejected'
            ? 'Auto-escalated economy -> balanced after rework rejection'
            : 'Auto-escalated economy -> balanced after failure',
        escalatedFromTier: 'economy' as const,
        escalationCount: 1
      }
    }))
    const h = createHarness({ bots: [chief, sys], escalation: escalationSpy })

    const active = await h.supervisor.dispatch({
      issuerBot: chief,
      issuerSessionId: 'home-chief',
      toBot: 'SysOps',
      title: 'Drill 1',
      body: 'Initial scope'
    })
    expect(h.started).toHaveLength(1)
    const initialSessionId = active.assigneeSessionId!

    await h.supervisor.report({
      callerBot: sys,
      callerSessionId: initialSessionId,
      delegationId: active.delegationId,
      summary: 'Round 0 summary missing item 5'
    })

    // Reject with feedback -> archives Round 0 in revisionHistory AND continues in the SAME session!
    const rejected = await h.supervisor.actOnDelegation({
      callerBot: chief,
      delegationId: active.delegationId,
      action: 'reject',
      feedback: 'Please add item 5'
    })
    expect(escalationSpy).toHaveBeenCalledWith(
      sys,
      expect.anything(),
      'Rework requested.',
      'rework_rejected'
    )
    expect(h.started).toHaveLength(1) // NO orphan chat created!
    expect(rejected.assigneeSessionId).toBe(initialSessionId)
    expect(rejected.routing?.routingReason).toContain('after rework rejection')
    expect(rejected.revisionHistory).toHaveLength(1)
    expect(rejected.revisionHistory?.[0]).toMatchObject({
      revision: 0,
      status: 'submitted',
      summary: 'Round 0 summary missing item 5',
      feedback: 'Please add item 5',
      sessionId: initialSessionId
    })

    // Round 1 report + accept without --feedback preserves both feedback and revisionHistory!
    await h.supervisor.report({
      callerBot: sys,
      callerSessionId: initialSessionId,
      delegationId: active.delegationId,
      summary: 'Round 1 summary including item 5'
    })
    const accepted = await h.supervisor.actOnDelegation({
      callerBot: chief,
      delegationId: active.delegationId,
      action: 'accept'
    })
    expect(accepted.status).toBe('accepted')
    expect(accepted.feedback).toBe('Please add item 5')
    expect(accepted.revisionHistory).toHaveLength(1)
    expect(accepted.summary).toBe('Round 1 summary including item 5')
  })

  it('P2 #11a: seeds delegation conversation name from the real Title line instead of the fixed Directive prefix', () => {
    const chief = makeBot('chief', 'Chief', { role: 'chief', managerBotId: null, departmentId: null })
    const prompt = buildPelagoDirectivePrompt(
      {
        delegationId: 'D-7ee8a81b437144c0',
        batchId: null,
        parentDelegationId: null,
        issuerBotId: chief.id,
        issuerSessionId: 'home-chief',
        assigneeBotId: 'sys',
        assigneeSessionId: null,
        title: 'Drill 1: Read-only self inspection',
        body: 'Check your soul and department rules.',
        acceptanceCriteria: null,
        notifyPolicy: 'each',
        grantScopes: [],
        status: 'assigned',
        autoCaptured: false,
        depth: 1,
        revisionCount: 0,
        maxRevisions: 3,
        timeoutMs: 1_800_000,
        stallNotifiedAt: null,
        summary: null,
        resultJson: null,
        lastError: null,
        feedback: null,
        lastActivityAt: 1,
        createdAt: 1,
        updatedAt: 1,
        settledAt: null
      },
      chief
    )
    const seeded = conversationNameSeed(prompt)
    expect(seeded).toBe('Drill 1: Read-only self inspection')
    expect(seeded).not.toContain('[Pelago Directive')
  })
})
