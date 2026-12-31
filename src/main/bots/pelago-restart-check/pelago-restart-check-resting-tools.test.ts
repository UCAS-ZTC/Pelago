import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { readHostEntries } from '../../mcp-servers/mcp-host-list'
import { companyToolStates } from '../pelago-company-tools/pelago-company-tool-state'
import { tryCompanyTool } from '../pelago-company-tools/pelago-company-tool-try'
import {
  closedAddress,
  idOf,
  nextRound,
  openToolReachBench,
  type ToolReachBench
} from '../pelago-company-tools/pelago-tool-reach.test-fixture'
import { collectCompanyToolFindings } from './pelago-restart-check-company-tools'
import { formatRestartCheckFindingHost } from './pelago-restart-check-host-copy'

const DAY = 24 * 60 * 60_000
let bench: ToolReachBench
beforeEach(() => {
  nextRound()
  bench = openToolReachBench()
})
afterEach(() => {
  vi.useRealTimers()
  bench.close()
})

const check = () =>
  collectCompanyToolFindings(
    { bots: [], now: Date.now() },
    {
      listVaultEntries: async () => [],
      listHostMcpEntries: async () => (await readHostEntries(bench.listFolder)).entries,
      readRecordedToolStates: (refs) => companyToolStates().recordedStatusOf(refs),
      checkHostRemoteMcpProblems: async () => ({}),
      listGoogleAccounts: async () => [],
      readBotTools: async () => [],
      checkBotRemoteProblems: async () => ({})
    },
    new AbortController().signal
  )

it('lists a tool nobody reached or used for a week, always as the same item', async () => {
  const { url } = await closedAddress()
  await bench.list([{ name: 'bitbrowser', url, transport: 'http', allowPrivateNetwork: true }])
  const id = idOf('bitbrowser')
  await tryCompanyTool({ id, kind: 'tool_server' }, bench.context)
  // A program that is not open is nothing to repair.
  expect((await check()).findings).toEqual([])

  vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 7 * DAY + 60_000 })
  const [finding] = (await check()).findings
  expect(finding).toMatchObject({
    kind: 'company_tool_mcp_failed',
    subjectName: 'The bitbrowser',
    restsSince: expect.any(Number),
    actionTarget: { kind: 'company_tools', subTab: 'mcp', toolId: id }
  })
  expect(formatRestartCheckFindingHost(finding!, (text) => text ?? '', 'zh').problem).toBe('一周以来连不上，也没人用过；登录它，或者停用')

  await tryCompanyTool({ id, kind: 'tool_server' }, bench.context)
  vi.setSystemTime(Date.now() + 2 * DAY)
  expect((await check()).findings[0]?.fingerprint).toBe(finding!.fingerprint)
})
