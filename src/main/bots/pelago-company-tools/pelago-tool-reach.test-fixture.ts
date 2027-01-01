// Real small tool servers for tests: one that wants a sign-in, one that nobody opened, one that takes its time to
// start, one that ends at once and one that works. And the app's folders, so that every store is the real one.
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { setAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import type { Bot } from '../../../shared/bot-types'
import type { BotToolServer } from '../../../shared/bot-tools'
import { mcpHostListFolder } from '../../mcp-servers/mcp-host-list-folder'
import { commitBotToolOAuth } from '../bot-tool-credentials'
import { changeBotToolEntries, readBotToolServers } from '../bot-tools-file'
import { openCompanyToolBench } from './pelago-company-tool.test-fixture'

const TOKEN = ['token', 'of', 'the', 'owner'].join('-')

type Rpc = { id?: number; method: string; params?: { protocolVersion?: string } }

const answerOf = ({ id, method, params }: Rpc, tool: string): unknown => ({
  jsonrpc: '2.0',
  id,
  result:
    method === 'initialize'
      ? { protocolVersion: params?.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: tool, version: '1' } }
      : method === 'tools/list'
        ? { tools: [{ name: tool, description: `Does ${tool}.`, inputSchema: { type: 'object' } }] }
        : { content: [{ type: 'text', text: `${tool} done` }] }
})

async function bodyOf(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = []
  for await (const chunk of req) {
    chunks.push(Buffer.from(chunk))
  }
  return Buffer.concat(chunks).toString('utf8')
}

const json = (res: ServerResponse, status: number, value: unknown, headers: Record<string, string> = {}): void => {
  res.writeHead(status, { 'content-type': 'application/json', ...headers })
  res.end(JSON.stringify(value))
}

/** An MCP server at an address. With `wantsSignIn` it answers 401 and names itself as the place to sign in; with
 *  `refuses` it answers 401 and nothing else, as for a wrong key; with `isSilent` it never answers. */
export async function startHttpToolServer(
  tool: string,
  { wantsSignIn = false, refuses = false, isSilent = false, port = 0 } = {}
) {
  let base = ''
  let calls = 0
  const server = createServer((req, res) => {
    void bodyOf(req).then((body) => {
      const path = (req.url ?? '').split('?')[0]
      if (isSilent) {
        return
      }
      if (refuses) {
        json(res, 401, { error: 'unauthorized' })
        return
      }
      if (wantsSignIn && path === '/.well-known/oauth-protected-resource/mcp') {
        json(res, 200, { resource: `${base}/mcp`, authorization_servers: [base] })
      } else if (wantsSignIn && path === '/.well-known/oauth-authorization-server') {
        json(res, 200, {
          issuer: base,
          authorization_endpoint: `${base}/authorize`,
          token_endpoint: `${base}/token`,
          registration_endpoint: `${base}/register`,
          response_types_supported: ['code'],
          code_challenge_methods_supported: ['S256']
        })
      } else if (path !== '/mcp' || req.method !== 'POST') {
        json(res, req.method === 'GET' ? 405 : 404, {})
      } else {
        calls += 1
        if (wantsSignIn && req.headers.authorization !== `Bearer ${TOKEN}`) {
          json(res, 401, { error: 'unauthorized' }, {
            'www-authenticate': `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource/mcp"`
          })
          return
        }
        const message = JSON.parse(body) as Rpc
        if (message.id === undefined) {
          res.writeHead(202).end()
        } else {
          json(res, 200, answerOf(message, tool))
        }
      }
    })
  })
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  return {
    url: `${base}/mcp`,
    port: (server.address() as AddressInfo).port,
    calls: () => calls,
    stop: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
      })
  }
}

/** An address of this computer where nothing listens. */
export async function closedAddress(): Promise<{ url: string; port: number }> {
  const { url, port, stop } = await startHttpToolServer('gone')
  await stop()
  return { url, port }
}

/** A command named `npx`, as a package runner is, that starts after `delayMs`, or once the file `waitsFor` is there, and
 *  writes a line for each start. With `endsWith` it says that and ends, `endsAfterMs` later. `script` is the same program for `node`. */
