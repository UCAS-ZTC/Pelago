// The owner's table: every kind of tool in one list, those that wait for a yes too, and a state that follows real use.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PelagoCredentialVaultStore } from '../pelago-vault/pelago-credential-vault-store'

const host = vi.hoisted(() => ({ store: null as unknown, listFolder: '', userData: '' }))
vi.mock('../pelago-vault/pelago-credential-vault-store', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: set before each test.
  getHostPelagoCredentialVaultStore: () => host.store as PelagoCredentialVaultStore,
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: set before each test.
  collectAllPelagoCredentialVaultSecrets: () => (host.store as PelagoCredentialVaultStore).listAllSecretValues()
}))
vi.mock('../../mcp-servers/mcp-host-list-folder', () => ({ mcpHostListFolder: () => host.listFolder }))
vi.mock('../../orca-profiles/profile-storage-paths', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  getProfileUserDataPath: () => host.userData
}))

import type { PelagoCompanyToolRow } from '../../../shared/ztc-bots/pelago-company-tool'
import { changeHostEntries, readHostEntries } from '../../mcp-servers/mcp-host-list'
import { setToolCallerDirectory } from '../../mcp-servers/tool-caller-scope'
import { execDirectVaultHttpRequest, execDirectVaultListCredentials } from '../../pelago-direct/pelago-direct-vault-executor'
import { inProcessPelagoOrg } from '../pelago-org/pelago-org-ops'
import { PelagoOrgStore } from '../pelago-org/pelago-org-store'
import { listCompanyTools } from './pelago-company-tool-list'
import { removeToolServer } from './pelago-company-tool-rollback'
import { storeCompanyTool } from './pelago-company-tool-save'
import { CompanyToolStates, companyToolStates, noteToolResult } from './pelago-company-tool-state'
import { tryCompanyTool } from './pelago-company-tool-try'
import { watchRelayed } from './pelago-company-tool-use'
import { forgetToolServerLooksForTests, lookAtToolServers, noteEngineToolCall, noteServerNotStarted } from './pelago-company-tool-watch'
import {
  bots,
  computerDraft,
  departments,
  fakeKey,
  openCompanyToolBench,
  toolServerDraft,
  webDraft,
  writeToolServer,
  type CompanyToolBench
} from './pelago-company-tool.test-fixture'

let bench: CompanyToolBench
let org: PelagoOrgStore
const runtime = () =>
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the list reads only these members.
  ({
    bots: { list: () => bots },
    pelagoOrg: { ...inProcessPelagoOrg(() => org), listDepartments: async () => departments }
  }) as never
const table = (): Promise<PelagoCompanyToolRow[]> => listCompanyTools(runtime(), bench.context)
const rowOf = async (name: string) => (await table()).find((row) => row.name === name)!

beforeEach(() => {
  bench = openCompanyToolBench()
  host.store = bench.store
  host.listFolder = bench.listFolder
  host.userData = bench.dir
  org = PelagoOrgStore.open(':memory:')
  setToolCallerDirectory({
    botById: (id) => bots.find((bot) => bot.id === id),
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only these members are read.
    listDepartments: async () => departments as never
  })
})
afterEach(async () => {
  await companyToolStates().flush().catch(() => undefined)
  setToolCallerDirectory(null)
  org.dispose()
  bench.close()
})

const askFor = (draft: unknown, over = {}) =>
  org.createProposal({
    actorBotId: 'bot-1',
    actorBotName: 'Nora',
    action: 'company_tool.save',
    targetId: 'x',
    summary: 'x',
    payloadJson: JSON.stringify({
      kind: 'company_tool', draft, forWhomNames: [], secretGoesTo: null, unknownHost: false, command: null, changes: null, sessionId: 'c', ...over
    })
  }).proposalId

