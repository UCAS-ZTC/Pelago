// Using a saved service without being asked each time: the real gate, bridge, decision path and vault file.
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { _resetSecretStoreForTests, setSecretStore } from '../../shared/secure-storage/secret-store'
import type { PelagoGovernanceProposalRecord } from '../../shared/ztc-bots/pelago-governance-contract'
import type { PelagoGovernancePolicy } from '../../shared/ztc-bots/pelago-org-schema'
import type {
  PelagoCredentialVaultSummary,
  PelagoVaultUpsertInput
} from '../../shared/ztc-bots/pelago-credential-vault-schema'
import { clearExecutionApprovalWaitersForTests } from '../bots/pelago-org/pelago-exec-approval-registry'
import { clearMatterGrantsForTests } from '../bots/pelago-org/pelago-matter-approval-grants'
import {
  decideAndApplyPelagoProposal,
  type DecidePelagoProposalInput
} from '../bots/pelago-org/pelago-proposal-decision'
import {
  createPelagoCredentialVaultStore,
  type PelagoCredentialVaultStore
} from '../bots/pelago-vault/pelago-credential-vault-store'
import { createPelagoDirectExecutionGovernanceBridge } from './pelago-direct-exec-governance'
import { evaluateExecutionGovernanceGate } from './pelago-direct-tool-exec-gate'
import { execDirectVaultHttpRequest } from './pelago-direct-vault-executor'
import { runWithIdeAskVaultToctouPin } from './pelago-direct-vault-precheck'

const SEARCH = 'https://api.exa.ai/search'
const KEY = ['exa', 'fake', 'key', '7711aa'].join('-')

let store: PelagoCredentialVaultStore
vi.mock('../bots/pelago-vault/pelago-credential-vault-store', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  getHostPelagoCredentialVaultStore: () => store
}))

let root = ''
let policy: PelagoGovernancePolicy = 'balanced'
let proposals: PelagoGovernanceProposalRecord[] = []
let entry: PelagoCredentialVaultSummary

const pending = () => proposals.filter(({ status }) => status === 'pending')
const settle = (id: string, status: 'approved' | 'rejected' | 'pending', note: string | null) => {
  const row = proposals.find(({ proposalId }) => proposalId === id)
  return row ? Object.assign(row, { status, decisionNote: note }) : null
}
const notifyBotsChanged = vi.fn()
const runtime = {
  notifyBotsChanged,
  listAutomationRuns: () => [],
  listAutomations: () => [],
  bots: {
    enabled: () => true,
    list: () => ['writer', 'lead'].map((id) => ({ id, name: id, paused: false }))
  },
  pelagoOrg: {
    findActiveDelegationForSession: async () => null,
    store: () => ({ getDelegation: async () => null }),
    createProposal: async (input: Record<string, unknown>) => {
      const row = { ...input, approverBotId: null, status: 'pending', decisionNote: null, createdAt: 1 }
      proposals.push(row as never)
      return row
    },
    getProposal: async (id: string) => proposals.find(({ proposalId }) => proposalId === id) ?? null,
    decideProposal: async (id: string, status: 'approved' | 'rejected', note: string | null) =>
      settle(id, status, note),
    revertProposalToPending: async (id: string) => settle(id, 'pending', null),
    notifyProposalDecided: () => undefined,
    recordAudit: async () => undefined
  }
} as never
const bridge = createPelagoDirectExecutionGovernanceBridge(runtime)

type Call = Record<string, unknown>
const search = (over: Call = {}): Call => ({
  credential_ref: 'exa',
  url: SEARCH,
  method: 'POST',
  body: '{"query":"news"}',
  ...over
})

const contextOf = (chat: string, botId: string, actsForOwner = true) => ({
  sessionId: chat,
  agent: 'pelago-direct',
  turnScope: 't1',
  launchDirectory: root,
  permissionMode: 'accept-edits',
  interactionMode: 'default',
  readOnlyMode: null,
  alwaysAllowed: new Set<string>(),
  secrets: [KEY],
  isBotHomeSession: true,
  botId,
  initialBotId: botId,
  actsForOwner,
  vaultProxyEnabled: true,
  resolveCallerVaultScope: async () => ({ botId: actsForOwner ? botId : null, departmentIds: [] }),
  pelagoDirectCollab: { readGovernancePolicy: async () => policy, executionGovernance: bridge },
  sink: { appendItem: vi.fn(), publish: vi.fn() },
  signal: new AbortController().signal,
  emitApprovalWaitNotice: vi.fn()
})

