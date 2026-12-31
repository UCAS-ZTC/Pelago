// `company_checkup` / `pelago bot checkup` across Pelago Direct, Antigravity, and Codex:
// Chief of Staff only, read-only, zero approvals, reads the unified pelago-restart-check report,
// truthfully lists uncheckedParts & skippedDatabases, identical output across all three engines.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bot, BotAgent } from '../../shared/bot-types'
import { LOCAL_EXECUTION_HOST_ID } from '../../shared/execution-host/execution-host'
import { PELAGO_EMPLOYEE_TOOL_RUN_METHOD } from '../../shared/ztc-bots/pelago-employee-tool-contract'
import {
  summarizePelagoRestartCheckCounts,
  type PelagoRestartCheckFinding,
  type PelagoRestartCheckReport
} from '../../shared/ztc-bots/pelago-restart-check-contract'
import * as convOwnerMod from '../bots/bot-conversation-owner'
import { lookAroundCommandAllowed } from '../bots/bot-look-around-policy'
import * as botSessionTabsMod from '../bots/bot-session-tabs'
import * as botTurnForMod from '../bots/bot-turn-for'
import * as restartCheckHostApi from '../bots/pelago-restart-check/pelago-restart-check-host-api'
import { formatRestartCheckupToolReport } from '../bots/pelago-restart-check/pelago-restart-check-tool-format'
import { getCollabCompanyCheckup } from '../pelago-direct/pelago-direct-collab-company-tool'
import { selectDirectCollabToolsForSession } from '../pelago-direct/pelago-direct-collab-tool-defs'
import { isEmployeeToolCommand } from '../pelago-direct/pelago-direct-engine-commands'
import { dispatchDirectToolCall } from '../pelago-direct/pelago-direct-tool-dispatch'
import type { DirectToolDispatchContext } from '../pelago-direct/pelago-direct-tool-dispatch-helpers'
import { entranceToolsFor } from '../pelago-tools/entrance/tool-entrance-tools'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { assertLookAroundMayCall } from '../runtime/rpc/look-around-rpc-guard'
import { createEngineBench, type EngineBench } from './employee-engines.test-fixture'
import { runEmployeeTool } from './employee-native-tool-run'

const ENGINES: readonly BotAgent[] = ['pelago-direct', 'antigravity', 'codex']
const NOW = Date.UTC(2026, 6, 15, 9, 30, 0)

function makeBot(id: string, name: string, role: 'chief' | 'lead' | 'member', managerBotId?: string): Bot {
  return {
    id,
    name,
    hostId: LOCAL_EXECUTION_HOST_ID,
    folder: id,
    folderWorkspaceId: `fw-${id}`,
    agent: 'pelago-direct',
    avatar: null,
    paused: false,
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    members: [],
    slack: null,
    linear: null,
    github: null,
    chatSessionId: `sess-${id}`,
    org: { role, ...(managerBotId ? { managerBotId } : {}) },
    createdAt: 1,
    updatedAt: 1
  }
}

const CHIEF = makeBot('chief', 'Chief', 'chief')
const LEAD = makeBot('lead-1', 'Lead', 'lead', 'chief')
const MEMBER = makeBot('member-1', 'Member', 'member', 'lead-1')

const SAMPLE_FINDINGS: PelagoRestartCheckFinding[] = [
  {
    id: 'emp:not_signed_in:antigravity',
    fingerprint: 'fp-agy',
    category: 'employee_readiness',
    kind: 'employee_not_signed_in',
    subjectName: 'Antigravity',
    relatedName: 'Member',
    affectedCount: 3,
    actionTarget: { kind: 'accounts_settings' },
    detectedAt: NOW
  },
  {
    id: 'ref:paused_employee:lead-1:work',
    fingerprint: 'fp-paused',
    category: 'broken_reference',
    kind: 'paused_employee_blocks_work',
    subjectName: 'Lead',
    affectedCount: 2,
    actionTarget: { kind: 'org_employee', botId: 'lead-1' },
    detectedAt: NOW
  }
]

