// Security & 3-engine parity tests for delegation_ask, delegation_answer, delegation_progress, and questions list.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../../shared/bot-types'
import { PELAGO_DELEGATION_HANDLERS } from '../../../../cli/bots/pelago-delegation'
import { isSafeSingleGovernedBotCommand } from '../../../pelago-direct/pelago-direct-bot-report-command'
import { PELAGO_CLI_COMMAND_TIERS } from '../../../pelago-direct/pelago-cli-command-tiers'
import { executeDirectCollabTool } from '../../../pelago-direct/pelago-direct-collab-executor'
import type { RpcContext } from '../core'
import { PELAGO_DELEGATION_METHODS } from './pelago-delegation-methods'

const mocks = vi.hoisted(() => ({
  botTurnFor: vi.fn(async () => 'owner' as 'owner' | 'external' | 'none'),
  botsByToken: new Map<string, Bot>()
}))

vi.mock('../../../bots/bot-turn-for', () => ({
  botTurnFor: mocks.botTurnFor
}))

vi.mock('../../../bots/bot-of-caller', async (orig) => {
  const actual = await orig<Record<string, unknown>>()
  return {
    ...actual,
    botOfToken: (
      _runtime: unknown,
      botToken: string | undefined,
      pairedDeviceId: string | undefined
    ) => {
      if (!botToken || pairedDeviceId !== undefined) {
        return { kind: 'owner' as const }
      }
      const bot = mocks.botsByToken.get(botToken)
      return bot ? { kind: 'bot' as const, bot } : { kind: 'ended' as const }
    }
  }
})

function findMethod(name: string) {
  const found = PELAGO_DELEGATION_METHODS.find((m) => m.name === name)
  if (!found) {
    throw new Error(`Missing RPC method ${name}`)
  }
  return found.handler as (
    params: Record<string, unknown>,
    ctx: RpcContext
  ) => Promise<Record<string, unknown>>
}

function makeBot(id: string, name: string, paused = false): Bot {
  return {
    id,
    name,
    folder: id,
    agent: 'pelago-direct',
    paused,
    chatSessionId: `sess-${id}`,
    org: { role: 'member', managerBotId: 'chief' }
  } as unknown as Bot
}

let supervisorSpies: {
  askQuestion: ReturnType<typeof vi.fn>
  answerQuestion: ReturnType<typeof vi.fn>
  recordProgress: ReturnType<typeof vi.fn>
  changeOrder: ReturnType<typeof vi.fn>
}
let lookAroundMode: 'none' | 'look' | 'tidy'
let bots: Bot[]
let runtime: Record<string, unknown>

beforeEach(() => {
  vi.clearAllMocks()
  mocks.botTurnFor.mockResolvedValue('owner')
  lookAroundMode = 'none'
  bots = [makeBot('worker', 'Worker'), makeBot('paused-bot', 'PausedBot', true)]
  mocks.botsByToken.clear()
  mocks.botsByToken.set('tok-worker', bots[0]!)
  mocks.botsByToken.set('tok-paused-bot', bots[1]!)
  supervisorSpies = {
    changeOrder: vi.fn(async () => ({ told: ['Lead'], notReached: [], message: 'Told now: Lead.' })),
    askQuestion: vi.fn(async () => ({ ok: true, message: 'sent' })),
    answerQuestion: vi.fn(async () => ({ ok: true, question: { questionId: 'Q-1' }, message: 'ok' })),
    recordProgress: vi.fn(async () => ({ delegationId: 'D-1', progressNote: 'Checking' }))
  }
  runtime = {
    bots: { list: () => bots, enabled: () => true },
    lookAround: {
      botOfLook: (sid: string) => (lookAroundMode === 'look' ? sid : null),
      botOfTidyUp: (sid: string) => (lookAroundMode === 'tidy' ? sid : null)
    },
    pelagoOrg: {
      supervisor: supervisorSpies,
      listDepartments: async () => [],
      listDelegationQuestions: async () => []
    },
    pelagoPipelines: {
      getBoundBotIdForSession: (sid: string) =>
        sid.startsWith('sess-') ? sid.slice('sess-'.length) : null
    }
  }
})

