// The check-up report names every part it could not check and why, and the time by this computer's own clock. The real
// check runs; only what it asks outside the app (tools, database files) is answered here.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { makeTestBot } from '../bot.test-fixture'
import { collectCompanyToolFindings, type CompanyToolsCheckDeps } from './pelago-restart-check-company-tools'
import { restartCheckDismissedFilePath } from './pelago-restart-check-dismissals'
import { PelagoRestartCheckService, type PelagoRestartCheckDeps } from './pelago-restart-check-service'
import { formatRestartCheckupToolReport } from './pelago-restart-check-tool-format'

const CHECKED_AT = Date.UTC(2026, 11, 31, 18, 30)
const KEY = ['sk', 'proj', 'abcdefghijklmnop1234567890'].join('-')
let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'pelago-unchecked-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const bot = (id: string, name: string) => makeTestBot({ id, name, folderWorkspaceId: `fw-${id}`, agent: 'pelago-direct', hostId: 'local' })
const remoteTool = (id: string) => ({ id, extras: {}, server: { type: 'http', url: `https://${id}.example.com/mcp?key=${KEY}` } })

function service(tools: Partial<CompanyToolsCheckDeps>, overrides: Partial<PelagoRestartCheckDeps> = {}): PelagoRestartCheckService {
  const toolDeps: CompanyToolsCheckDeps = {
    listVaultEntries: async () => [],
    listHostMcpEntries: async () => [],
    readRecordedToolStates: async (refs) => refs.map(() => ({ state: 'works', problem: null, checkedAt: 1 })),
    checkHostRemoteMcpProblems: async () => ({}),
    listGoogleAccounts: async () => [],
    readBotTools: async () => [],
    checkBotRemoteProblems: async () => ({}),
    ...tools
  }
  return new PelagoRestartCheckService({
    dismissedFilePath: () => restartCheckDismissedFilePath(dir),
    listBots: () => [bot('ada', 'Ada'), bot('ben', 'Ben')],
    listDepartments: async () => [],
    listEventRules: async () => [],
    listAutomations: () => [],
    listPipelines: async () => [],
    listDelegations: async () => [],
    listPipelineRuns: async () => [],
    listPendingPipelineProposals: async () => [],
    getPipelineRun: async () => null,
    sessionExists: async () => true,
    isPipelineRunActive: () => false,
    discoverDatabases: async () => [],
    checkDatabase: async () => {
      throw new Error('no database')
    },
    runCompanyTools: ({ bots, signal, now, ...more }) =>
      collectCompanyToolFindings({ bots, now }, toolDeps, signal, ...Object.values(more)),
    notifyChanged: () => {},
    logWarn: () => {},
    now: () => CHECKED_AT,
    startupAt: 1,
    ...overrides
  })
}

const report = async (checked: PelagoRestartCheckService, locale: 'zh' | 'en' = 'zh') =>
  formatRestartCheckupToolReport(await checked.runCheck(), locale, 'Asia/Shanghai')

describe('the check-up report', () => {
  it('gives the time of this computer with its zone', async () => {
    expect(await report(service({}))).toContain('检查时间：2027-01-01 02:30 (UTC+08:00)')
  })

  it('says why a data file was not checked, and which one', async () => {
    const files = { 'pelago-org.sqlite': 'the bots DB worker timed out after 8000ms', 'bot-cards.sqlite': 'unable to open C:\\Users\\me\\secret' }
    const text = await report(
      service({}, {
        discoverDatabases: async () => [
          { path: '/x/a', name: 'pelago-org.sqlite', category: 'other' },
          { path: '/x/b', name: 'bot-cards.sqlite', category: 'cards' }
        ],
        checkDatabase: async ({ name }) => {
          throw new Error(files[name as keyof typeof files])
        }
      })
    )
    expect(text).toContain('- 本地数据文件：检查超时（pelago-org）')
    expect(text).toContain('- 首页卡片数据：读取失败（bot-cards）')
    expect(text).toContain('2 项没查成')
    expect(text).not.toContain('secret')
  })

  it('names the tools, or whose tools, with the reason, and no address or key', async () => {
    const text = await report(
      service({
        listHostMcpEntries: async () => [remoteTool('notes'), remoteTool('maps')] as never,
        checkHostRemoteMcpProblems: async () => ({
          notes: { kind: 'failed', detail: `connect https://notes.example.com ${KEY}` },
          maps: { kind: 'failed', why: 'timed_out' }
        }),
        listGoogleAccounts: async () => {
          throw new Error('locked')
        },
        readBotTools: async ({ id }) => {
          if (id === 'ben') {
            throw new Error(`/home/ben/${KEY}`)
          }
          return [{ name: 'jira', url: 'https://jira.example.com' }] as never
        },
        checkBotRemoteProblems: async () => ({ jira: { kind: 'failed' } })
      })
    )
    const lines = text.split('\n').filter((line) => line.startsWith('- '))
    expect(lines).toEqual([
      '- 外部工具「notes」：连接失败',
      '- 外部工具「maps」：检查超时',
      '- Google 账号：读取失败',
      '- 员工「Ada」的工具「jira」：连接失败',
      '- 员工「Ben」的工具：读取失败'
    ])
    expect(text).not.toMatch(/example\.com|sk-proj|\/home/)
  })

  it('names what the time ran out for', async () => {
    const text = await report(
      service(
        {
          readBotTools: async () => [{ name: 'jira', url: 'https://jira.example.com' }] as never,
          checkBotRemoteProblems: ({ id }) => (id === 'ada' ? Promise.resolve({}) : new Promise(() => {}))
        },
        { extraCategoryTimeoutMs: 50 }
      ),
      'en'
    )
    expect(text.split('\n').filter((line) => line.startsWith('- '))).toEqual(['- Tools of employee "Ben": the check timed out'])
  })
})
