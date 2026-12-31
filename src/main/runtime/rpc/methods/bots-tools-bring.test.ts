// What `pelago bot tools` says of the tools of this computer, and what `connect` does for one of them.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { formatBotTools } from '../../../../cli/bots/bot-tools'
import type { BotTools } from '../../../../shared/bot-tools'
import { toolReachEnglish } from '../../../../shared/ztc-bots/pelago-tool-reach'
import { setToolCallerDirectory } from '../../../mcp-servers/tool-caller-scope'
import { botToolRelay } from '../../../bots/tool-relay/bot-tool-relay'
import { companyToolStates } from '../../../bots/pelago-company-tools/pelago-company-tool-state'
import { forgetToolServerLooksForTests } from '../../../bots/pelago-company-tools/pelago-company-tool-watch'
import {
  closedAddress,
  idOf,
  nextRound,
  openToolReachBench,
  startHttpToolServer,
  writeRunner,
  type ToolReachBench
} from '../../../bots/pelago-company-tools/pelago-tool-reach.test-fixture'
import { forgetLateSignInAnswersForTests } from '../../../bots/tool-oauth/bot-tool-late-sign-in'
import { enrichZtcBotToolsList } from '../../../bots/ztc-shared/ztc-bot-tools-enrichment'
import { bringHostTool } from './bots-tools-bring'

const host = vi.hoisted(() => ({ store: null as unknown }))
vi.mock('../../../bots/pelago-vault/pelago-credential-vault-store', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  getHostPelagoCredentialVaultStore: () => host.store
}))

let bench: ToolReachBench
beforeEach(() => {
  nextRound()
  forgetToolServerLooksForTests()
  forgetLateSignInAnswersForTests()
  bench = openToolReachBench()
  host.store = bench.store
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: nobody asks for departments here.
  setToolCallerDirectory({ botById: () => bench.bot, listDepartments: async () => [] as never })
})
afterEach(() => {
  setToolCallerDirectory(null)
  botToolRelay.close()
  bench.close()
})

const empty: BotTools = { agent: 'codex', own: [], inherited: [] }

describe('the tools an employee has from this computer', () => {
  it('are listed with how each is doing and why, and the owner is asked for a sign-in', async () => {
    const works = await startHttpToolServer('look_up')
    const notion = await startHttpToolServer('read_page', { wantsSignIn: true })
    const secret = ['sk', 'fake', '9vQm2Lx7Rt4Bz8Kw'].join('-')
    const broken = writeRunner(bench.dir, 'nothing', { endsWith: `Error: bad key ${secret}` })
    await bench.keep(secret)
    try {
      const at = (name: string, url: string) => ({ name, url, transport: 'http' as const, allowPrivateNetwork: true })
      await bench.list([
        at('works', works.url),
        at('notion', notion.url),
        at('bitbrowser', (await closedAddress()).url),
        { name: 'broken', command: broken.command, args: ['shadcn'] },
        { name: 'later', command: broken.command, args: ['other'] }
      ])
      const brought = await Promise.all(
        ['works', 'The notion', 'bitbrowser', 'broken'].map((name) => bringHostTool(bench.bot, name, 'chat-1'))
      )
      expect(brought.map((answer) => [answer?.brought.reach.state, answer?.brought.reach.problem, answer?.brought.told])).toEqual([
        ['works', undefined, false],
        ['fails', 'sign_in_needed', true],
        ['fails', 'not_running', true],
        ['fails', 'does_not_start', true]
      ])
      companyToolStates().setStarting({ kind: 'tool_server', id: idOf('later') }, true)
      const text = formatBotTools(await enrichZtcBotToolsList(bench.bot, empty))
      const lineOf = (name: string) => text.split('\n').find((line) => line.trim().startsWith(`${name} `))
      expect(lineOf('works')).toMatch(/\(works\)$/)
      expect(lineOf('notion')).toMatch(/\(needs a sign-in by the owner \(checked .+Z\)\)$/)
      expect(lineOf('bitbrowser')).toMatch(/not open on this computer: .*ECONNREFUSED/)
      expect(lineOf('broken')).toMatch(/does not start: Error: bad key/)
      expect(text).not.toContain(secret)
      expect(lineOf('later')).toMatch(/still starting, joins by itself/)
      companyToolStates().setStarting({ kind: 'tool_server', id: idOf('later') }, false)
      expect(await bringHostTool(bench.bot, 'nobody', 'chat-1')).toBeNull()
    } finally {
      await Promise.all([works.stop(), notion.stop()])
    }
  })

  it('tries it again at once when the owner has just opened the program', async () => {
    const closed = await closedAddress()
    const url = closed.url
    await bench.list([{ name: 'bitbrowser', url, transport: 'http' as const, allowPrivateNetwork: true }])
    expect((await bringHostTool(bench.bot, 'bitbrowser', undefined))?.brought.reach.state).toBe('fails')
    const opened = await startHttpToolServer('open_window', { port: closed.port })
    try {
      expect((await bringHostTool(bench.bot, 'bitbrowser', undefined))?.brought.reach.state).toBe('works')
    } finally {
      await opened.stop()
    }
  })

  it('says nothing about a tool nobody asked yet', () => {
    expect(toolReachEnglish(undefined)).toBe('not tried yet')
  })
})
