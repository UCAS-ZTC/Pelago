// 3-engine parity tests (Pelago Direct, Antigravity, Codex) for report --checks / --checks-file,
// delegation accept --note / --note-file, identical check records seen by superiors, and org rules.
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bot, BotAgent } from '../../shared/bot-types'
import { normalizeCommandPositionals, parseArgs, validateCommandAndFlags } from '../../cli/arguments/args'
import { PELAGO_DELEGATION_HANDLERS } from '../../cli/bots/pelago-delegation'
import { PELAGO_ORG_COMMAND_SPECS } from '../../cli/specs/pelago-org'
import { botRulesSections } from '../bots/bot-preamble'
import { buildPelagoSuperiorWakePrompt } from '../bots/pelago-org/pelago-delegation-prompts'
import { PelagoDelegationSupervisor } from '../bots/pelago-org/pelago-delegation-supervisor'
import { parseDeliverableChecksLedger } from '../bots/pelago-org/pelago-deliverable-checks-ledger'
import { inProcessPelagoOrg } from '../bots/pelago-org/pelago-org-ops'
import { PelagoOrgStore } from '../bots/pelago-org/pelago-org-store'
import { buildPelagoOrgRosterSection } from '../bots/ztc-shared/pelago-org-preamble'
import { isSafeSingleGovernedBotCommand } from '../pelago-direct/pelago-direct-bot-report-command'
import { executeDirectCollabTool } from '../pelago-direct/pelago-direct-collab-executor'
import { actOnCollabDelegation } from '../pelago-direct/pelago-direct-collab-delegation-ops'
import { createEngineBench, type EngineBench, type Outcome } from './employee-engines.test-fixture'

const POLICIES = ['balanced', 'autonomous', 'approval'] as const
const ENGINES: readonly BotAgent[] = ['pelago-direct', 'antigravity', 'codex']

let bench: EngineBench

beforeAll(async () => {
  bench = await createEngineBench()
  await writeFile(join(bench.home, 'checks.txt'), '- Checked page count\n- Checked contact hours\n', 'utf8')
  await writeFile(join(bench.home, 'checks.json'), JSON.stringify(['JSON check 1', 'JSON check 2']), 'utf8')
  await writeFile(join(bench.home, 'accept-note.txt'), 'Spot-checked final layout and dates', 'utf8')
})

beforeEach(() => {
  bench.setPolicy('balanced')
  bench.setOwner(true)
  bench.setApprove(true)
  bench.sheets.length = 0
})

afterAll(() => bench.dispose())

const runAgy = (command: string): Promise<Outcome> =>
  bench.askAcp({
    kind: 'execute',
    title: command,
    rawInput: { CommandLine: command, WaitMsBeforeAsync: 10_000 }
  })

const runCodex = (command: string): Promise<Outcome> =>
  bench.askCodex(
    { type: 'commandExecution', status: 'inProgress' },
    {
      method: 'item/commandExecution/requestApproval',
      params: { command: `/bin/bash -lc '${command}'`, cwd: bench.home }
    }
  )

function makeBot(id: string, name: string, agent: BotAgent, org: Bot['org']): Bot {
  return {
    id,
    name,
    hostId: 'local',
    folder: id,
    folderWorkspaceId: `fw-${id}`,
    agent,
    chatSessionId: `sess-${id}`,
    paused: false,
    members: [],
    org
  } as unknown as Bot
}