const SAMPLE_REPORT: PelagoRestartCheckReport = {
  checkedAt: NOW,
  status: 'issues',
  findings: SAMPLE_FINDINGS,
  allFindings: SAMPLE_FINDINGS,
  uncheckedParts: [
    { source: 'company_tools', reason: 'timeout' },
    { source: 'databases', reason: 'timeout', detail: 'agent-session-domain.db' }
  ],
  skippedDatabases: [
    { name: 'agent-session-domain.db', dbArea: 'session-journal', reason: 'timeout', elapsedMs: 2505 }
  ],
  counts: summarizePelagoRestartCheckCounts({ findings: SAMPLE_FINDINGS, allFindings: SAMPLE_FINDINGS })
}

function makeFakeRuntime(bots: readonly Bot[] = [CHIEF, LEAD, MEMBER]): OrcaRuntimeService {
  return {
    store: { getSettings: () => ({ uiLanguage: 'zh' }) },
    bots: {
      enabled: () => true,
      list: () => bots,
      assertEnabled: () => undefined
    },
    pelagoOrg: {
      listDepartments: async () => []
    },
    lookAround: {
      botOfLook: (sid: string) => (sid === 'look-chief' ? 'chief' : null),
      botOfTidyUp: (sid: string) => (sid === 'tidy-chief' ? 'chief' : null)
    }
  } as unknown as OrcaRuntimeService
}

let bench: EngineBench
let activeBot: Bot = CHIEF
let over: Partial<DirectToolDispatchContext> = {}

const hostRuntime = makeFakeRuntime()
const getCompanyCheckup = vi.fn(
  async (caller: { sessionId: string; initialBotId: string }, input?: { refresh?: boolean }) =>
    getCollabCompanyCheckup(hostRuntime, caller, input)
)

const context = (): DirectToolDispatchContext => {
  const ctx = bench.context()
  return {
    ...ctx,
    botId: activeBot.id,
    initialBotId: activeBot.id,
    ...over,
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test bridge only exposes used members.
    pelagoDirectCollab: { ...ctx.pelagoDirectCollab, getCompanyCheckup } as never
  }
}

vi.mock('./employee-tool-context', () => ({
  employeeOfSession: () => ({ bot: activeBot, isIsolatedStep: false }),
  employeeToolContext: async () => context()
}))

beforeEach(async () => {
  bench = await createEngineBench()
  activeBot = CHIEF
  over = {}
  getCompanyCheckup.mockClear()
  vi.spyOn(restartCheckHostApi, 'getPelagoRestartCheckReport').mockResolvedValue(SAMPLE_REPORT)
  vi.spyOn(botSessionTabsMod, 'botOfSession').mockImplementation((_bots, sid) => {
    if (sid === 'chat-1' || sid === 'sess-chief') {
      return activeBot
    }
    return null
  })
  vi.spyOn(botTurnForMod, 'botTurnFor').mockResolvedValue('owner')
  vi.spyOn(convOwnerMod, 'conversationActsForOwner').mockReturnValue(true)
})

afterEach(() => {
  vi.restoreAllMocks()
  bench.dispose()
})

async function invokeCheckup(
  agent: BotAgent,
  args: Record<string, unknown> = {}
): Promise<{ text: string; isError: boolean }> {
  if (agent === 'pelago-direct') {
    const outcome = await dispatchDirectToolCall(
      { callId: 'c-chk', name: 'company_checkup', argsJson: JSON.stringify(args) },
      context()
    )
    if (outcome.kind === 'interrupted' || outcome.part.kind !== 'tool_result') {
      throw new Error('no result')
    }
    return { text: outcome.part.text, isError: outcome.part.isError === true }
  }
  return runEmployeeTool(
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: mocked employeeToolContext reads none of it.
    { runtime: {}, collab: {}, readSessionActsForOwner: () => true, folderOf: async () => bench.home } as never,
    {
      bot: activeBot,
      sessionId: 'chat-1',
      permission: 'ask',
      tool: 'company_checkup',
      args,
      signal: new AbortController().signal
    }
  )
}

