import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../shared/bot-types'
import { PelagoDelegationActionParams } from '../../../shared/ztc-bots/pelago-delegation-contract'
import { normalizeCommandPositionals, parseArgs, validateCommandAndFlags } from '../../../cli/arguments/args'
import { PELAGO_DELEGATION_HANDLERS } from '../../../cli/bots/pelago-delegation'
import { PELAGO_ORG_COMMAND_SPECS } from '../../../cli/specs/pelago-org'
import { isSafeSingleGovernedBotCommand } from '../../pelago-direct/pelago-direct-bot-report-command'
import { executeDirectCollabTool } from '../../pelago-direct/pelago-direct-collab-executor'
import { actOnCollabDelegation } from '../../pelago-direct/pelago-direct-collab-delegation-ops'
import { PELAGO_DELEGATION_METHODS } from '../../runtime/rpc/methods/pelago-delegation-methods'
import { inProcessPelagoOrg } from './pelago-org-ops'
import { PelagoOrgStore } from './pelago-org-store'
import { PelagoDelegationSupervisor } from './pelago-delegation-supervisor'

function makeBot(id: string, name: string, org: Bot['org']): Bot {
  return {
    id,
    name,
    hostId: 'local',
    folder: id,
    folderWorkspaceId: `fw-${id}`,
    agent: 'pelago-direct',
    chatSessionId: `sess-${id}`,
    paused: false,
    members: [],
    org
  } as unknown as Bot
}

