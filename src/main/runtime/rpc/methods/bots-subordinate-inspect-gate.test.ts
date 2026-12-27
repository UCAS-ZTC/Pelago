// Tests for Finding #3: strict separation of READ-ONLY subordinate inspection vs owner/self-only WRITE on tools & connectors.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../../shared/bot-types'
import type * as BotTurnFor from '../../../bots/bot-turn-for'
import type { RpcContext } from '../core'
import { attachBotCliAuthToContext } from '../server/bot-cli-auth-tokens'
import { BOT_CONNECTORS_HANDLERS } from '../../../../cli/bots/bot-connectors'
import { BOT_TOOLS_HANDLERS } from '../../../../cli/bots/bot-tools'

const testState = vi.hoisted(() => ({
  turnFor: 'owner' as 'owner' | 'external' | 'none',
  bots: [] as Bot[],
  sessions: new Map<string, Bot>(),
  lookRuns: new Set<string>(),
  departments: [] as { id: string; name: string; headBotId: string | null; parentDepartmentId: string | null }[]
}))

vi.mock('../../../bots/bot-turn-for', async (importOriginal) => {
  const actual = await importOriginal<typeof BotTurnFor>()
  return {
    ...actual,
    botTurnFor: vi.fn(async () => testState.turnFor)
  }
})
vi.mock('../../../bots/bot-session-tabs', () => ({
  botOfSession: (_bots: unknown, sessionId: string) => testState.sessions.get(sessionId) ?? null
}))
vi.mock('../../../bots/ztc-shared/ztc-shared-defaults-and-skills', () => ({
  readZtcSharedDefaults: vi.fn(async () => ({ governancePolicy: 'balanced' as const }))
}))
vi.mock('../../../bots/bot-local-sign-ins', () => ({
  readGhSignIn: vi.fn(async () => 'signed-in' as const)
}))
vi.mock('../../../google/google-connect-slot', () => ({
  resolveGoogleConnect: vi.fn(async () => null)
}))
vi.mock('./connector-act', () => ({
  CONNECTOR_ACT_METHOD: { handler: vi.fn(async () => ({ ok: false, message: 'Not connected.' })) }
}))

import { mutationTargetBot, readTargetBot } from './bots-tools-target'
import { BOT_CONNECTORS_METHOD } from './bots-connectors'
import { assertCanInspectBotReadOnly, readableBotIdsForList } from './bots-subordinate-inspect-gate'

function makeBot(id: string, name: string, org: Bot['org'], paused = false): Bot {
  return {
    id,
    name,
    agent: 'antigravity',
    folderWorkspaceId: `ws-${id}`,
    chatSessionId: `sess-${id}`,
    paused,
    slack: null,
    linear: null,
    github: null,
    google: false,
    org
  } as unknown as Bot
}

function makeContext(opts: {
  callerKind?: 'desktop' | 'local-cli' | 'paired-device' | 'none'
  pairedAgent?: boolean
  browser?: boolean
  plugin?: boolean
  botCliSessionId?: string
  sharedToolProcess?: boolean
} = {}): RpcContext {
  const ctx = {
    ...(opts.callerKind === 'none'
      ? {}
      : opts.callerKind === 'paired-device'
        ? {
            caller: { kind: 'paired-device', deviceId: 'dev-1', agent: opts.pairedAgent === true },
            ...(opts.browser ? { callerScope: { kind: 'runtime-paired', browser: true } } : {})
          }
        : { caller: { kind: opts.callerKind ?? 'local-cli' } }),
    ...(opts.plugin ? { plugin: { key: 'ext', name: 'Ext' } } : {}),
    runtime: {
      bots: {
        assertEnabled: () => {},
        enabled: () => true,
        list: () => testState.bots
      },
      lookAround: {
        botOfLook: (id: string) => (testState.lookRuns.has(id) ? 'chief' : null),
        botOfTidyUp: () => null
      },
      pelagoOrg: {
        listDepartments: async () => testState.departments
      },
      linearStatus: async () => ({ connected: false }),
      servesWithoutWindow: () => false,
      getConnectorCloud: () => null
    }
  } as unknown as RpcContext
  if (opts.botCliSessionId) {
    attachBotCliAuthToContext(ctx, { kind: 'session', sessionId: opts.botCliSessionId })
  } else if (opts.sharedToolProcess) {
    attachBotCliAuthToContext(ctx, { kind: 'shared-tool-process', sessionId: null })
  }
  return ctx
}

