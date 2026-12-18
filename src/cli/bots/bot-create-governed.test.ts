import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ORCA_AGENT_SESSION_ID_ENV } from '../../shared/agent-session/lifecycle/launch/agent-session-caller-env'
import { BOT_CREATE_HANDLERS } from './bot-create'

let logLines: string[] = []

beforeEach(() => {
  logLines = []
  vi.stubEnv(ORCA_AGENT_SESSION_ID_ENV, 'sess-chief-cli')
  vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
    logLines.push(args.map(String).join(' '))
  })
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('orca bot create governed CLI flow', () => {
  it('sends caller provenance and prints queued approval cleanly when governance returns pendingApproval', async () => {
    const calls: { method: string; params: unknown }[] = []
    await BOT_CREATE_HANDLERS['bot create']({
      flags: new Map<string, string | boolean>([
        ['name', 'Security Auditor'],
        ['agent', 'pelago-direct'],
        ['dept', 'dept-sec'],
        ['role', 'member'],
        ['reason', 'Need audit coverage']
      ]),
      client: {
        call: async (method: string, params: unknown) => {
          calls.push({ method, params })
          if (method === 'bots.org.state') {
            return {
              result: {
                departments: [{ deptId: 'dept-sec', name: 'Security' }]
              }
            }
          }
          return {
            result: {
              pendingApproval: true,
              proposal: {
                proposalId: 'P-sec-1',
                summary: 'Create bot "Security Auditor"'
              }
            }
          }
        }
      } as never,
      cwd: '/',
      json: false,
      rawArgs: []
    })

    const createCall = calls.find((c) => c.method === 'bots.create')
    expect(createCall).toMatchObject({
      method: 'bots.create',
      params: {
        name: 'Security Auditor',
        agent: 'pelago-direct',
        callerSessionId: 'sess-chief-cli',
        reason: 'Need audit coverage',
        departmentId: 'dept-sec',
        org: { role: 'member' }
      }
    })
    const output = logLines.join('\n')
    expect(output).toContain('Queued creation of bot "Security Auditor" for owner approval')
    expect(output).toContain('P-sec-1')
  })

  it('prints created bot details when governance allows direct subordinate creation', async () => {
    await BOT_CREATE_HANDLERS['bot create']({
      flags: new Map<string, string | boolean>([
        ['name', 'Docs Writer'],
        ['agent', 'codex'],
        ['skip-first-run', true]
      ]),
      client: {
        call: async () => ({
          result: {
            bot: { id: 'bot-docs-1', name: 'Docs Writer', agent: 'codex' }
          }
        })
      } as never,
      cwd: '/',
      json: false,
      rawArgs: []
    })

    const output = logLines.join('\n')
    expect(output).toContain('Created bot Docs Writer')
    expect(output).toContain('bot-docs-1')
  })

  it('forwards --role chief to bots.create and rejects unknown roles', async () => {
    const calls: { method: string; params: unknown }[] = []
    await BOT_CREATE_HANDLERS['bot create']({
      flags: new Map<string, string | boolean>([
        ['name', 'Chief Ops'],
        ['role', 'chief'],
        ['skip-first-run', true]
      ]),
      client: {
        call: async (method: string, params: unknown) => {
          calls.push({ method, params })
          return { result: { bot: { id: 'bot-chief-1', name: 'Chief Ops', agent: 'pelago-direct' } } }
        }
      } as never,
      cwd: '/',
      json: false,
      rawArgs: []
    })

    expect(calls[0]).toMatchObject({
      method: 'bots.create',
      params: { name: 'Chief Ops', org: { role: 'chief' } }
    })

    await expect(
      BOT_CREATE_HANDLERS['bot create']({
        flags: new Map<string, string | boolean>([
          ['name', 'Bad Role'],
          ['role', 'intern']
        ]),
        client: { call: async () => ({ result: {} }) } as never,
        cwd: '/',
        json: false,
        rawArgs: []
      })
    ).rejects.toMatchObject({
      code: 'invalid_argument',
      message: '--role must be "member", "lead", or "chief".'
    })
  })
})
