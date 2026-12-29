// CLI unit tests for `pelago bot inspect` (effective manager formatting, explicit private memory/skills state, --no-memory/--no-skills).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  BOT_TOOLS_TOKEN_ENV,
  ORCA_AGENT_SESSION_ID_ENV
} from '../../shared/agent-session/lifecycle/launch/agent-session-caller-env'
import type { PelagoSubordinateInspectResult } from '../../shared/ztc-bots/pelago-subordinate-rw-contract'
import { parseArgs, validateCommandAndFlags } from '../arguments/args'
import { PELAGO_ORG_COMMAND_SPECS } from '../specs/pelago-org'
import { formatInspectOutput, formatStagedWriteCliOutput, PELAGO_SUBORDINATE_CLI_HANDLERS } from './pelago-subordinate-cli'

let logLines: string[] = []

beforeEach(() => {
  logLines = []
  vi.stubEnv(ORCA_AGENT_SESSION_ID_ENV, 'sess-chief-cli')
  vi.stubEnv(BOT_TOOLS_TOKEN_ENV, 'tok-chief-verified')
  vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
    logLines.push(args.map(String).join(' '))
  })
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

function parseInspectFlags(argv: string[]): Map<string, string | boolean> {
  const parsed = parseArgs(argv, undefined, PELAGO_ORG_COMMAND_SPECS)
  validateCommandAndFlags(PELAGO_ORG_COMMAND_SPECS, parsed)
  expect(parsed.commandPath).toEqual(['bot', 'inspect'])
  return parsed.flags
}

function makeInspectResult(
  overrides: Partial<PelagoSubordinateInspectResult> = {}
): PelagoSubordinateInspectResult {
  return {
    profile: {
      id: 'bot-x',
      name: 'X运营专员',
      description: 'Handles X operations.',
      storedDescription: null,
      descriptionSource: 'soul_derived',
      descriptionSha256: 'a'.repeat(64),
      agent: 'pelago-direct',
      paused: false,
      org: {
        role: 'member',
        title: '运营专员',
        level: 'P6',
        department: '内容增长部',
        departmentId: 'dept-growth',
        managerBotId: null,
        effectiveManagerBotId: 'chief',
        effectiveManagerName: '幕僚长',
        managerAssignment: 'default_chief'
      },
      inheritSharedSoul: true,
      inheritSharedMemory: true,
      inheritSharedSkills: true
    },
    soul: '# X运营专员\n\nHandles X operations.\n',
    soulSha256: 'b'.repeat(64),
    memory: '',
    memorySha256: 'c'.repeat(64),
    memoryTopics: [],
    skills: [],
    ...overrides
  }
}