describe('Finding #3: subordinate read-only inspection vs owner/self-only writes', () => {
  let chief: Bot
  let leadGrowth: Bot
  let xOps: Bot
  let peerFinance: Bot

  beforeEach(() => {
    testState.turnFor = 'owner'
    testState.lookRuns.clear()
    chief = makeBot('chief', 'Chief', { role: 'chief', managerBotId: null, departmentId: null })
    leadGrowth = makeBot('lead-growth', 'GrowthLead', {
      role: 'lead',
      managerBotId: 'chief',
      departmentId: 'dept-growth'
    })
    xOps = makeBot('x-ops', 'XOps', {
      role: 'member',
      managerBotId: 'lead-growth',
      departmentId: 'dept-growth'
    })
    peerFinance = makeBot('fin-1', 'FinanceIC', {
      role: 'member',
      managerBotId: 'chief',
      departmentId: 'dept-fin'
    })
    testState.bots = [chief, leadGrowth, xOps, peerFinance]
    testState.departments = [
      { id: 'dept-growth', name: 'Growth', headBotId: 'lead-growth', parentDepartmentId: null },
      { id: 'dept-fin', name: 'Finance', headBotId: null, parentDepartmentId: null }
    ]
    testState.sessions = new Map([
      ['sess-chief', chief],
      ['sess-lead', leadGrowth],
      ['sess-xops', xOps],
      ['sess-fin', peerFinance]
    ])
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('allows owner, self, Chief, and in-subtree Lead to READ tools and connectors on owner turns', async () => {
    // Owner reads any bot
    const ownerCtx = makeContext({ callerKind: 'desktop' })
    expect((await readTargetBot({ botId: 'x-ops' }, ownerCtx)).id).toBe('x-ops')
    expect((await BOT_CONNECTORS_METHOD.handler({ botId: 'x-ops' }, ownerCtx)).bot).toBe('XOps')

    // Self reads own tools & connectors
    const selfCtx = makeContext({ botCliSessionId: 'sess-xops' })
    expect((await readTargetBot({}, selfCtx)).id).toBe('x-ops')
    expect((await BOT_CONNECTORS_METHOD.handler({ botId: 'x-ops' }, selfCtx)).bot).toBe('XOps')

    // Chief reads subordinate tools & connectors on owner turn
    const chiefCtx = makeContext({ botCliSessionId: 'sess-chief' })
    expect((await readTargetBot({ botId: 'x-ops' }, chiefCtx)).id).toBe('x-ops')
    expect((await BOT_CONNECTORS_METHOD.handler({ botId: 'x-ops' }, chiefCtx)).bot).toBe('XOps')

    // Lead reads in-subtree subordinate tools & connectors on owner turn
    const leadCtx = makeContext({ botCliSessionId: 'sess-lead' })
    expect((await readTargetBot({ botId: 'x-ops' }, leadCtx)).id).toBe('x-ops')
    expect((await BOT_CONNECTORS_METHOD.handler({ botId: 'x-ops' }, leadCtx)).bot).toBe('XOps')
  })

  it('denies peers, out-of-subtree Leads, subordinates, external turns, paused managers, look-around, browser, and plugins', async () => {
    // Lead cannot inspect another branch or superior
    const leadCtx = makeContext({ botCliSessionId: 'sess-lead' })
    await expect(readTargetBot({ botId: 'fin-1' }, leadCtx)).rejects.toThrow(/Access denied/)
    await expect(BOT_CONNECTORS_METHOD.handler({ botId: 'fin-1' }, leadCtx)).rejects.toThrow(
      /Access denied/
    )
    await expect(readTargetBot({ botId: 'chief' }, leadCtx)).rejects.toThrow(/Access denied/)

    // Member cannot inspect peer or Chief
    const memberCtx = makeContext({ botCliSessionId: 'sess-xops' })
    await expect(readTargetBot({ botId: 'fin-1' }, memberCtx)).rejects.toThrow(/Access denied/)
    await expect(BOT_CONNECTORS_METHOD.handler({ botId: 'chief' }, memberCtx)).rejects.toThrow(
      /Access denied/
    )

    // External trigger turn (Gate 1) blocks Chief cross-bot read
    testState.turnFor = 'external'
    const chiefCtx = makeContext({ botCliSessionId: 'sess-chief' })
    await expect(readTargetBot({ botId: 'x-ops' }, chiefCtx)).rejects.toThrow(/owner turn provenance/)
    await expect(BOT_CONNECTORS_METHOD.handler({ botId: 'x-ops' }, chiefCtx)).rejects.toThrow(
      /owner turn provenance/
    )
    testState.turnFor = 'owner'

    // Paused Chief blocked
    chief.paused = true
    await expect(readTargetBot({ botId: 'x-ops' }, chiefCtx)).rejects.toThrow(/Paused bots/)
    chief.paused = false

    // Look-around run blocked
    testState.lookRuns.add('sess-chief')
    await expect(readTargetBot({ botId: 'x-ops' }, chiefCtx)).rejects.toThrow(/look-around/)
    testState.lookRuns.delete('sess-chief')

    // Browser, plugin, shared-tool-process, missing caller blocked
    await expect(
      readTargetBot({ botId: 'x-ops' }, makeContext({ callerKind: 'paired-device', browser: true }))
    ).rejects.toThrow(/inspect its tools/)
    await expect(
      readTargetBot({ botId: 'x-ops' }, makeContext({ plugin: true }))
    ).rejects.toThrow(/inspect its tools/)
    await expect(
      readTargetBot({ botId: 'x-ops' }, makeContext({ sharedToolProcess: true }))
    ).rejects.toThrow(/inspect its tools/)
    await expect(
      BOT_CONNECTORS_METHOD.handler({ botId: 'x-ops' }, makeContext({ callerKind: 'none' }))
    ).rejects.toThrow(/bot's chat/)
  })

  it('keeps ALL tool mutations strictly locked to owner/self — Chief STILL cannot mutate subordinate tools', () => {
    const chiefCtx = makeContext({ botCliSessionId: 'sess-chief' })
    expect(() => mutationTargetBot({ botId: 'x-ops' }, chiefCtx)).toThrow(
      'A bot can only manage its own tools.'
    )
    // Self mutation still works for Chief's own tools
    expect(mutationTargetBot({}, chiefCtx).id).toBe('chief')
  })

  it('CLI `bot tools --bot <subordinate>` falls back cleanly when problems refuses cross-bot probe, and `bot connectors --bot --offer` is rejected', async () => {
    const stdout: string[] = []
    vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
      stdout.push(args.map(String).join(' '))
    })
    const client = {
      isRemote: false,
      call: vi.fn(async (method: string) => {
        if (method === 'bots.list') {
          return { result: { bots: testState.bots, threadReplies: true } }
        }
        if (method === 'bots.tools.list') {
          return {
            result: {
              agent: 'antigravity',
              own: [{ name: 'notion', detail: 'https://mcp.notion.so', remote: true }],
              inherited: []
            }
          }
        }
        if (method === 'bots.tools.problems') {
          throw new Error('A bot can only manage its own tools.')
        }
        if (method === 'bots.connectors') {
          return { result: { bot: 'XOps', services: [], workspaces: [] } }
        }
        throw new Error(`Unexpected method ${method}`)
      })
    }

    await BOT_TOOLS_HANDLERS['bot tools']({
      flags: new Map([['bot', 'XOps']]),
      client: client as never,
      cwd: '/',
      json: false
    })
    expect(stdout.join('\n')).toContain('notion')

    // Read-only `bot connectors --bot XOps` works without ORCA_AGENT_SESSION_ID
    stdout.length = 0
    await BOT_CONNECTORS_HANDLERS['bot connectors']({
      flags: new Map([['bot', 'XOps']]),
      client: client as never,
      cwd: '/',
      json: true
    })
    const connectorJson = JSON.parse(stdout.join('\n')) as { result?: { bot: string }; bot?: string }
    expect(connectorJson.result?.bot ?? connectorJson.bot).toBe('XOps')

    // Mutating `--offer` combined with `--bot` is strictly rejected
    await expect(
      BOT_CONNECTORS_HANDLERS['bot connectors']({
        flags: new Map([
          ['bot', 'XOps'],
          ['offer', 'slack']
        ]),
        client: client as never,
        cwd: '/',
        json: false
      })
    ).rejects.toThrow(/--bot is read-only/)
  })

  it('fails closed in assertCanInspectBotReadOnly and readableBotIdsForList for unmapped sessions, non-bot local coding agents, and shared-tool-process', async () => {
    const localCliCtx = makeContext({ callerKind: 'local-cli' })

    // Non-bot local workspace coding agent carrying an injected callerSessionId must NOT be promoted to owner
    await expect(
      assertCanInspectBotReadOnly(xOps, { callerSessionId: 'sess-workspace-agent' }, localCliCtx)
    ).rejects.toThrow(/Access denied/)
    await expect(
      readTargetBot({ botId: 'x-ops', callerSessionId: 'sess-workspace-agent' }, localCliCtx)
    ).rejects.toThrow(/inspect its tools/)
    await expect(
      BOT_CONNECTORS_METHOD.handler(
        { botId: 'x-ops', callerSessionId: 'sess-workspace-agent' },
        localCliCtx
      )
    ).rejects.toThrow(/inspect its connectors/)

    // Unmapped / deleted bot botCliAuth session fails closed in both read gate and unscoped list
    const unmappedBotCtx = makeContext({ botCliSessionId: 'sess-deleted-bot' })
    await expect(assertCanInspectBotReadOnly(xOps, {}, unmappedBotCtx)).rejects.toThrow(
      /Access denied/
    )
    const unmappedReadable = await readableBotIdsForList({}, unmappedBotCtx)
    expect(unmappedReadable).not.toBeNull()
    expect([...unmappedReadable!]).toEqual([])

    // Deleted bot (session removed from roster) fails closed in readableBotIdsForList
    testState.sessions.delete('sess-xops')
    const deletedBotReadable = await readableBotIdsForList(
      {},
      makeContext({ botCliSessionId: 'sess-xops' })
    )
    expect(deletedBotReadable).not.toBeNull()
    expect([...deletedBotReadable!]).toEqual([])

    // Non-bot local agent session with explicit callerSessionId receives empty readable set (never null)
    const nonBotReadable = await readableBotIdsForList(
      { callerSessionId: 'sess-workspace-agent' },
      localCliCtx
    )
    expect(nonBotReadable).not.toBeNull()
    expect([...nonBotReadable!]).toEqual([])

    // shared-tool-process receives empty readable set (never null)
    const sharedReadable = await readableBotIdsForList({}, makeContext({ sharedToolProcess: true }))
    expect(sharedReadable).not.toBeNull()
    expect([...sharedReadable!]).toEqual([])

    // Pure human desktop UI and local CLI (no botCliAuth, no callerSessionId) remain unrestricted owner
    await expect(assertCanInspectBotReadOnly(xOps, {}, localCliCtx)).resolves.toEqual({
      kind: 'owner',
      sessionId: undefined,
      callerBot: null
    })
    await expect(readableBotIdsForList({}, localCliCtx)).resolves.toBeNull()
    await expect(readableBotIdsForList({}, makeContext({ callerKind: 'desktop' }))).resolves.toBeNull()
  })
})