describe('delegation question RPC caller authorization & fail-closed boundaries', () => {
  it('blocks anonymous local-cli, browser, and plugin callers from mutating questions or progress', async () => {
    const callers = [
      { kind: 'local-cli' },
      { kind: 'browser' },
      { kind: 'plugin' }
    ] as const
    for (const caller of callers) {
      const ctx = {
        runtime,
        caller,
        callerScope: { kind: 'owner' }
      } as unknown as RpcContext
      await expect(
        findMethod('bots.delegation.ask')({ question: 'Which branch?' }, ctx)
      ).rejects.toThrow(/desktop|verified local bot/i)
      await expect(
        findMethod('bots.delegation.answer')({ questionId: 'Q-1', text: 'main' }, ctx)
      ).rejects.toThrow(/desktop|verified local bot/i)
      await expect(
        findMethod('bots.delegation.progress')({ note: 'Editing file' }, ctx)
      ).rejects.toThrow(/active verified bot|desktop/i)
    }
    expect(supervisorSpies.askQuestion).not.toHaveBeenCalled()
    expect(supervisorSpies.answerQuestion).not.toHaveBeenCalled()
    expect(supervisorSpies.recordProgress).not.toHaveBeenCalled()
  })

  it('blocks external non-owner turns, look-around (read-only), tidy-up, and paused bots', async () => {
    const botCtx = () =>
      ({
        runtime,
        caller: { kind: 'local-cli' },
        callerScope: { kind: 'owner' }
      }) as unknown as RpcContext
    const botAuth = (botId = 'worker') => ({
      botToken: `tok-${botId}`,
      callerSessionId: `sess-${botId}`
    })

    // External (non-owner) turn provenance blocked on all 3 mutations.
    mocks.botTurnFor.mockResolvedValue('external')
    await expect(
      findMethod('bots.delegation.ask')({ ...botAuth(), question: 'Confirm?' }, botCtx())
    ).rejects.toThrow(/owner turn provenance/i)
    await expect(
      findMethod('bots.delegation.answer')({ ...botAuth(), questionId: 'Q-1', text: 'Yes' }, botCtx())
    ).rejects.toThrow(/owner turn provenance/i)
    await expect(
      findMethod('bots.delegation.progress')({ ...botAuth(), note: 'Step 1' }, botCtx())
    ).rejects.toThrow(/owner turn provenance/i)

    // Look-around ("只看不改") blocked on all 3 mutations.
    mocks.botTurnFor.mockResolvedValue('owner')
    lookAroundMode = 'look'
    await expect(
      findMethod('bots.delegation.ask')({ ...botAuth(), question: 'Confirm?' }, botCtx())
    ).rejects.toThrow(/look|read/i)
    await expect(
      findMethod('bots.delegation.progress')({ ...botAuth(), note: 'Step 1' }, botCtx())
    ).rejects.toThrow(/look|read/i)

    // Tidy-up (reply-only) blocked.
    lookAroundMode = 'tidy'
    await expect(
      findMethod('bots.delegation.answer')({ ...botAuth(), questionId: 'Q-1', text: 'Yes' }, botCtx())
    ).rejects.toThrow(/repl(?:y|ies)/i)

    // Paused bot blocked.
    lookAroundMode = 'none'
    await expect(
      findMethod('bots.delegation.ask')(
        { ...botAuth('paused-bot'), question: 'Confirm?' },
        botCtx()
      )
    ).rejects.toThrow(/Paused bot/i)

    // Desktop owner allowed on ask & answer, rejected on progress (which requires an active bot).
    const desktopCtx = {
      runtime,
      caller: { kind: 'desktop' },
      callerScope: { kind: 'owner' }
    } as unknown as RpcContext
    await expect(
      findMethod('bots.delegation.answer')({ questionId: 'Q-1', text: 'Approved option A' }, desktopCtx)
    ).resolves.toMatchObject({ ok: true })
    await expect(
      findMethod('bots.delegation.progress')({ note: 'Done' }, desktopCtx)
    ).rejects.toThrow(/active verified bot/i)
  })

  it('passes a change on the same way from every engine, only from an employee in the owner’s service', async () => {
    const ctx = {
      runtime,
      caller: { kind: 'local-cli' },
      callerScope: { kind: 'owner' }
    } as unknown as RpcContext
    const call = { botToken: 'tok-worker', callerSessionId: 'sess-worker', delegationId: 'D-1', note: '60 people. '.repeat(60), tellsEveryone: true }
    await expect(findMethod('bots.delegation.progress')(call, ctx)).resolves.toMatchObject({ ok: true, told: ['Lead'] })
    expect(supervisorSpies.changeOrder).toHaveBeenCalledWith(
      expect.objectContaining({ callerSessionId: 'sess-worker', delegationId: 'D-1' })
    )
    expect(supervisorSpies.recordProgress).not.toHaveBeenCalled()
    mocks.botTurnFor.mockResolvedValue('external')
    await expect(findMethod('bots.delegation.progress')(call, ctx)).rejects.toThrow(/owner turn provenance/i)
    expect(supervisorSpies.changeOrder).toHaveBeenCalledTimes(1)

    expect(isSafeSingleGovernedBotCommand('pelago bot delegation progress D-1234abcd --note "60 people" --tells-everyone')).toBe(true)
    const service = vi.fn(async () => ({ ok: true }))
    const direct = { sessionId: 'sess-worker', initialBotId: 'worker', services: { recordDelegationProgress: service } as never, secrets: [] }
    await executeDirectCollabTool('delegation_progress', { note: 'x'.repeat(900), delegation_id: 'D-1', tells_everyone: true }, direct)
    expect(service).toHaveBeenCalledWith(expect.anything(), { note: 'x'.repeat(900), delegationId: 'D-1', tellsEveryone: true })
  })

  it('keeps native tools, CLI handlers, and governed CLI allowlist in 3-engine parity', async () => {
    // 1. Governed shell allowlist & routine tiering accept the new commands across Antigravity/Codex.
    const askCmd =
      'pelago bot delegation ask --question "Include VAT?" --option "Yes" --option "No"'
    const answerCmd = 'pelago bot delegation answer Q-1234abcd --text "Yes"'
    const progressCmd = 'pelago bot delegation progress --note "Drafting appendix"'
    for (const cmd of [askCmd, answerCmd, progressCmd]) {
      expect(isSafeSingleGovernedBotCommand(cmd)).toBe(true)
    }
    expect(PELAGO_CLI_COMMAND_TIERS['bot delegation ask']).toBe('routine')
    expect(PELAGO_CLI_COMMAND_TIERS['bot delegation answer']).toBe('routine')
    expect(PELAGO_CLI_COMMAND_TIERS['bot delegation progress']).toBe('routine')

    // 2. Native Pelago Direct executor calls the corresponding collab service functions.
    const askService = vi.fn(async () => ({ ok: true, message: 'asked' }))
    const answerService = vi.fn(async () => ({ ok: true, message: 'answered' }))
    const progressService = vi.fn(async () => ({ ok: true, progressNote: 'Checking' }))
    const services = {
      askDelegationQuestion: askService,
      answerDelegationQuestion: answerService,
      recordDelegationProgress: progressService
    } as never
    const ctx = { sessionId: 'sess-worker', initialBotId: 'worker', services, secrets: [] }
    const expectedCaller = { sessionId: 'sess-worker', initialBotId: 'worker' }
    await executeDirectCollabTool(
      'delegation_ask',
      { question: 'Include VAT?', options: ['Yes', 'No'] },
      ctx
    )
    await executeDirectCollabTool('delegation_answer', { question_id: 'Q-1234abcd', text: 'Yes' }, ctx)
    await executeDirectCollabTool('delegation_progress', { note: 'Drafting appendix' }, ctx)
    expect(askService).toHaveBeenCalledWith(expectedCaller, {
      question: 'Include VAT?',
      options: ['Yes', 'No']
    })
    expect(answerService).toHaveBeenCalledWith(expectedCaller, {
      questionId: 'Q-1234abcd',
      text: 'Yes'
    })
    expect(progressService).toHaveBeenCalledWith(expectedCaller, {
      note: 'Drafting appendix'
    })

    // 3. CLI handlers exist for all 3 subcommands.
    expect(PELAGO_DELEGATION_HANDLERS['bot delegation ask']).toBeTypeOf('function')
    expect(PELAGO_DELEGATION_HANDLERS['bot delegation answer']).toBeTypeOf('function')
    expect(PELAGO_DELEGATION_HANDLERS['bot delegation progress']).toBeTypeOf('function')
  })
})
