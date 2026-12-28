// CLI unit tests for `pelago bot configure` (--agent / --model, positional <bot>, Mode A/C vs Mode B).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  BOT_TOOLS_TOKEN_ENV,
  ORCA_AGENT_SESSION_ID_ENV
} from '../../shared/agent-session/lifecycle/launch/agent-session-caller-env'
import {
  normalizeCommandPositionals,
  parseArgs,
  validateCommandAndFlags
} from '../arguments/args'
import { PELAGO_ORG_COMMAND_SPECS } from '../specs/pelago-org'
import { PELAGO_GOVERNANCE_HANDLERS } from './pelago-governance'

let logLines: string[] = []

beforeEach(() => {
  logLines = []
  vi.stubEnv(ORCA_AGENT_SESSION_ID_ENV, 'sess-lead-cli')
  vi.stubEnv(BOT_TOOLS_TOKEN_ENV, 'tok-lead-verified')
  vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
    logLines.push(args.map(String).join(' '))
  })
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

function parseBotConfigureFlags(argv: string[]): Map<string, string | boolean> {
  const parsed = normalizeCommandPositionals(PELAGO_ORG_COMMAND_SPECS, parseArgs(argv))
  validateCommandAndFlags(PELAGO_ORG_COMMAND_SPECS, parsed)
  expect(parsed.commandPath).toEqual(['bot', 'configure'])
  return parsed.flags
}

describe('pelago bot configure --agent / --model CLI surface', () => {
  it('parses positional <bot> with --agent and --model, dispatches bots.org.configureBot, and formats Mode A/C proposal', async () => {
    const flags = parseBotConfigureFlags([
      'bot',
      'configure',
      'QA Bot',
      '--agent',
      'claude',
      '--model',
      'claude-sonnet-4-6',
      '--reason',
      'Use Sonnet for QA reviews'
    ])
    const calls: { method: string; params: unknown }[] = []

    await PELAGO_GOVERNANCE_HANDLERS['bot configure']!({
      flags,
      client: {
        call: async (method: string, params: unknown) => {
          calls.push({ method, params })
          if (method === 'bots.list') {
            return { result: { bots: [{ id: 'bot-qa', name: 'QA Bot', agent: 'pelago-direct' }] } }
          }
          return {
            result: {
              pendingApproval: true,
              proposal: { proposalId: 'P-cfg-1' }
            }
          }
        }
      } as never,
      cwd: '/',
      json: false,
      rawArgs: []
    })

    const cfgCall = calls.find((entry) => entry.method === 'bots.org.configureBot')
    expect(cfgCall).toEqual({
      method: 'bots.org.configureBot',
      params: {
        botId: 'bot-qa',
        agent: 'claude',
        launch: { model: 'claude-sonnet-4-6' },
        callerSessionId: 'sess-lead-cli',
        botToken: 'tok-lead-verified',
        reason: 'Use Sonnet for QA reviews'
      }
    })
    const output = logLines.join('\n')
    expect(output).toContain('P-cfg-1')
    expect(output).toContain('approval')
  })

  it('reports a saved configuration with unsynced sessions in the CLI', async () => {
    await PELAGO_GOVERNANCE_HANDLERS['bot configure']!({
      flags: parseBotConfigureFlags(['bot', 'configure', 'bot-dev', '--model', 'test']),
      client: {
        call: async (method: string) => ({
          result: method === 'bots.list'
            ? { bots: [{ id: 'bot-dev', name: 'Dev Bot', agent: 'claude' }] }
            : { modelSyncWarning: { homeFailed: true, groupFailures: 2, lookupFailed: false } }
        })
      } as never,
      cwd: '/', json: false, rawArgs: []
    })
    expect(logLines.join(' ')).toContain('The main chat did not switch.')
    expect(logLines.join(' ')).toContain('Group sessions that did not switch: 2')
  })

  it('supports --bot flag, --model none to clear launch, and formats Mode B direct allow output', async () => {
    const flags = parseBotConfigureFlags([
      'bot',
      'configure',
      '--bot',
      'bot-dev',
      '--agent',
      'codex',
      '--model',
      'none',
      '--reason',
      'Reset to default Codex model'
    ])
    const calls: { method: string; params: unknown }[] = []

    await PELAGO_GOVERNANCE_HANDLERS['bot configure']!({
      flags,
      client: {
        call: async (method: string, params: unknown) => {
          calls.push({ method, params })
          if (method === 'bots.list') {
            return { result: { bots: [{ id: 'bot-dev', name: 'Dev Bot', agent: 'claude' }] } }
          }
          return {
            result: {
              bot: { id: 'bot-dev', name: 'Dev Bot', agent: 'codex' }
            }
          }
        }
      } as never,
      cwd: '/',
      json: false,
      rawArgs: []
    })

    const cfgCall = calls.find((entry) => entry.method === 'bots.org.configureBot')
    expect(cfgCall?.params).toMatchObject({
      botId: 'bot-dev',
      agent: 'codex',
      launch: null,
      reason: 'Reset to default Codex model'
    })
    expect(logLines.join('\n')).toContain('Configured bot Dev Bot.')
  })

  it('validates --agent against supported bot agents and exposes clean Pelago CLI usage', async () => {
    const flags = parseBotConfigureFlags([
      'bot',
      'configure',
      '--bot',
      'bot-qa',
      '--agent',
      'not-a-real-agent'
    ])

    await expect(
      PELAGO_GOVERNANCE_HANDLERS['bot configure']!({
        flags,
        client: {
          call: async () => ({
            result: { bots: [{ id: 'bot-qa', name: 'QA Bot', agent: 'pelago-direct' }] }
          })
        } as never,
        cwd: '/',
        json: false,
        rawArgs: []
      })
    ).rejects.toMatchObject({
      code: 'invalid_argument',
      message: expect.stringContaining('Invalid --agent "not-a-real-agent"')
    })

    const spec = PELAGO_ORG_COMMAND_SPECS.find(
      (entry) => entry.path.join(' ') === 'bot configure'
    )
    expect(spec).toBeDefined()
    expect(spec!.usage).toContain('pelago bot configure')
    expect(spec!.usage).toContain('--agent')
    expect(spec!.usage).toContain('--model')
    expect(spec!.usage).not.toMatch(/\borca\b|\bModel Fabric\b|\bMagpie\b/i)
    expect(spec!.allowedFlags).toContain('agent')
    expect(spec!.allowedFlags).toContain('model')
  })
})