const gateOf = (args: Call, chat = 'chat-1', botId = 'writer', actsForOwner = true) =>
  evaluateExecutionGovernanceGate(
    { callId: 'c', name: 'vault_http_request', argsJson: JSON.stringify(args) },
    args,
    contextOf(chat, botId, actsForOwner) as never,
    false
  )

const decide = (over: Partial<DecidePelagoProposalInput> = {}) =>
  decideAndApplyPelagoProposal(runtime, {
    proposalId: pending()[0]!.proposalId,
    decision: 'approved',
    ...over
  })

async function asks(gate: ReturnType<typeof gateOf>): Promise<PelagoGovernanceProposalRecord> {
  await vi.waitFor(() => expect(pending()).toHaveLength(1))
  const [asked] = pending()
  await decide({ decision: 'rejected' })
  await expect(gate).resolves.toMatchObject({ kind: 'deny' })
  return asked!
}

async function approved(scope: 'once' | 'matter' | 'address', args = search()) {
  const gate = gateOf(args)
  await vi.waitFor(() => expect(pending()).toHaveLength(1))
  await decide({ scope })
  await expect(gate).resolves.toMatchObject({ kind: 'approved' })
}

const save = (over: Partial<PelagoVaultUpsertInput> = {}) =>
  store.upsertEntry({
    ...(entry ? { id: entry.id } : {}),
    label: 'Exa',
    alias: 'exa',
    category: 'dev_service',
    serviceName: 'Exa',
    visibility: 'all_bots',
    proxy: {
      enabled: true,
      allowedHosts: ['api.exa.ai'],
      authScheme: 'header',
      headerName: 'x-api-key',
      mainCall: { method: 'POST', address: SEARCH }
    },
    secretValue: KEY,
    ...over
  })

const FULL_PROXY = {
  enabled: true,
  allowedHosts: ['api.exa.ai'],
  authScheme: 'header' as const,
  headerName: 'x-api-key',
  allowWriteMethods: true,
  mainCall: { method: 'POST' as const, address: SEARCH }
}

beforeEach(async () => {
  setSecretStore({
    isEncryptionAvailable: () => true,
    mockKeychain: () => false,
    describeProtectionGap: () => null,
    describeSealing: () => ({ kind: 'os-keychain' }),
    encryptString: (text) => Buffer.from(`S:${text}`, 'utf8'),
    decryptString: (cipher) => cipher.toString('utf8').slice(2)
  })
  root = realpathSync(mkdtempSync(join(tmpdir(), 'pelago-standing-')))
  mkdirSync(join(root, 'home'))
  store = createPelagoCredentialVaultStore(join(root, 'vault.enc'))
  policy = 'balanced'
  proposals = []
  entry = undefined as never
  notifyBotsChanged.mockClear()
  entry = await save()
})
afterEach(() => {
  clearExecutionApprovalWaitersForTests()
  clearMatterGrantsForTests()
  _resetSecretStoreForTests()
  rmSync(root, { recursive: true, force: true })
})

describe('one approval for the same matter', () => {
  it('covers more searches at the same address, whatever they look for', async () => {
    await approved('matter')
    for (const args of [search({ body: '{"query":"other"}' }), search({ url: `${SEARCH}?page=2` })]) {
      await expect(gateOf(args)).resolves.toMatchObject({
        kind: 'approved',
        approvedProposalId: proposals[0]!.proposalId,
        pinnedVaultApproval: { basis: `matter:${proposals[0]!.proposalId}` }
      })
    }
    expect(proposals).toHaveLength(1)
    expect(JSON.parse(proposals[0]!.payloadJson)).toMatchObject({
      matterScope: 'service',
      standingCall: { method: 'POST', address: SEARCH }
    })
  })

  it('does not cover another chat, path or method', async () => {
    await save({ proxy: FULL_PROXY })
    await approved('matter')
    await asks(gateOf(search(), 'chat-2'))
    await asks(gateOf(search({ url: 'https://api.exa.ai/contents' })))
    await asks(gateOf(search({ url: `${SEARCH}/` })))
    await asks(gateOf(search({ method: 'PUT' })))
  })

  it.each([
    ['another key', { secretValue: ['exa', 'fake', 'key', '9922bb'].join('-') }],
    ['another way of sending it', { proxy: { ...FULL_PROXY, headerName: 'x-other' } }],
    ['more websites', { proxy: { ...FULL_PROXY, allowedHosts: ['api.exa.ai', 'example.com'] } }]
  ])('ends with %s', async (_name, change) => {
    await save({ proxy: FULL_PROXY })
    await approved('matter')
    await save({ proxy: FULL_PROXY, ...change, id: entry.id })
    await asks(gateOf(search()))
  })
})