describe('the table', () => {
  it('holds all three kinds, those from before too, and no mere login', async () => {
    const secrets = [fakeKey(), fakeKey(), fakeKey(), fakeKey()]
    const [password, key, toolKey, oldKey] = secrets
    await storeCompanyTool(computerDraft({ secretRef: await bench.keep(password!, [], 'password'), forWhom: { who: 'departments', departmentIds: ['dept-a'] } }), bench.context)
    await storeCompanyTool(webDraft({ secretRef: await bench.keep(key!), withoutAsking: false, forWhom: { who: 'employees', employeeIds: ['bot-2'] } }), bench.context)
    await storeCompanyTool(toolServerDraft({ by: 'command', command: process.execPath, args: [writeToolServer(bench.dir), '--api-key', await bench.keep(toolKey!)] }), bench.context)
    await bench.store.upsertEntry({ label: 'Bank login', category: 'other', serviceName: 'Bank', secretValue: fakeKey() })
    await changeHostEntries(bench.listFolder, (entries) => [
      ...entries,
      { id: 'from-before', server: { name: 'old', url: `https://old.example.com/mcp?api_key=${oldKey}&region=eu` }, extras: { id: 'from-before' } }
    ])
    const rows = await table()
    expect(rows.map(({ name, kind, where, forWhom, asksFirst, state }) => ({ name, kind, where, forWhom, asksFirst, state }))).toEqual([
      { name: 'Build server', kind: 'computer', where: 'root@203.0.113.7:22022', forWhom: { who: 'departments', ids: ['dept-a'], names: ['Research'] }, asksFirst: false, state: 'not_tried' },
      { name: 'Charts', kind: 'tool_server', where: expect.stringMatching(/--api-key \$\{vault:v_\w+\}$/), forWhom: { who: 'everyone' }, asksFirst: true, state: 'not_tried' },
      { name: 'Exa search', kind: 'web_service', where: 'https://api.exa.ai/search', forWhom: { who: 'employees', ids: ['bot-2'], names: ['Emil'] }, asksFirst: true, state: 'not_tried' },
      { name: 'old', kind: 'tool_server', where: 'https://old.example.com/mcp?api_key=[redacted]&region=eu', forWhom: { who: 'everyone' }, asksFirst: true, state: 'not_tried' }
    ])
    for (const secret of secrets) {
      expect(JSON.stringify(rows)).not.toContain(secret)
    }
  })

  it('shows what waits for the owner at once, and nothing of what was refused', async () => {
    const waiting = askFor(computerDraft({ secretRef: 'k3f9a2b7' }))
    const refused = askFor(webDraft({ secretRef: 'k3f9a2b8' }))
    org.decideProposal(refused, 'rejected', null)
    expect(await table()).toEqual([
      expect.objectContaining({
        id: waiting, proposalId: waiting, state: 'waiting_for_owner', name: 'Build server', where: 'root@203.0.113.7:22022',
        addedBy: { botId: 'bot-1', name: 'Nora' }, asksFirst: false, checkedAt: null, recentUses: 0
      })
    ])
    org.decideProposal(waiting, 'rejected', null)
    expect(await table()).toEqual([])
  })

  it('says so when a password is missing or a server is switched off', async () => {
    await bench.store.upsertEntry({ label: 'Keyless', category: 'dev_service', serviceName: 'x', visibility: 'all_bots', proxy: { enabled: true, allowedHosts: ['a.example.com'] } })
    const { MCP_SERVER_AGENTS } = await import('../../../shared/mcp-servers/mcp-servers')
    await changeHostEntries(bench.listFolder, () => [
      { id: 'switched-off', server: { name: 'quiet', url: 'https://q.example.com' }, extras: { id: 'switched-off', agentsOff: [...MCP_SERVER_AGENTS] } }
    ])
    expect(await rowOf('Keyless')).toMatchObject({ state: 'fails', problem: 'secret_missing' })
    expect(await rowOf('quiet')).toMatchObject({ state: 'off', problem: null })
  })
})