function createBatchHarness(bots: Bot[]) {
  const store = PelagoOrgStore.open(':memory:')
  const events: { type: string; subject?: string; payload?: Record<string, unknown> }[] = []
  let seq = 0
  const supervisor = new PelagoDelegationSupervisor({
    store: () => inProcessPelagoOrg(() => store),
    listBots: () => bots,
    readPolicy: async () => ({ policy: 'balanced', defaultTimeoutMinutes: 10 }),
    startSubordinateSession: async (bot) => `sub-${bot.id}-${++seq}`,
    sendToBotSession: async () => {},
    hasActiveWorkersForSession: () => false,
    emitEvent: async (ev) => {
      events.push({ type: ev.type, subject: ev.subject, payload: ev.payload })
    },
    notifyChanged: () => {}
  })
  return { store, events, supervisor }
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('batch delegation accept across supervisor, RPC, CLI, and native collab tool', () => {
  it('accepts batchId on PelagoDelegationActionParams for accept only, and rejects batch reject/cancel', () => {
    expect(
      PelagoDelegationActionParams.safeParse({ batchId: 'b-1', action: 'accept' }).success
    ).toBe(true)
    expect(
      PelagoDelegationActionParams.safeParse({ delegationId: 'D-1', batchId: 'b-1', action: 'accept' }).success
    ).toBe(false)
    expect(
      PelagoDelegationActionParams.safeParse({ batchId: 'b-1', action: 'reject', feedback: 'no' }).success
    ).toBe(false)
    expect(
      PelagoDelegationActionParams.safeParse({ batchId: 'b-1', action: 'cancel' }).success
    ).toBe(false)
  })

  it('supports --batch on bot delegation accept CLI spec and governed shell allowlist only', () => {
    const parsed = normalizeCommandPositionals(
      PELAGO_ORG_COMMAND_SPECS,
      parseArgs(['bot', 'delegation', 'accept', '--batch', 'b-1'])
    )
    expect(() => validateCommandAndFlags(PELAGO_ORG_COMMAND_SPECS, parsed)).not.toThrow()
    expect(isSafeSingleGovernedBotCommand('pelago bot delegation accept --batch b-1')).toBe(true)
    expect(isSafeSingleGovernedBotCommand('pelago bot delegation reject --batch b-1 --feedback "x"')).toBe(false)
    expect(isSafeSingleGovernedBotCommand('pelago bot delegation cancel --batch b-1')).toBe(false)
  })

  it('accepts only submitted tasks issued by caller, skips others with reasons, and emits per-item events', async () => {
    const chief = makeBot('chief', 'Chief', { role: 'chief', managerBotId: null })
    const lead = makeBot('lead', 'Lead', { role: 'lead', managerBotId: 'chief' })
    const fe = makeBot('fe', 'Frontend', { role: 'member', managerBotId: 'lead' })
    const be = makeBot('be', 'Backend', { role: 'member', managerBotId: 'chief' })
    const qa = makeBot('qa', 'QA', { role: 'member', managerBotId: 'chief' })
    const h = createBatchHarness([chief, lead, fe, be, qa])
    try {
      // Chief dispatches 5 tasks in batch `b-sprint`:
      // 1 & 2 submitted, 3 still in_progress, 4 failed, 5 canceled.
      const d1 = await h.supervisor.dispatch({
        issuerBot: chief,
        toBot: 'Backend',
        title: 'API',
        body: 'Build API',
        batchId: 'b-sprint',
        notifyPolicy: 'batch_all'
      })
      const d2 = await h.supervisor.dispatch({
        issuerBot: chief,
        toBot: 'QA',
        title: 'Tests',
        body: 'Run tests',
        batchId: 'b-sprint',
        notifyPolicy: 'batch_all'
      })
      const d3 = await h.supervisor.dispatch({
        issuerBot: chief,
        toBot: 'Lead',
        title: 'Still working',
        body: 'Work',
        batchId: 'b-sprint'
      })
      const d4 = await h.supervisor.dispatch({
        issuerBot: chief,
        toBot: 'Backend',
        title: 'Will fail',
        body: 'Fail',
        batchId: 'b-sprint'
      })
      const d5 = await h.supervisor.dispatch({
        issuerBot: chief,
        toBot: 'QA',
        title: 'Will cancel',
        body: 'Cancel',
        batchId: 'b-sprint'
      })
      // Lead ALSO dispatches a task reusing the same batchId `b-sprint` (even though Chief is ancestor).
      const dOtherIssuer = await h.supervisor.dispatch({
        issuerBot: lead,
        toBot: 'Frontend',
        title: 'Lead sub-task',
        body: 'UI',
        batchId: 'b-sprint'
      })

      await h.supervisor.report({ callerBot: be, delegationId: d1.delegationId, summary: 'API done' })
      await h.supervisor.report({ callerBot: qa, delegationId: d2.delegationId, summary: 'Tests done' })
      await h.supervisor.report({ callerBot: fe, delegationId: dOtherIssuer.delegationId, summary: 'UI done' })
      h.store.updateDelegation(d4.delegationId, { status: 'failed', lastError: 'Boom' })
      await h.supervisor.actOnDelegation({ callerBot: chief, delegationId: d5.delegationId, action: 'cancel' })

      const res = await h.supervisor.acceptBatch({
        callerBot: chief,
        batchId: 'b-sprint',
        feedback: 'Batch verified'
      })

      expect(res.acceptedCount).toBe(2)
      expect(res.accepted.map((item) => item.delegationId)).toEqual([d1.delegationId, d2.delegationId])
      expect(res.skippedCount).toBe(4)

      const skippedById = new Map(res.skipped.map((s) => [s.delegationId, s]))
      expect(skippedById.get(d3.delegationId)?.reasonCode).toBe('in_progress')
      expect(skippedById.get(d4.delegationId)?.reasonCode).toBe('failed')
      expect(skippedById.get(d5.delegationId)?.reasonCode).toBe('canceled')
      expect(skippedById.get(dOtherIssuer.delegationId)?.reasonCode).toBe('not_issued_by_caller')

      // Lead's task remains submitted and untouched.
      expect(h.store.getDelegation(dOtherIssuer.delegationId)?.status).toBe('submitted')

      // Each accepted delegation emitted its own delegation.accepted event (per-item audit).
      const acceptedEvents = h.events.filter((ev) => ev.type === 'delegation.accepted')
      expect(acceptedEvents.map((ev) => ev.subject)).toEqual([d1.delegationId, d2.delegationId])

      // Member without subordinate authority is rejected identically to single accept.
      await expect(
        h.supervisor.acceptBatch({ callerBot: qa, batchId: 'b-sprint' })
      ).rejects.toThrow(/authority/i)

      // Native collab tool `delegation_action` supports batch_id for accept and rejects batch_id for reject.
      const fakeRuntime = { pelagoOrg: { supervisor: h.supervisor } }
      const nativeOk = await executeDirectCollabTool(
        'delegation_action',
        { batch_id: 'b-sprint', action: 'accept', feedback: 'Lead ok' },
        {
          sessionId: 'sess-lead',
          initialBotId: lead.id,
          secrets: [],
          services: {
            actOnDelegation: async (_caller, input) =>
              actOnCollabDelegation(fakeRuntime as never, lead, input)
          } as never
        }
      )
      expect(nativeOk.isError).toBe(false)
      expect(JSON.parse(nativeOk.text)).toMatchObject({
        ok: true,
        batchId: 'b-sprint',
        acceptedCount: 1
      })
      expect(h.store.getDelegation(dOtherIssuer.delegationId)?.status).toBe('accepted')

      const nativeRejectBatch = await executeDirectCollabTool(
        'delegation_action',
        { batch_id: 'b-sprint', action: 'reject', feedback: 'nope' },
        {
          sessionId: 'sess-chief',
          initialBotId: chief.id,
          secrets: [],
          services: { actOnDelegation: vi.fn() } as never
        }
      )
      expect(nativeRejectBatch.isError).toBe(true)
      expect(nativeRejectBatch.text).toMatch(/accept/i)

      // RPC & CLI `bot delegation accept --batch` wire cleanly end-to-end.
      const actionMethod = PELAGO_DELEGATION_METHODS.find((m) => m.name === 'bots.delegation.action')!
      const ownerBatchRes = (await actionMethod.handler(
        { batchId: 'b-sprint', action: 'accept' },
        { runtime: fakeRuntime, caller: { kind: 'desktop' } } as never
      )) as { batch: { acceptedCount: number; skippedCount: number } }
      expect(ownerBatchRes.batch.acceptedCount).toBe(0)
      expect(ownerBatchRes.batch.skippedCount).toBe(6)

      const printed: string[] = []
      vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
        printed.push(args.map(String).join(' '))
      })
      const cliParsed = normalizeCommandPositionals(
        PELAGO_ORG_COMMAND_SPECS,
        parseArgs(['bot', 'delegation', 'accept', '--batch', 'b-sprint'])
      )
      await PELAGO_DELEGATION_HANDLERS['bot delegation accept']!({
        flags: cliParsed.flags,
        client: { call: async () => ({ result: ownerBatchRes }) } as never,
        cwd: '/',
        json: false,
        rawArgs: []
      })
      expect(printed.join('\n')).toContain('Batch "b-sprint": accepted 0, skipped 6.')
    } finally {
      h.store.dispose()
    }
  })
})
