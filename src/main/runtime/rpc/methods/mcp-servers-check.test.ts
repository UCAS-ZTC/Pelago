// "Check connection" on the page of a connected tool. A tool counts as connected only after it answered: the page once
// said so of a program that had ended at once. The list, the servers and what is kept of them are real.
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { BotToolProblem, BotToolServer } from '../../../../shared/bot-tools'
import { botToolRelay } from '../../../bots/tool-relay/bot-tool-relay'
import { forgetLateSignInAnswersForTests } from '../../../bots/tool-oauth/bot-tool-late-sign-in'
import { companyToolStates } from '../../../bots/pelago-company-tools/pelago-company-tool-state'
import {
  closedAddress,
  idOf,
  nextRound,
  openToolReachBench,
  startHttpToolServer,
  writeRunner,
  type ToolReachBench
} from '../../../bots/pelago-company-tools/pelago-tool-reach.test-fixture'
import { setMcpServerSharedProcess } from '../../../mcp-servers/mcp-host-list'
import { PelagoDirectMcpBridge } from '../../../pelago-direct/pelago-direct-mcp-bridge'
import type { RpcContext } from '../core'
import { MCP_SERVER_METHODS } from './mcp-servers'

const host = vi.hoisted(() => ({ store: null as unknown }))
vi.mock('../../../bots/pelago-vault/pelago-credential-vault-store', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  getHostPelagoCredentialVaultStore: () => host.store
}))

let bench: ToolReachBench
let stops: (() => Promise<void>)[] = []
beforeEach(() => {
  nextRound()
  forgetLateSignInAnswersForTests()
  bench = openToolReachBench()
  host.store = bench.store
})
afterEach(async () => {
  await Promise.all(stops.map((stop) => stop()))
  stops = []
  botToolRelay.close()
  bench.close()
})

type Answer = { problems: Record<string, BotToolProblem>; answered?: string[] }

/** As the window calls it, on a computer without Claude Code or Codex. */
async function check(params: Record<string, unknown>): Promise<Answer> {
  const runtime = { notifyMcpServersChanged: () => {} }
  const context = { runtime, caller: { kind: 'desktop' }, signal: new AbortController().signal } as unknown as RpcContext
  const method = MCP_SERVER_METHODS.find(({ name }) => name === 'mcpServers.problems')!
  return (await method.handler(params as never, context)) as Answer
}

const serve = async (...args: Parameters<typeof startHttpToolServer>): Promise<string> => {
  const server = await startHttpToolServer(...args)
  stops.push(server.stop)
  return server.url
}
const at = (name: string, url: string, over: object = {}): BotToolServer => ({
  name, url, transport: 'http', allowPrivateNetwork: true, ...over
})

it('says of each tool what its server really did', async () => {
  const program = (tool: string, options?: Parameters<typeof writeRunner>[2]) => writeRunner(bench.dir, tool, options).plain
  await bench.list([
    { name: 'works', ...program('look_up') },
    { name: 'ends', ...program('nothing', { endsWith: "Error: Cannot find the settings file 'components.json'" }) },
    { name: 'wrong-command', command: 'no-such-tool-server-98765', args: ['serve'] },
    { name: 'no-key', command: process.execPath, args: ['x.cjs', '--key', '${vault:v_nobody}'] },
    at('answers', await serve('read_page')),
    at('closed', (await closedAddress()).url),
    at('silent', await serve('read_page', { isSilent: true })),
    at('refuses', await serve('read_page', { refuses: true })),
    at('signs-in', await serve('read_page', { wantsSignIn: true })),
    at('blocked', await serve('read_page'), { allowPrivateNetwork: false })
  ])
  const names = (await bench.listed()).map(({ name }) => name)
  const { problems, answered } = await check({ ids: names.map(idOf), ask: true })
  const said = Object.fromEntries(names.map((name) => [name, problems[idOf(name)]]))
  expect(said).toEqual({
    works: undefined,
    ends: { kind: 'failed', why: 'does_not_start', detail: "Error: Cannot find the settings file 'components.json'" },
    'wrong-command': { kind: 'failed', why: 'program_missing', detail: 'no-such-tool-server-98765' },
    'no-key': { kind: 'failed', why: 'secret_missing' },
    answers: undefined,
    closed: expect.objectContaining({ kind: 'failed', why: 'not_running' }),
    silent: { kind: 'failed', why: 'timed_out' },
    refuses: expect.objectContaining({ kind: 'failed', why: 'secret_missing' }),
    'signs-in': { kind: 'sign-in', why: 'sign_in_needed' },
    blocked: { kind: 'failed', why: 'network_blocked' }
  })
  expect(answered).toEqual([idOf('answers'), idOf('works')])
  // The table of the company tools reads the same.
  const [row] = await companyToolStates().statusOf([{ kind: 'tool_server', id: idOf('ends') }])
  expect(row).toMatchObject({ state: 'fails', problem: 'does_not_start', detail: said.ends!.detail })
}, 60_000)

it('a program Pelago runs once for all says why it ended, without the values it was given', async () => {
  const secret = ['pw', 'fake', '8kQm2Lx7Rt'].join('-')
  const ends = writeRunner(bench.dir, 'nothing', { endsWith: `Error: ${secret} is no licence` })
  await bench.list([{ name: 'ends', ...ends.plain, env: { LICENCE: secret } }])
  await setMcpServerSharedProcess(idOf('ends'), true)
  const bridge = new PelagoDirectMcpBridge({ initialBotId: bench.bot.id, tellChat: async () => {} })
  await bridge.prepareForTurn({
    sessionId: 'chat-1', bot: bench.bot, readBot: () => bench.bot, actsForOwner: true, worktreeId: null, readOnlyMode: null
  })
  await bridge.close()
  const { problems } = await check({})
  expect(problems[idOf('ends')]).toEqual({ kind: 'failed', why: 'does_not_start', detail: 'Error: *** is no licence' })
})

it('the list asks the addresses, starts no program, and repeats what is known of those', async () => {
  const known = writeRunner(bench.dir, 'nothing', { endsWith: 'Error: no licence' })
  const untried = writeRunner(bench.dir, 'look_up')
  await bench.list([
    { name: 'known', ...known.plain },
    { name: 'untried', ...untried.plain },
    at('closed', (await closedAddress()).url)
  ])
  await check({ ids: [idOf('known')], ask: true })
  const { problems, answered } = await check({})
  expect(problems).toMatchObject({
    [idOf('known')]: { kind: 'failed', why: 'does_not_start', detail: 'Error: no licence' },
    [idOf('closed')]: { kind: 'failed', why: 'not_running' }
  })
  // Nobody asked it: neither a problem nor an answer.
  expect(problems).not.toHaveProperty(idOf('untried'))
  expect(answered).toEqual([])
  expect([known.starts().length, untried.starts().length]).toEqual([1, 0])
}, 30_000)

it('the check-up after a start asks the addresses only', async () => {
  const known = writeRunner(bench.dir, 'nothing', { endsWith: 'Error: no licence' })
  await bench.list([{ name: 'known', ...known.plain }, at('closed', (await closedAddress()).url), at('open', await serve('look_up'))])
  const { problems, answered } = await check({ scope: 'remote' })
  expect(Object.keys(problems)).toEqual([idOf('closed')])
  expect(answered).toEqual([idOf('open')])
  expect(known.starts()).toEqual([])
}, 30_000)