describe('an address allowed for good', () => {
  it('is not asked about again, for any employee who may use the key, in any chat', async () => {
    await approved('address')
    expect((await store.listEntries()).entries[0]!.standingCalls).toEqual([
      { method: 'POST', address: SEARCH }
    ])
    expect(notifyBotsChanged).toHaveBeenCalled()
    for (const [chat, bot] of [['chat-1', 'writer'], ['chat-9', 'lead']] as const) {
      await expect(gateOf(search(), chat, bot)).resolves.toMatchObject({
        kind: 'approved',
        pinnedVaultApproval: { basis: 'address_rule' }
      })
    }
    expect(proposals).toHaveLength(1)
  })

  it('answers the same call of other employees that already waits, without making it stale', async () => {
    const gates = [gateOf(search()), gateOf(search({ body: '{"query":"b"}' }), 'chat-2', 'lead')]
    await vi.waitFor(() => expect(pending()).toHaveLength(2))
    await decide({ scope: 'address' })
    for (const gate of gates) {
      await expect(gate).resolves.toMatchObject({ kind: 'approved' })
    }
    expect(pending()).toEqual([])
  })

  it('leaves every other call to the owner', async () => {
    await save({ proxy: FULL_PROXY, standingCalls: [{ method: 'POST', address: SEARCH }] })
    await expect(gateOf(search())).resolves.toMatchObject({ kind: 'approved' })
    for (const args of [
      search({ url: 'https://api.exa.ai/contents' }),
      search({ url: `${SEARCH}/../admin` }),
      search({ url: 'https://api.exa.ai/%73earch' }),
      search({ method: 'PATCH' }),
      search({ body: '{"_method":"DELETE"}' }),
      search({ url: `${SEARCH}?_method=delete` }),
      search({ save_response_to: 'answer.json' })
    ]) {
      const asked = await asks(gateOf(args))
      // It may be allowed for good too, but only as the call it is.
      expect(JSON.parse(asked.payloadJson).standingCall).not.toEqual({ method: 'POST', address: SEARCH })
    }
  })

  it('never covers deleting or sending files, even when the file says so', async () => {
    await save({ proxy: FULL_PROXY, standingCalls: [{ method: 'POST', address: SEARCH }] })
    for (const args of [
      search({ method: 'DELETE', body: undefined }),
      search({ body: undefined, multipart_fields: { note: 'x' } })
    ]) {
      const asked = await asks(gateOf(args))
      const payload = JSON.parse(asked.payloadJson)
      expect(payload.matterScope).toBeUndefined()
      expect(payload.standingCall).toBeUndefined()
    }
  })

  it('counts for nothing while the owner approves everything', async () => {
    await save({ standingCalls: [{ method: 'POST', address: SEARCH }] })
    policy = 'approval'
    const asked = await asks(gateOf(search()))
    expect(JSON.parse(asked.payloadJson).standingCall).toBeUndefined()
    const gate = gateOf(search())
    await vi.waitFor(() => expect(pending()).toHaveLength(1))
    await expect(decide({ scope: 'address' })).rejects.toThrow(/only be approved this once/)
    await decide()
    await expect(gate).resolves.toMatchObject({ kind: 'approved' })
    await asks(gateOf(search()))
  })

  it('refuses without a question what the key may not do at all', async () => {
    await save({ standingCalls: [{ method: 'POST', address: SEARCH }] })
    const refused: [Call, boolean?][] = [
      [search(), false],
      [search({ url: 'http://api.exa.ai/search' })],
      [search({ url: 'https://evil.example/search' })],
      [search({ body: `{"query":"${KEY}"}` })],
      [search({ url: 'https://api.exa.ai/contents' })]
    ]
    for (const [args, owner] of refused) {
      await expect(gateOf(args, 'chat-1', 'writer', owner ?? true)).resolves.toMatchObject({ kind: 'deny' })
    }
    await save({ visibility: 'bots', authorizedBotIds: ['lead'] })
    await expect(gateOf(search())).resolves.toMatchObject({ kind: 'deny' })
    await expect(gateOf(search(), 'chat-1', 'lead')).resolves.toMatchObject({ kind: 'approved' })
    expect(proposals).toEqual([])
  })

  it('asks again once the owner takes it back', async () => {
    await approved('address')
    await save({ standingCalls: [] })
    await asks(gateOf(search()))
  })

  it.each([
    ['a superior employee', { origin: 'manager', managerBotId: 'lead' }],
    ['a paired device', { origin: 'paired-device' }],
    ['a chat app', { origin: 'im-bridge' }]
  ] as const)('cannot be said by %s', async (_who, by) => {
    void gateOf(search())
    await vi.waitFor(() => expect(pending()).toHaveLength(1))
    await expect(decide({ scope: 'address', ...by })).rejects.toThrow(/Only the owner/)
    expect(pending()).toHaveLength(1)
    expect((await store.listEntries()).entries[0]!.standingCalls).toBeUndefined()
  })

  it('is not remembered for a key that changed while the sheet was open', async () => {
    const gate = gateOf(search())
    await vi.waitFor(() => expect(pending()).toHaveLength(1))
    vi.spyOn(Date, 'now').mockReturnValue(entry.updatedAt + 5_000)
    await save({ secretValue: ['exa', 'fake', 'key', '3344cc'].join('-') })
    vi.restoreAllMocks()
    await expect(decide({ scope: 'address' })).rejects.toThrow(/not remembered/)
    await expect(gate).resolves.toMatchObject({ kind: 'deny' })
    expect((await store.listEntries()).entries[0]!.standingCalls).toBeUndefined()
  })

  it('also answers the question of the chat, but only in a turn of the owner', async () => {
    await save({ standingCalls: [{ method: 'POST', address: SEARCH }] })
    const requestApproval = vi.fn(async () => ({ kind: 'denied' as const, message: 'no' }))
    const run = (args: Call) =>
      runWithIdeAskVaultToctouPin({
        args,
        ctx: contextOf('chat-1', 'writer') as never,
        baseSecrets: [],
        requestApproval
      })
    await expect(run(search())).resolves.toMatchObject({
      kind: 'approved',
      pinned: { basis: 'address_rule' }
    })
    expect(requestApproval).not.toHaveBeenCalled()
    await save({ proxy: FULL_PROXY })
    await run(search({ url: 'https://api.exa.ai/contents' }))
    expect(requestApproval).toHaveBeenCalledTimes(1)
  })
})

