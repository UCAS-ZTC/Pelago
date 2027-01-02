// The host behind the page in its tests: the real calls over a real vault file and a real list file in a folder of
// their own, and a server of tools that really answers.
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { homedir, tmpdir } from 'node:os'
import { openCompanyToolBench, departments, bots } from '../../../../main/bots/pelago-company-tools/pelago-company-tool.test-fixture'
import { inProcessPelagoOrg } from '../../../../main/bots/pelago-org/pelago-org-ops'
import { PelagoOrgStore } from '../../../../main/bots/pelago-org/pelago-org-store'
import { MCP_SERVER_METHODS } from '../../../../main/runtime/rpc/methods/mcp-servers'
import { MCP_SERVER_SIGN_IN_METHODS } from '../../../../main/runtime/rpc/methods/mcp-servers-sign-in'
import { PELAGO_COMPANY_TOOL_METHODS } from '../../../../main/runtime/rpc/methods/pelago-company-tool-methods'
import { PELAGO_CREDENTIAL_VAULT_METHODS } from '../../../../main/runtime/rpc/methods/pelago-credential-vault-methods'
import { PELAGO_STANDING_PERMISSION_METHODS } from '../../../../main/runtime/rpc/methods/pelago-standing-permission-methods'
import { setAppEnvironment } from '../../../../shared/app-lifecycle/app-environment'
import type { Bot } from '../../../../shared/bot-types'
import { emitBotsChangedWindowEvent } from '@/lib/bots-changed-window-event'
import { RuntimeRpcCallError } from '@/runtime/rpc/calls/runtime-rpc-result'
import { emitMcpServersChangedWindowEvent } from '@/lib/mcp-servers-changed-window-event'

type Params = Record<string, unknown>
type Method = { name: string; params: { parse: (params: unknown) => unknown } | null; handler: (params: never, context: never) => unknown }

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: every entry is a method of the host; only these members are used.
const METHODS: ReadonlyMap<string, Method> = new Map(
  [
    ...PELAGO_COMPANY_TOOL_METHODS,
    ...PELAGO_CREDENTIAL_VAULT_METHODS,
    ...PELAGO_STANDING_PERMISSION_METHODS,
    ...MCP_SERVER_METHODS,
    ...MCP_SERVER_SIGN_IN_METHODS
  ].map((method) => [method.name, method as unknown as Method])
)

export const EMPLOYEES: readonly Bot[] = bots.map((bot, index) => ({
  ...bot,
  hostId: 'local' as const,
  org: { ...bot.org, role: index === 0 ? 'chief' : 'member' }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: what the page reads of an employee.
})) as unknown as Bot[]
export { departments }

export type ToolsHost = Awaited<ReturnType<typeof openToolsHost>>

export async function openToolsHost() {
  const bench = openCompanyToolBench()
  const org = PelagoOrgStore.open(':memory:')
  setAppEnvironment({
    getPath: (name) => (name === 'home' ? homedir() : name === 'temp' ? tmpdir() : bench.dir),
    getAppPath: () => process.cwd(),
    getVersion: () => '0.0.0-test',
    isPackaged: () => false,
    onWillQuit: () => {},
    exit: () => {},
    getAppMetrics: () => []
  })
  const service: Server = createServer((req, res) => {
    let body = ''
    req.on('data', (chunk) => (body += chunk))
    req.on('end', () => {
      const { id, method, params } = JSON.parse(body || '{}')
      if (id === undefined) {
        res.writeHead(req.method === 'POST' ? 202 : 404).end()
        return
      }
      const result =
        method === 'initialize'
          ? { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'x', version: '1' } }
          : { tools: ['find_order', 'add_note'].map((name) => ({ name, inputSchema: { type: 'object' } })) }
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id, result }))
    })
  })
  await new Promise<void>((resolve) => service.listen(0, '127.0.0.1', resolve))
  const calls: { method: string; params: Params }[] = []
  /** Answers of what lies outside of the host: the browser, other programs, another computer. */
  const outside = new Map<string, (params: Params) => unknown>([
    ['mcpServers.discover', () => ({ servers: [] })],
    ['mcpServers.sessions.stale', () => ({ count: 0, restartable: 0, busy: 0 })]
  ])
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the calls read only these members.
  const runtime = {
    bots: { list: () => EMPLOYEES, enabled: () => true },
    pelagoOrg: { ...inProcessPelagoOrg(() => org), listDepartments: async () => departments },
    notifyBotsChanged: (change: { kinds: ['settings'] }) => emitBotsChangedWindowEvent('local', change),
    notifyMcpServersChanged: () => emitMcpServersChangedWindowEvent('local'),
    store: { getSettings: () => ({ uiLanguage: 'en' }) }
  }
  return {
    bench,
    org,
    calls,
    outside,
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a listening TCP server has one.
    address: `http://127.0.0.1:${(service.address() as AddressInfo).port}/mcp`,
    sent: (method: string): Params[] => calls.filter((call) => call.method === method).map(({ params }) => params),
    answer: async (method: string, params: Params = {}): Promise<unknown> => {
      calls.push({ method, params })
      const elsewhere = outside.get(method)
      if (elsewhere) {
        return elsewhere(params)
      }
      const known = METHODS.get(method)
      if (!known) {
        throw new Error(`No such call in this test: ${method}`)
      }
      const context = { runtime, caller: { kind: 'desktop', windowId: 1 }, signal: new AbortController().signal }
      // The window gets a copy, never an object of the host.
      try {
        return structuredClone(await known.handler((known.params?.parse(params) ?? params) as never, context as never))
      } catch (error) {
        const code = error instanceof Error && 'code' in error ? String(error.code) : 'runtime_error'
        throw new RuntimeRpcCallError({ ok: false, id: 'x', error: { code, message: error instanceof Error ? error.message : '' } } as never)
      }
    },
    close: async () => {
      org.dispose()
      service.closeAllConnections()
      await new Promise((resolve) => service.close(resolve))
      bench.close()
    }
  }
}
