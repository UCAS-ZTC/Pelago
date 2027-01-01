// What `pelago bot tools` says of the tools of this computer, and what `connect` does for one of them.
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { formatBotTools } from '../../../../cli/bots/bot-tools'
import type { BotTools } from '../../../../shared/bot-tools'
import { toolReachEnglish, toolReachNextStep } from '../../../../shared/ztc-bots/pelago-tool-reach'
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
import { isWaitingForToolStart } from '../../../bots/pelago-company-tools/pelago-tool-start-waiting'
import type { OrcaRuntimeService } from '../../orca-runtime'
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
      expect(lineOf('later')).toMatch(/still starting; it cannot join the turn that runs now/)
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

  describe('one that is still starting', () => {
    const runs: { chatSessionId: string; status: string }[] = []
    const told: string[] = []
    let heard: () => void
    let message: Promise<void>
    beforeEach(() => {
      runs.length = 0
      told.length = 0
      message = new Promise((resolve) => (heard = resolve))
    })
    const ask = (agent: string, name: string) => {
      const bot = { ...bench.bot, agent } as typeof bench.bot
      const runtime = {
        bots: { list: () => [bot] },
        store: { getSettings: () => ({ uiLanguage: 'en' }) },
        listAutomationRuns: () => runs
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only these members are read.
      } as unknown as OrcaRuntimeService
      const send = async (_runtime: unknown, _bot: unknown, sessionId: string, text: string) => {
        // The end of a turn that comes now is still no result.
        expect(isWaitingForToolStart(sessionId)).toBe(true)
        told.push(text)
        heard()
        return { sessionId, delivered: true, fingerprint: '' }
      }
      return bringHostTool(bot, name, 'chat-1', { runtime, waitMs: 0, send: send as never })
    }
    /** It gets no further before the test lets it. */
    const held = (name: string, options: { endsWith?: string } = {}) => {
      const waitsFor = join(bench.dir, `go-${name}`)
      const { command, starts } = writeRunner(bench.dir, name, { waitsFor, ...options })
      return { server: { name, command, args: [name] }, starts, letGo: () => writeFileSync(waitsFor, '') }
    }

    it.each(['codex', 'antigravity'])('is not promised to the running turn on %s; the chat hears when it is there', async (agent) => {
      const late = held('late')
      await bench.list([late.server])
      for (const _again of [1, 2]) {
        const answer = await ask(agent, 'late')
        expect(answer?.brought).toMatchObject({ reach: { state: 'starting' }, isToldWhenReady: true })
      }
      expect(isWaitingForToolStart('chat-1')).toBe(true)
      expect(told).toEqual([])
      late.letGo()
      await message
      await vi.waitFor(() => expect(isWaitingForToolStart('chat-1')).toBe(false))
      expect(told).toEqual([expect.stringContaining('"late" is ready. Its tools are there from this turn on (mcp__late__<tool>)')])
      expect(late.starts()).toHaveLength(1)
    })

    it('that fails is told as well, so that the work goes on without it', async () => {
      const dead = held('dead', { endsWith: 'Error: no such package' })
      await bench.list([dead.server])
      await ask('codex', 'dead')
      dead.letGo()
      await message
      expect(told).toEqual([expect.stringMatching(/"dead" did not start: does not start: Error: no such package.*Finish the work without it/s)])
    })

    it('joins the running turn on Pelago Direct, and a scheduled run has no turn to come', async () => {
      const late = held('late')
      await bench.list([late.server])
      expect((await ask('pelago-direct', 'late'))?.brought.isToldWhenReady).toBeUndefined()
      runs.push({ chatSessionId: 'chat-1', status: 'dispatched' })
      const scheduled = await ask('codex', 'late')
      expect(scheduled?.brought.isToldWhenReady).toBeUndefined()
      expect(isWaitingForToolStart('chat-1')).toBe(false)
      expect(toolReachNextStep(scheduled!.brought.reach, { isOwnerTold: false })).toContain('Go on without it')
      late.letGo()
      await vi.waitFor(async () =>
        expect(await companyToolStates().reachOf([{ kind: 'tool_server', id: idOf('late') }])).toMatchObject([{ state: 'works' }])
      )
    })
  })

  it('says nothing about a tool nobody asked yet', () => {
    expect(toolReachEnglish(undefined)).toBe('not tried yet')
  })
})