describe('the call itself', () => {
  const send = (args: Call, response: Response, basis?: string) =>
    execDirectVaultHttpRequest(
      args,
      {
        ...contextOf('chat-1', 'writer'),
        ...(basis ? { pinnedVaultApproval: { entryId: entry.id, entryUpdatedAt: entry.updatedAt, basis } } : {})
      } as never,
      [],
      {
        vaultStore: store,
        transportOptions: {
          resolveDns: async () => ['93.184.216.34'],
          customTransport: async () => response
        }
      }
    )

  it('may send to the service address while other writes are off, and says what it stood on', async () => {
    const answer = await send(search(), new Response('{"results":[]}'), 'address_rule')
    expect(answer).toMatchObject({ isError: false, vaultAuditMeta: { basis: 'address_rule' } })
    expect((await store.listAudit(1))[0]).toMatchObject({
      action: 'proxy_used',
      detail: expect.stringContaining('basis=address_rule')
    })
    for (const args of [search({ url: 'https://api.exa.ai/contents' }), search({ method: 'PUT' })]) {
      expect((await send(args, new Response('{}'))).text).toContain('only allows read-only')
    }
  })

  it('does not follow a redirect to another website', async () => {
    const answer = await send(
      search(),
      new Response(null, { status: 307, headers: { location: 'https://evil.example/' } }),
      'address_rule'
    )
    expect(answer).toMatchObject({ isError: true, text: expect.stringContaining('redirect') })
  })
})