describe('the state', () => {
  const saveExa = async (key = fakeKey()) =>
    storeCompanyTool(webDraft({ secretRef: await bench.keep(key), withoutAsking: true }), bench.context)
  const call = (id: string, answer: () => Promise<unknown>) =>
    execDirectVaultHttpRequest(
      { credential_ref: id, url: 'https://api.exa.ai/search', method: 'POST', body: '{"query":"x"}' },
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the call reads only these members.
      { resolveCallerVaultScope: async () => ({ botId: 'bot-1', departmentIds: [] }), signal: new AbortController().signal } as never,
      [],
      { transportOptions: { resolveDns: async () => [{ address: '93.184.216.34', family: 4 }], customTransport: answer } as never }
    )
  const status = (code: number) => async () => new Response('{}', { status: code, headers: { 'content-type': 'application/json' } })

  it('follows real use: a refused key, an unreachable website, and back', async () => {
    const key = fakeKey()
    const { id } = await saveExa(key)
    await call(id, status(401))
    expect(await rowOf('Exa search')).toMatchObject({
      state: 'fails', problem: 'secret_refused', lastUse: { employee: 'Nora', ok: false }, recentUses: 1, checkedAt: expect.any(Number)
    })
    await call(id, async () => {
      throw Object.assign(new Error(`getaddrinfo ENOTFOUND while sending ${key}`), { code: 'ENOTFOUND' })
    })
    const failed = await rowOf('Exa search')
    expect(failed).toMatchObject({ state: 'fails', problem: 'unreachable', recentUses: 2 })
    expect(JSON.stringify(failed)).not.toContain(key)
    await call(id, status(422))
    expect(await rowOf('Exa search')).toMatchObject({ state: 'works', problem: null, lastUse: { ok: true }, recentUses: 3 })
  })

  it('is trying while it is tried, then what came of it', async () => {
    const saved = await saveExa()
    let answer = (_status: number): void => {}
    const trying = tryCompanyTool(saved, bench.context, {
      callService: () => new Promise((resolve) => (answer = (code) => resolve({ ok: false, status: code, latencyMs: 1 })))
    })
    await vi.waitFor(async () => expect((await rowOf('Exa search')).state).toBe('trying'))
    await vi.waitFor(() => {
      answer(503)
    })
    await trying
    expect(await rowOf('Exa search')).toMatchObject({ state: 'fails', problem: 'other', detail: 'HTTP 503', lastUse: null, recentUses: 0 })
  })

  it('of a tool server follows its start, and names its tools', async () => {
    const draft = toolServerDraft({ by: 'command', command: process.execPath, args: [writeToolServer(bench.dir), '--api-key', await bench.keep(fakeKey())] })
    const saved = await storeCompanyTool(draft, bench.context)
    await tryCompanyTool(saved, bench.context)
    expect(await rowOf('Charts')).toMatchObject({ state: 'works', detail: expect.stringMatching(/^args_\w+, env_/) })
    const broken = await storeCompanyTool(toolServerDraft({ by: 'command', command: 'no-such-program', args: [] }, { name: 'Broken' }), bench.context)
    await tryCompanyTool(broken, bench.context)
    expect(await rowOf('Broken')).toMatchObject({ state: 'fails', problem: 'program_missing', detail: 'no-such-program' })
    await removeToolServer(broken.id, bench.store, bench.listFolder)
    expect((await table()).map(({ name }) => name)).toEqual(['Charts'])
  })

  it('follows the calls of the other engines: through the relay, and to a server they reach by themselves', async () => {
    await changeHostEntries(bench.listFolder, () => [
      { id: 'relayed-one', server: { name: 'relayed', url: 'https://r.example.com/mcp', headers: { 'x-region': 'eu' } }, extras: { id: 'relayed-one' } },
      { id: 'direct-one', server: { name: 'direct', url: 'https://d.example.com/mcp' }, extras: { id: 'direct-one' } }
    ])
    const [entry] = (await readHostEntries(bench.listFolder)).entries
    const credentialId = entry && 'url' in entry.server ? entry.server.credential! : ''
    const through = (body: string, answer: () => Promise<Response>, isRenewable = false) =>
      watchRelayed(
        { owner: 'bot-2', scope: 'host', folder: bench.listFolder, credentialId, isRenewable, body: Buffer.from(body), signal: new AbortController().signal },
        answer
      )
    const toolCall = '{"jsonrpc":"2.0","id":1,"method":"tools/call"}'
    await through('{"method":"tools/list"}', async () => new Response('{}'))
    expect(await rowOf('relayed')).toMatchObject({ state: 'works', recentUses: 0 })
    await through(toolCall, async () => new Response('', { status: 401 }))
    expect(await rowOf('relayed')).toMatchObject({ state: 'fails', problem: 'secret_refused', lastUse: { employee: 'Emil', ok: false }, recentUses: 1 })
    await expect(through(toolCall, () => Promise.reject(new TypeError('fetch failed')))).rejects.toThrow('fetch failed')
    expect(await rowOf('relayed')).toMatchObject({ problem: 'unreachable' })
    await through(toolCall, async () => new Response('{}'))
    // A sign-in that has run out is renewed and sent again: no failure yet.
    await through(toolCall, async () => new Response('', { status: 401 }), true)
    expect(await rowOf('relayed')).toMatchObject({ state: 'works', recentUses: 3 })

    await noteEngineToolCall({ botId: 'bot-2', server: 'direct', failed: false })
    // Seen at the relay already, so it is not counted twice.
    await noteEngineToolCall({ botId: 'bot-2', server: 'relayed', failed: false })
    expect([(await rowOf('direct')).recentUses, (await rowOf('relayed')).recentUses]).toEqual([1, 3])
  })

  it('of a server another engine reaches by itself is looked up when a call fails, or when it never started', async () => {
    forgetToolServerLooksForTests()
    const saved = await storeCompanyTool(toolServerDraft({ by: 'command', command: process.execPath, args: [writeToolServer(bench.dir)] }), bench.context)
    const ports = {
      listFolder: () => bench.listFolder,
      tryServer: (id: string, _folder: string, use?: { botId: string; name: string }) =>
        tryCompanyTool({ id, kind: 'tool_server', ...(use ? { use } : {}) }, bench.context)
    }
    const failed = { botId: 'bot-2', server: 'charts', failed: true }
    // The tool turned the call down, but it is there.
    await noteEngineToolCall(failed, ports)
    expect(await rowOf('Charts')).toMatchObject({ state: 'works', lastUse: { employee: 'Emil', ok: true }, recentUses: 1 })

    await changeHostEntries(bench.listFolder, (entries) =>
      entries.map((entry) => ({ ...entry, server: { ...entry.server, command: 'no-such-program', args: [] } as never }))
    )
    // Asked a moment ago.
    await noteEngineToolCall(failed, ports)
    expect((await rowOf('Charts')).state).toBe('works')
    forgetToolServerLooksForTests()
    await noteEngineToolCall(failed, ports)
    expect(await rowOf('Charts')).toMatchObject({ state: 'fails', problem: 'program_missing', lastUse: { employee: 'Emil', ok: false } })

    // Nobody can call what did not start, so a chat that opens makes Pelago look again.
    await changeHostEntries(bench.listFolder, (entries) =>
      entries.map((entry) => ({ ...entry, server: { ...entry.server, command: process.execPath, args: [writeToolServer(bench.dir)] } as never }))
    )
    forgetToolServerLooksForTests()
    await lookAtToolServers(['charts', 'none'], ports)
    expect(await rowOf('Charts')).toMatchObject({ state: 'works', recentUses: 2 })
    // Used a moment ago, but Codex says it did not start this time.
    await changeHostEntries(bench.listFolder, (entries) =>
      entries.map((entry) => ({ ...entry, server: { ...entry.server, command: 'no-such-program', args: [] } as never }))
    )
    forgetToolServerLooksForTests()
    await noteServerNotStarted('charts', ports)
    expect(await rowOf('Charts')).toMatchObject({ state: 'fails', problem: 'program_missing' })
    noteToolResult({ kind: 'tool_server', id: saved.id }, { ok: true })
    const tryAgain = vi.fn(async () => undefined)
    forgetToolServerLooksForTests()
    await lookAtToolServers(['charts'], { ...ports, tryServer: tryAgain })
    expect(tryAgain).not.toHaveBeenCalled()
    expect(saved.name).toBe('charts')
  })

  it('is told to employees with the list of what they may use, so they can answer the owner', async () => {
    const { id } = await saveExa()
    noteToolResult({ kind: 'web_service', id }, { ok: false, problem: 'secret_refused', detail: 'HTTP 401' })
    const server = await storeCompanyTool(
      toolServerDraft({ by: 'command', command: process.execPath, args: [writeToolServer(bench.dir), '--api-key', await bench.keep(fakeKey())] }, { howToUse: 'Draws charts.', forWhom: { who: 'employees', employeeIds: ['bot-1'] } }),
      bench.context
    )
    noteToolResult({ kind: 'tool_server', id: server.id }, { ok: true })
    const listFor = async (botId: string) => {
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the list reads only the caller.
      const ctx = { resolveCallerVaultScope: async () => ({ botId, departmentIds: [] }) } as never
      return JSON.parse((await execDirectVaultListCredentials(ctx, [], bench.store)).text) as {
        credentials: Record<string, unknown>[]
        toolServers?: Record<string, unknown>[]
      }
    }
    const nora = await listFor('bot-1')
    expect(nora.credentials).toEqual([expect.objectContaining({ id, state: 'fails', problem: 'secret_refused: HTTP 401' })])
    expect(nora.toolServers).toEqual([expect.objectContaining({ name: 'charts', state: 'works', howToUse: 'Draws charts.' })])
    expect((await listFor('bot-2')).toolServers).toBeUndefined()
  })
})