describe('3-engine parity for report --checks/--checks-file and accept --note/--note-file', () => {
  it('allows clean CLI report --checks / --checks-file and accept --note / --note-file on Antigravity & Codex while blocking secret files', async () => {
    const allowed = [
      'pelago bot report --delegation D-1 --summary "Done" --checks "1 page; logo ok"',
      `pelago bot report --delegation D-1 --summary "Done" --checks-file "${join(bench.home, 'checks.txt')}"`,
      'pelago bot delegation accept --id D-1 --note "Checked tone"',
      `pelago bot delegation accept --batch b-1 --note-file "${join(bench.home, 'accept-note.txt')}"`
    ]
    for (const cmd of allowed) {
      if (!cmd.includes('-file')) {
        expect(isSafeSingleGovernedBotCommand(cmd), cmd).toBe(true)
      }
      for (const policy of POLICIES) {
        bench.setPolicy(policy)
        expect(await runAgy(cmd), `agy ${policy}: ${cmd}`).toBe('runs')
        expect(await runCodex(cmd), `codex ${policy}: ${cmd}`).toBe('runs')
      }
    }

    // Secret/stdin/outside file flags must still ask (never auto-allow)
    const mustAsk = [
      'pelago bot report --delegation D-1 --summary "Done" --checks-file .env',
      'pelago bot report --delegation D-1 --summary "Done" --checks-file -',
      'pelago bot delegation accept --id D-1 --note-file .env',
      'pelago bot delegation accept --id D-1 --note-file -'
    ]
    bench.setPolicy('balanced')
    for (const cmd of mustAsk) {
      expect(['sheet', 'refused'], `agy ask: ${cmd}`).toContain(await runAgy(cmd))
      expect(['sheet', 'refused'], `codex ask: ${cmd}`).toContain(await runCodex(cmd))
    }
  })

  it('parses CLI --checks, --checks-file (text & JSON), and --note/--note-file cleanly', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const calls: { method: string; params: Record<string, unknown> }[] = []
    const client = {
      call: async (method: string, params: Record<string, unknown>) => {
        calls.push({ method, params })
        return {
          result: {
            delegation: { delegationId: 'D-1', status: 'submitted' },
            batch: { batchId: 'b-1', acceptedCount: 1, skippedCount: 0, accepted: [{ delegationId: 'D-1' }], skipped: [] }
          }
        }
      }
    } as never

    const runCli = async (argv: string[], handlerKey: string) => {
      const parsed = normalizeCommandPositionals(PELAGO_ORG_COMMAND_SPECS, parseArgs(argv))
      validateCommandAndFlags(PELAGO_ORG_COMMAND_SPECS, parsed)
      await PELAGO_DELEGATION_HANDLERS[handlerKey]!({
        flags: parsed.flags,
        client,
        cwd: bench.home,
        json: false,
        rawArgs: []
      })
    }

    await runCli(['bot', 'report', '--delegation', 'D-1', '--summary', 'Done', '--checks', '1 page; logo checked'], 'bot report')
    expect(calls.at(-1)?.params.checks).toEqual(['1 page', 'logo checked'])

    await runCli(['bot', 'report', '--delegation', 'D-1', '--summary', 'Done', '--checks-file', join(bench.home, 'checks.txt')], 'bot report')
    expect(calls.at(-1)?.params.checks).toEqual(['Checked page count', 'Checked contact hours'])

    await runCli(['bot', 'report', '--delegation', 'D-1', '--summary', 'Done', '--checks-file', join(bench.home, 'checks.json')], 'bot report')
    expect(calls.at(-1)?.params.checks).toEqual(['JSON check 1', 'JSON check 2'])

    await expect(
      runCli(['bot', 'report', '--summary', 'Done', '--checks', 'a', '--checks-file', join(bench.home, 'checks.txt')], 'bot report')
    ).rejects.toThrow(/not both/i)

    await runCli(['bot', 'delegation', 'accept', '--id', 'D-1', '--note', 'Checked tone'], 'bot delegation accept')
    expect(calls.at(-1)?.params.note).toBe('Checked tone')

    await runCli(['bot', 'delegation', 'accept', '--batch', 'b-1', '--note-file', join(bench.home, 'accept-note.txt')], 'bot delegation accept')
    expect(calls.at(-1)?.params.note).toBe('Spot-checked final layout and dates')
    vi.restoreAllMocks()
  })

  it('delivers the exact same check record across Pelago Direct, Antigravity, and Codex superiors and shares both new rules', async () => {
    const filePath = join(bench.home, 'notice.txt')
    await writeFile(filePath, 'Door notice v1', 'utf8')

    const promptsByEngine = new Map<BotAgent, string>()
    for (const agent of ENGINES) {
      const store = PelagoOrgStore.open(':memory:')
      try {
        const chief = makeBot('chief', 'Chief', agent, { role: 'chief', managerBotId: null })
        const lead = makeBot('lead', 'OpsLead', agent, { role: 'lead', managerBotId: 'chief' })
        const writer = makeBot('writer', 'Writer', agent, { role: 'member', managerBotId: 'lead' })
        const wakes: string[] = []
        let seq = 0
        const supervisor = new PelagoDelegationSupervisor({
          store: () => inProcessPelagoOrg(() => store),
          listBots: () => [chief, lead, writer],
          readPolicy: async () => ({ policy: 'balanced', defaultTimeoutMinutes: 10 }),
          startSubordinateSession: async (b) => `sub-${b.id}-${++seq}`,
          sendToBotSession: async (_b, _s, prompt) => {
            wakes.push(prompt)
          },
          hasActiveWorkersForSession: () => false,
          emitEvent: async () => undefined,
          notifyChanged: () => undefined,
          now: () => Date.UTC(2026, 11, 29, 12, 0, 0)
        })

        const dMgr = await supervisor.dispatch({
          issuerBot: chief,
          issuerSessionId: 'sess-chief',
          toBot: 'OpsLead',
          title: 'Door notice',
          body: 'Deliver notice.txt',
          acceptanceCriteria: 'hours verified; tone warm'
        })
        const dEmp = await supervisor.dispatch({
          issuerBot: lead,
          issuerSessionId: dMgr.assigneeSessionId,
          toBot: 'Writer',
          title: 'Draft notice',
          body: 'Write notice.txt'
        })

        if (agent === 'pelago-direct') {
          const fakeRuntime = {
            pelagoOrg: { supervisor, store: () => inProcessPelagoOrg(() => store), armStallWatchdog: () => {} }
          } as never
          const repOut = await executeDirectCollabTool(
            'delegation_report',
            { delegation_id: dEmp.delegationId, summary: 'Done', checks: ['Verified hours match schedule'] },
            {
              sessionId: dEmp.assigneeSessionId!,
              initialBotId: writer.id,
              secrets: [],
              services: {
                reportDelegation: async (_caller, input) => {
                  const res = await supervisor.report({
                    callerBot: writer,
                    callerSessionId: dEmp.assigneeSessionId!,
                    delegationId: input.delegationId,
                    summary: input.summary,
                    deliverablePaths: [filePath],
                    checks: input.checks
                  })
                  return { ok: true, delegationId: res.delegationId, status: res.status }
                }
              } as never
            }
          )
          expect(repOut.isError).toBe(false)
          const accOut = await executeDirectCollabTool(
            'delegation_action',
            { delegation_id: dEmp.delegationId, action: 'accept', note: 'Checked facts' },
            {
              sessionId: dMgr.assigneeSessionId!,
              initialBotId: lead.id,
              secrets: [],
              services: {
                actOnDelegation: async (_caller, input) => actOnCollabDelegation(fakeRuntime, lead, input)
              } as never
            }
          )
          expect(accOut.isError).toBe(false)
        } else {
          await supervisor.report({
            callerBot: writer,
            callerSessionId: dEmp.assigneeSessionId!,
            delegationId: dEmp.delegationId,
            summary: 'Done',
            deliverablePaths: [filePath],
            checks: ['Verified hours match schedule']
          })
          await supervisor.actOnDelegation({
            callerBot: lead,
            delegationId: dEmp.delegationId,
            action: 'accept',
            note: 'Checked facts'
          })
        }

        await supervisor.report({
          callerBot: lead,
          callerSessionId: dMgr.assigneeSessionId!,
          delegationId: dMgr.delegationId,
          summary: 'Ready for Chief',
          deliverablePaths: [filePath]
        })

        const chiefDelegation = store.getDelegation(dMgr.delegationId)!
        expect(parseDeliverableChecksLedger(chiefDelegation.resultJson)?.acceptances).toHaveLength(1)
        const chiefWake = buildPelagoSuperiorWakePrompt(chiefDelegation, 'OpsLead', 'reported', 'Ready for Chief', {
          useNativeCollabTools: agent === 'pelago-direct'
        })
        // Extract the fenced Deliverable Check Record block (strip only engine-specific Next actions line)
        const checkBlock = chiefWake
          .slice(chiefWake.indexOf('Deliverable Check Record'), chiefWake.indexOf('\n\nNext actions:'))
        promptsByEngine.set(agent, checkBlock)
      } finally {
        store.dispose()
      }
    }

    // All three engines see the EXACT same Deliverable Check Record!
    expect(promptsByEngine.get('antigravity')).toBe(promptsByEngine.get('pelago-direct'))
    expect(promptsByEngine.get('codex')).toBe(promptsByEngine.get('pelago-direct'))
    expect(promptsByEngine.get('pelago-direct')).toContain('Already checked (the file has not changed since):')
    expect(promptsByEngine.get('pelago-direct')).toContain('Accepted by OpsLead')
    expect(promptsByEngine.get('pelago-direct')).toContain('Checked facts')
    expect(promptsByEngine.get('pelago-direct')).toContain('Still to be judged by you')
    expect(promptsByEngine.get('pelago-direct')).not.toContain('Not checked by anybody yet:')
    expect(promptsByEngine.get('pelago-direct')).toContain('tone warm')

    // All three engines carry BOTH new rules in system rules & org roster without contradictions
    for (const agent of ENGINES) {
      const chiefRules = botRulesSections(agent, false, 'chief').rules
      expect(chiefRules, `${agent} chief rules`).toContain('do not repeat those checks')
      expect(chiefRules, `${agent} chief rules`).toContain('directly to the doer')

      const chief = makeBot('chief', 'Chief', agent, { role: 'chief', managerBotId: null })
      const lead = makeBot('lead', 'OpsLead', agent, { role: 'lead', managerBotId: 'chief' })
      const writer = makeBot('writer', 'Writer', agent, { role: 'member', managerBotId: 'lead' })
      const roster = await buildPelagoOrgRosterSection({
        selfBotId: chief.id,
        sessionAgent: agent,
        allBots: [chief, lead, writer],
        policy: 'balanced',
        fs: { readText: async () => null },
        botsRoot: bench.root
      })
      expect(roster, `${agent} roster`).toContain('do not repeat those checks')
      expect(roster, `${agent} roster`).toContain('directly to the doer')
      expect(roster, `${agent} indirect heading`).not.toContain('direct them through the manager named here')
    }
  })
})