describe('pelago bot inspect CLI surface (Findings #6 & #10a)', () => {
  it('defaults to includeMemory=true and includeSkills=true and renders explicit empty states & effective manager', async () => {
    const flags = parseInspectFlags(['bot', 'inspect', '--bot', 'X运营专员'])
    const calls: { method: string; params: unknown }[] = []

    await PELAGO_SUBORDINATE_CLI_HANDLERS['bot inspect']!({
      flags,
      client: {
        call: async (method: string, params: unknown) => {
          calls.push({ method, params })
          if (method === 'bots.list') {
            return { result: { bots: [{ id: 'bot-x', name: 'X运营专员', agent: 'pelago-direct' }] } }
          }
          return { result: makeInspectResult() }
        }
      } as never,
      cwd: '/',
      json: false,
      rawArgs: []
    })

    expect(calls.find((c) => c.method === 'bots.org.subordinate.inspect')?.params).toEqual({
      botId: 'bot-x',
      includeMemory: true,
      includeSkills: true,
      callerSessionId: 'sess-chief-cli',
      botToken: 'tok-chief-verified'
    })

    const output = logLines.join('\n')
    expect(output).toContain('Description: Handles X operations. (derived from SOUL.md)')
    expect(output).toContain('Manager: 幕僚长 (default -> Chief of Staff)')
    expect(output).not.toContain('manager=owner')
    expect(output).toContain('Private Memory (MEMORY.md, sha256=cccccccccccc):')
    expect(output).toContain('(empty)')
    expect(output).toContain('Memory topics: (none)')
    expect(output).toContain('Private Skills (0):')
    expect(output).toContain('(none)')
  })

  it('supports --no-memory and --no-skills and prints explicit omitted markers', async () => {
    const flags = parseInspectFlags([
      'bot',
      'inspect',
      '--bot',
      'X运营专员',
      '--no-memory',
      '--no-skills'
    ])
    const calls: { method: string; params: unknown }[] = []

    await PELAGO_SUBORDINATE_CLI_HANDLERS['bot inspect']!({
      flags,
      client: {
        call: async (method: string, params: unknown) => {
          calls.push({ method, params })
          if (method === 'bots.list') {
            return { result: { bots: [{ id: 'bot-x', name: 'X运营专员', agent: 'pelago-direct' }] } }
          }
          const base = makeInspectResult()
          delete base.memory
          delete base.memorySha256
          delete base.memoryTopics
          delete base.skills
          return { result: base }
        }
      } as never,
      cwd: '/',
      json: false,
      rawArgs: []
    })

    expect(calls.find((c) => c.method === 'bots.org.subordinate.inspect')?.params).toMatchObject({
      botId: 'bot-x',
      includeMemory: false,
      includeSkills: false
    })
    const output = logLines.join('\n')
    expect(output).toContain('Private Memory: (omitted;')
    expect(output).toContain('Private Skills: (omitted;')
  })

  it('formats all effective manager assignment modes and exposes clean Pelago CLI spec', () => {
    const explicitOut = formatInspectOutput(
      makeInspectResult({
        profile: {
          ...makeInspectResult().profile,
          storedDescription: 'Explicit summary',
          description: 'Explicit summary',
          descriptionSource: 'stored',
          org: {
            ...makeInspectResult().profile.org,
            managerBotId: 'chief',
            effectiveManagerBotId: 'chief',
            effectiveManagerName: '幕僚长',
            managerAssignment: 'explicit'
          }
        }
      })
    )
    expect(explicitOut).toContain('Description: Explicit summary (stored)')
    expect(explicitOut).toContain('Manager: 幕僚长 (explicit)')

    const deptHeadOut = formatInspectOutput(
      makeInspectResult({
        profile: {
          ...makeInspectResult().profile,
          org: {
            ...makeInspectResult().profile.org,
            effectiveManagerBotId: 'lead-eng',
            effectiveManagerName: 'EngLead',
            managerAssignment: 'department_head'
          }
        }
      })
    )
    expect(deptHeadOut).toContain('Manager: EngLead (department head)')

    const ownerOut = formatInspectOutput(
      makeInspectResult({
        profile: {
          ...makeInspectResult().profile,
          org: {
            ...makeInspectResult().profile.org,
            role: 'chief',
            effectiveManagerBotId: null,
            effectiveManagerName: null,
            managerAssignment: 'owner'
          }
        }
      })
    )
    expect(ownerOut).toContain('Manager: Founder / Owner')

    const spec = PELAGO_ORG_COMMAND_SPECS.find((entry) => entry.path.join(' ') === 'bot inspect')
    expect(spec).toBeDefined()
    expect(spec!.usage).toContain('pelago bot inspect')
    expect(spec!.usage).not.toMatch(/\borca\b|\bModel Fabric\b|\bMagpie\b/i)
    expect(spec!.allowedFlags).toContain('no-memory')
    expect(spec!.allowedFlags).toContain('no-skills')
  })

  it('shows the default model before and after, in a dry run and once the request is queued', () => {
    const modelChange = { summary: 'Claude / a -> Codex / b' }
    expect(
      formatStagedWriteCliOutput(
        { dryRun: true, predictedEffect: 'approval', targetBotName: 'QA', modelChange },
        'Configured bot QA.'
      )
    ).toBe('[DRY-RUN] target=QA predictedEffect=approval\nDefault model: Claude / a -> Codex / b')
    expect(
      formatStagedWriteCliOutput(
        { pendingApproval: true, proposal: { proposalId: 'P-1' }, modelChange },
        'Configured bot QA.'
      )
    ).toMatch(/P-1[\s\S]*\nDefault model: Claude \/ a -> Codex \/ b$/)
  })
})