describe('the record', () => {
  const open = (secrets: string[] = []) => new CompanyToolStates(() => join(bench.dir, 'states', 'state.json'), async () => secrets)
  const tool = { kind: 'computer' as const, id: 'v_1' }
  const nora = { botId: 'bot-1', name: 'Nora' }

  it('is kept over a restart in one write, without a password', async () => {
    const secret = fakeKey()
    const states = open([secret])
    const changed = vi.fn()
    states.onChange(changed)
    states.added(tool, nora)
    for (let count = 0; count < 50; count += 1) {
      states.note(tool, { ok: true, use: nora })
    }
    states.note(tool, { ok: false, problem: 'secret_refused', detail: `refused ${secret}` })
    await states.statusOf([tool])
    // Added, works, fails: one word each, not one for every use.
    expect(changed).toHaveBeenCalledTimes(3)
    await states.flush()
    const text = readFileSync(join(bench.dir, 'states', 'state.json'), 'utf8')
    expect(text).not.toContain(secret)
    expect(await open().statusOf([tool])).toEqual([
      expect.objectContaining({ state: 'fails', problem: 'secret_refused', addedBy: nora, recentUses: 50, lastUse: { at: expect.any(Number), employee: 'Nora', ok: true } })
    ])
  })

  it('counts the uses of seven days', async () => {
    const states = open()
    try {
      vi.useFakeTimers({ now: new Date('2026-12-20T12:00:00'), toFake: ['Date'] })
      states.note(tool, { ok: true, use: nora })
      vi.setSystemTime(new Date('2026-12-26T12:00:00'))
      states.note(tool, { ok: true, use: nora })
      expect((await states.statusOf([tool]))[0]!.recentUses).toBe(2)
      vi.setSystemTime(new Date('2026-12-27T12:00:00'))
      expect((await states.statusOf([tool]))[0]!.recentUses).toBe(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('starts empty from a broken file, and forgets a deleted tool', async () => {
    mkdirSync(join(bench.dir, 'states'))
    writeFileSync(join(bench.dir, 'states', 'state.json'), '{broken')
    const states = open()
    states.note(tool, { ok: true })
    expect((await states.statusOf([tool]))[0]!.state).toBe('works')
    states.forget(tool)
    expect((await states.statusOf([tool]))[0]!.state).toBe('not_tried')
    const { id } = await storeCompanyTool(webDraft({ secretRef: await bench.keep(fakeKey()) }), bench.context)
    noteToolResult({ kind: 'web_service', id }, { ok: true })
    await bench.store.deleteEntry(id)
    await vi.waitFor(async () => {
      expect((await companyToolStates().statusOf([{ kind: 'web_service', id }]))[0]!.state).toBe('not_tried')
    })
  })
})