export function writeRunner(dir: string, tool: string, { delayMs = 0, endsWith = '', endsAfterMs = 0, waitsFor = '' } = {}) {
  const folder = join(dir, `runner-${tool}`)
  mkdirSync(folder, { recursive: true })
  const log = join(folder, 'starts.txt')
  writeFileSync(log, '')
  const script = join(folder, 'server.cjs')
  writeFileSync(
    script,
    `require('node:fs').appendFileSync(${JSON.stringify(log)}, process.cwd() + '\\n')
const whenItMay = (work) => {
  const look = () => (!${JSON.stringify(waitsFor)} || require('node:fs').existsSync(${JSON.stringify(waitsFor)}) ? work() : setTimeout(look, 20))
  look()
}
if (${JSON.stringify(endsWith)}) whenItMay(() => {
  const end = () => { console.error(${JSON.stringify(endsWith)}); process.exit(1) }
  void (${endsAfterMs} > 0 ? setTimeout(end, ${endsAfterMs}) : end())
})
const answer = ${answerOf.toString()}
whenItMay(() => setTimeout(() => {
  require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
    const message = JSON.parse(line)
    if (message.id !== undefined) process.stdout.write(JSON.stringify(answer(message, ${JSON.stringify(tool)})) + '\\n')
  })
}, ${delayMs}))
`
  )
  const command = join(folder, process.platform === 'win32' ? 'npx.cmd' : 'npx')
  writeFileSync(
    command,
    process.platform === 'win32'
      ? `@"${process.execPath}" "${script}" %*\r\n`
      : `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`
  )
  chmodSync(command, 0o755)
  const starts = (): string[] => readFileSync(log, 'utf8').split('\n').filter(Boolean)
  return { command, script, starts, plain: { command: process.execPath, args: [script] } }
}

/** One call of a tool, as the program of another engine makes it. */
export async function callToolOverHttp(url: string, headers: Record<string, string>, tool: string): Promise<string> {
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js')
  const { StreamableHTTPClientTransport } = await import('@modelcontextprotocol/sdk/client/streamableHttp.js')
  const client = new Client({ name: 'agent', version: '1' }, { capabilities: {} })
  await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers } }))
  try {
    return JSON.stringify(await client.callTool({ name: tool, arguments: {} }))
  } finally {
    await client.close()
  }
}

export type ToolReachBench = ReturnType<typeof openToolReachBench>

/** The bench of the company tools, with the app's own folders beside it. */
export function openToolReachBench() {
  const bench = openCompanyToolBench()
  const userData = join(bench.dir, 'user-data')
  mkdirSync(userData, { recursive: true })
  setAppEnvironment({
    getPath: (name) => (name === 'home' ? homedir() : name === 'temp' ? tmpdir() : userData),
    getAppPath: () => process.cwd(),
    getVersion: () => '0.0.0-test',
    isPackaged: () => false,
    onWillQuit: () => {},
    exit: () => {},
    getAppMetrics: () => []
  })
  const listFolder = mcpHostListFolder()
  const botFolder = join(bench.dir, 'nora')
  mkdirSync(botFolder, { recursive: true })
  const bot = { id: 'bot-1', name: 'Nora', agent: 'pelago-direct', paused: false, folder: botFolder, hostMcpServers: true }
  return {
    ...bench,
    listFolder,
    context: { ...bench.context, listFolder },
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only these members are read.
    bot: bot as unknown as Bot,
    /** Servers in this computer's list, as an earlier version saved them: nothing was asked of their addresses. */
    list: (servers: readonly BotToolServer[]): Promise<void> =>
      changeBotToolEntries(listFolder, () =>
        servers.map((server) => ({ server, extras: { id: idOf(server.name), title: `The ${server.name}` } }))
      ),
    listed: (): Promise<BotToolServer[]> => readBotToolServers(listFolder),
    /** What the owner's sign-in in the browser leaves behind. */
    signIn: async (name: string): Promise<void> => {
      const server = (await readBotToolServers(listFolder)).find((entry) => entry.name === name)
      const credential = server && 'url' in server ? server.credential : undefined
      commitBotToolOAuth(listFolder, credential ?? '', (current) =>
        current && {
          url: current.url,
          grant: current.grant + 1,
          record: { ...current.record, tokens: { access_token: TOKEN, token_type: 'Bearer', refresh_token: 'r' }, obtainedAt: Date.now() }
        }
      )
    }
  }
}

/** Each test gets ids of its own: what is kept of a tool outlives the test. */
let round = 0
export const nextRound = (): void => void (round += 1)
export const idOf = (name: string): string => `tool-${round}-${name}`