describe('company_checkup unified restart-check parity and Chief-only enforcement', () => {
  it.each(['balanced', 'autonomous', 'approval'] as const)(
    'returns the exact same restart-check report with unchecked parts across Pelago Direct, Antigravity, and Codex with zero approvals in %s mode',
    async (policy) => {
      bench.setPolicy(policy)
      const outputs = await Promise.all(ENGINES.map((agent) => invokeCheckup(agent)))
      expect(outputs.every((o) => !o.isError)).toBe(true)
      expect(outputs[0]!.text).toBe(outputs[1]!.text)
      expect(outputs[0]!.text).toBe(outputs[2]!.text)
      expect(outputs[0]!.text).toBe(formatRestartCheckupToolReport(SAMPLE_REPORT, 'zh'))
      expect(outputs[0]!.text).toContain('Antigravity')
      expect(outputs[0]!.text).toContain('影响 3 位员工')
      expect(outputs[0]!.text).toContain('没查成的项目')
      expect(outputs[0]!.text).toContain('共用外部工具')
      expect(outputs[0]!.text).toContain('对话记录')
      expect(bench.sheets).toEqual([])
    }
  )

  it('rejects ordinary employees and non-chief managers (lead with subordinates) across all engines', async () => {
    for (const nonChief of [MEMBER, LEAD]) {
      activeBot = nonChief
      for (const agent of ENGINES) {
        const out = await invokeCheckup(agent)
        expect(out.isError).toBe(true)
        expect(out.text).toContain('Only the Chief of Staff')
      }
    }
    expect(bench.sheets).toEqual([])
  })

  it('rejects paused Chief, tidy-up runs, and external triggers', async () => {
    const pausedChiefRuntime = makeFakeRuntime([{ ...CHIEF, paused: true }, MEMBER])
    await expect(
      getCollabCompanyCheckup(pausedChiefRuntime, { sessionId: 'sess-chief', initialBotId: 'chief' })
    ).rejects.toThrow(/Paused/i)

    await expect(
      getCollabCompanyCheckup(hostRuntime, { sessionId: 'tidy-chief', initialBotId: 'chief' })
    ).rejects.toThrow(/tidy-up/i)

    vi.spyOn(botTurnForMod, 'botTurnFor').mockResolvedValue('someone_else')
    await expect(
      getCollabCompanyCheckup(hostRuntime, { sessionId: 'chat-1', initialBotId: 'chief' })
    ).rejects.toThrow(/verified owner turn/i)
  })

  it('exposes company_checkup only to Chief in Pelago Direct selection and Antigravity/Codex tool entrance', async () => {
    const selectFor = (bot: Bot, hasSubordinates: boolean) =>
      selectDirectCollabToolsForSession({
        bot,
        isBotHomeSession: true,
        actsForOwner: true,
        hasCollabServices: true,
        policy: 'balanced',
        readOnlyMode: null,
        interactionMode: 'default',
        hasSubordinates
      }).map((t) => t.name)

    expect(selectFor(CHIEF, false)).toContain('company_checkup')
    expect(selectFor(LEAD, true)).not.toContain('company_checkup')
    expect(selectFor(MEMBER, true)).not.toContain('company_checkup')
    expect(selectFor(MEMBER, false)).not.toContain('company_checkup')

    const chiefEntrance = (
      await entranceToolsFor(
        hostRuntime,
        { bot: { ...CHIEF, agent: 'codex' }, isIsolatedStep: false } as never,
        'chat-1'
      )
    ).map((t) => t.name)
    const leadEntrance = (
      await entranceToolsFor(
        hostRuntime,
        { bot: { ...LEAD, agent: 'codex' }, isIsolatedStep: false } as never,
        'chat-1'
      )
    ).map((t) => t.name)
    expect(chiefEntrance).toContain('company_checkup')
    expect(leadEntrance).not.toContain('company_checkup')
  })

  it('allows Chief read-only look-around and recognizes pelago bot checkup CLI command', () => {
    expect(isEmployeeToolCommand('pelago bot checkup --json')).toBe(true)
    expect(isEmployeeToolCommand('pelago bot checkup --refresh --json')).toBe(true)
    expect(lookAroundCommandAllowed('pelago bot checkup --json')).toBe(true)
    expect(() =>
      assertLookAroundMayCall(
        hostRuntime,
        { method: PELAGO_EMPLOYEE_TOOL_RUN_METHOD },
        undefined,
        { tool: 'company_checkup', callerSessionId: 'look-chief' }
      )
    ).not.toThrow()
    expect(() =>
      assertLookAroundMayCall(
        hostRuntime,
        { method: PELAGO_EMPLOYEE_TOOL_RUN_METHOD },
        undefined,
        { tool: 'company_checkup', callerSessionId: 'tidy-chief' }
      )
    ).toThrow()
  })
})
