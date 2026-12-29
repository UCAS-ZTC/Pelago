// An employee hands in a tool: one sheet for the owner alone, and what comes of a yes, a no and a restart.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PelagoCredentialVaultStore } from '../pelago-vault/pelago-credential-vault-store'

const host = vi.hoisted(() => ({
  store: null as unknown,
  listFolder: '',
  notes: [] as string[],
  tried: { ok: true, words: 'Ubuntu 24.04, 4 cores' }
}))
vi.mock('../pelago-vault/pelago-credential-vault-store', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: set before each test.
  getHostPelagoCredentialVaultStore: () => host.store as PelagoCredentialVaultStore
}))
vi.mock('../../mcp-servers/mcp-host-list-folder', () => ({ mcpHostListFolder: () => host.listFolder }))
vi.mock('../pelago-computers/pelago-computer-try', () => ({ tryComputer: async () => host.tried }))
vi.mock('../../native-chat/agent-session-wire/host/structured-agent-session-registry', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  getStructuredAgentSessionHost: () => ({})
}))
vi.mock('../../native-chat/agent-session-wire/structured-agent-session-orca-note', () => ({
  writeStructuredAgentSessionOrcaNote: async (_host: unknown, session: string, _id: string, body: { text: string }) =>
    void host.notes.push(`${session}: ${body.text}`)
}))

import { readCompanyToolRequest } from '../../../shared/ztc-bots/pelago-company-tool-request'
import { managerMayAnswer } from '../../../shared/ztc-bots/pelago-approval-managers'
import { answerApprovalAsManager } from '../pelago-org/pelago-approval-manager-answer'
import { clearExecutionApprovalWaitersForTests } from '../pelago-org/pelago-exec-approval-registry'
import { rollbackPelagoAuditRecord } from '../pelago-org/pelago-governance-rollback'
import { inProcessPelagoOrg } from '../pelago-org/pelago-org-ops'
import { PelagoOrgStore, type PelagoAuditAppendInput } from '../pelago-org/pelago-org-store'
import { decideAndApplyPelagoProposal } from '../pelago-org/pelago-proposal-decision'
import type { ProposalDecisionExtra } from '../pelago-org/pelago-proposal-queries'
import { addCompanyToolForEmployee } from './pelago-company-tool-ask'
import {
  bots,
  computerDraft,
  departments,
  fakeKey,
  openCompanyToolBench,
  toolServerDraft,
  webDraft,
  type CompanyToolBench
} from './pelago-company-tool.test-fixture'

let bench: CompanyToolBench
let org: PelagoOrgStore
let notices: string[]
let inWorkflow = false

const runtime = () =>
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the path uses only these members.
  ({
    bots: { enabled: () => true, list: () => bots },
    store: { getSettings: () => ({ uiLanguage: 'en' }) },
    notifyBotsChanged: vi.fn(),
    notifyMcpServersChanged: vi.fn(),
    pelagoPipelines: { hasActivePipelinesForSession: () => inWorkflow },
    pelagoOrg: {
      ...inProcessPelagoOrg(() => org),
      listDepartments: async () => departments,
      decideProposalWithScreenAskId: undefined,
      decideProposal: async (
        id: string,
        decision: 'approved' | 'rejected',
        note?: string | null,
        options?: { extra?: ProposalDecisionExtra }
      ) => org.decideProposal(id, decision, note, undefined, options?.extra),
      notifyProposalDecided: vi.fn(),
      recordAudit: async (input: PelagoAuditAppendInput) => org.appendAudit(input)
    }
  }) as never

const ask = (draft: unknown, signal?: AbortSignal) =>
  addCompanyToolForEmployee(
    runtime(),
    { bot: bots[0]!, sessionId: 'chat-1', onNotice: (text) => void notices.push(text), ...(signal ? { signal } : {}) },
    draft
  )
const sheet = () => vi.waitFor(() => {
  const [waiting] = org.listProposals('pending', 10)
  expect(waiting).toBeDefined()
  return waiting!
})
const decide = (proposalId: string, over: Partial<Parameters<typeof decideAndApplyPelagoProposal>[1]> = {}) =>
  decideAndApplyPelagoProposal(runtime(), { proposalId, decision: 'approved', ...over })

beforeEach(() => {
  bench = openCompanyToolBench()
  host.store = bench.store
  host.listFolder = bench.listFolder
  host.notes = []
  host.tried = { ok: true, words: 'Ubuntu 24.04, 4 cores' }
  org = PelagoOrgStore.open(':memory:')
  notices = []
  inWorkflow = false
})
afterEach(() => {
  clearExecutionApprovalWaitersForTests()
  org.dispose()
  bench.close()
})

describe('an employee hands in a tool', () => {
  it('asks with one sheet, saves on yes, and tells what employees call it', async () => {
    const password = fakeKey()
    const secretRef = await bench.keep(password, ['203.0.113.7'], 'password')
    const result = ask(computerDraft({ secretRef, forWhom: { who: 'departments', departmentIds: ['Research'] } }))
    const waiting = await sheet()
    expect(waiting).toMatchObject({ action: 'company_tool.save', actorBotId: 'bot-1', approverBotId: null, summary: 'Add the server "Build server" for the company' })
    expect(readCompanyToolRequest(waiting.payloadJson)).toMatchObject({
      draft: { host: '203.0.113.7', secretRef, forWhom: { departmentIds: ['dept-a'] } },
      forWhomNames: ['Research'], secretGoesTo: '203.0.113.7', unknownHost: false, command: null, changes: null, sessionId: 'chat-1'
    })
    expect(waiting.payloadJson).not.toContain(password)
    expect((await bench.store.listEntries()).entries).toEqual([])

    await expect(decide(waiting.proposalId, { note: 'Go ahead' })).resolves.toMatchObject({ ok: true })
    const text = await result
    const [entry] = (await bench.store.listEntries()).entries
    for (const words of ['The owner said yes', 'Research', 'Go ahead', 'Ubuntu 24.04, 4 cores', entry!.id, 'server_run', 'pelago bot vault list']) {
      expect(text).toContain(words)
    }
    expect(text).not.toContain(password)
    expect(JSON.stringify(org.listAudits(10))).not.toContain(password)
    expect(org.listAudits(10)[0]).toMatchObject({ action: 'company_tool.save', targetId: entry!.id })
    expect(notices).toEqual([
      'Waiting for Founder approval (company_tool.save): Add the server "Build server" for the company.',
      'Approved (company_tool.save): Add the server "Build server" for the company.'
    ])
  })

  it('keeps a tool whose first try failed and says why', async () => {
    host.tried = { ok: false, words: 'The server could not be reached.' }
    const result = ask(computerDraft({ secretRef: await bench.keep(fakeKey(), [], 'password') }))
    await decide((await sheet()).proposalId)
    expect(await result).toContain('It is kept, but the first try failed: The server could not be reached.')
    expect((await bench.store.listEntries()).entries).toHaveLength(1)
  })

  it('passes on what the owner wrote with a no, and keeps the password for another draft', async () => {
    const secretRef = await bench.keep(fakeKey(), [], 'password')
    const result = ask(computerDraft({ secretRef }))
    const refused = expect(result).rejects.toThrow(/The owner said no \(P-\w+\): Only for Research\. Nothing was saved/)
    await decide((await sheet()).proposalId, { decision: 'rejected', note: 'Only for Research' })
    await refused
    expect((await bench.store.listEntries()).entries).toEqual([])
    await expect(bench.store.keptSecretMeta(secretRef)).resolves.toBeDefined()
  })

  it('shows a host nobody named, and the whole command of a program', async () => {
    const strange = ask(webDraft({ secretRef: await bench.keep(fakeKey(), ['exa.ai']) }))
    const first = await sheet()
    expect(readCompanyToolRequest(first.payloadJson)).toMatchObject({ secretGoesTo: 'api.exa.ai', unknownHost: true })
    await decide(first.proposalId, { decision: 'rejected' })
    await expect(strange).rejects.toThrow(/gave no reason/)

    const code = await bench.keep(fakeKey())
    const program = ask(toolServerDraft({ by: 'command', command: 'npx', args: ['-y', '@example/mcp', 'two words'], env: { API_KEY: code } }))
    const second = await sheet()
    expect(readCompanyToolRequest(second.payloadJson)).toMatchObject({
      command: `API_KEY=${code} npx -y @example/mcp "two words"`, secretGoesTo: null, unknownHost: false
    })
    await decide(second.proposalId, { decision: 'rejected' })
    await expect(program).rejects.toThrow()
  })
})

describe('who may answer', () => {
  it('is the owner at this computer, never a manager, a phone or a chat app', async () => {
    const result = ask(computerDraft({ secretRef: await bench.keep(fakeKey(), [], 'password') }))
    const waiting = await sheet()
    for (const policy of ['balanced', 'autonomous', 'approval'] as const) {
      expect(managerMayAnswer({ ...waiting, delegationId: 'D-1' }, policy)).toBe(false)
    }
    const manager = { ...bots[1]!, org: { role: 'chief' } } as never
    await expect(answerApprovalAsManager(runtime(), manager, { proposalId: waiting.proposalId, decision: 'approve' })).rejects.toThrow(/does not wait for you/)
    for (const origin of ['manager', 'im-bridge', 'paired-device'] as const) {
      await expect(decide(waiting.proposalId, { origin, managerBotId: 'bot-2' })).rejects.toThrow()
    }
    for (const scope of ['matter', 'address'] as const) {
      await expect(decide(waiting.proposalId, { scope })).rejects.toThrow()
    }
    expect((await bench.store.listEntries()).entries).toEqual([])
    await decide(waiting.proposalId)
    await result
  })
})

describe('a sheet that outlives its call', () => {
  it('still saves after a restart, and tells the chat', async () => {
    const stopped = new AbortController()
    const result = ask(computerDraft({ secretRef: await bench.keep(fakeKey(), [], 'password') }), stopped.signal)
    const waiting = await sheet()
    stopped.abort()
    expect(await result).toContain('stays open')
    expect(org.getProposal(waiting.proposalId)?.status).toBe('pending')
    clearExecutionApprovalWaitersForTests()

    await expect(decide(waiting.proposalId)).resolves.toMatchObject({ ok: true })
    expect((await bench.store.listEntries()).entries).toHaveLength(1)
    await vi.waitFor(() => expect(host.notes).toEqual(['chat-1: Build server: Ubuntu 24.04, 4 cores']))
  })

  it('stays open when the password is no longer there, and says so', async () => {
    const secretRef = await bench.keep(fakeKey(), [], 'password')
    void ask(computerDraft({ secretRef })).catch(() => undefined)
    const waiting = await sheet()
    await bench.store.dropKeptSecrets([secretRef])
    await expect(decide(waiting.proposalId)).rejects.toThrow(/"secretRef": Nothing is kept/)
    expect(org.getProposal(waiting.proposalId)?.status).toBe('pending')
  })

  it('gives way to a corrected draft of the same tool', async () => {
    const secretRef = await bench.keep(fakeKey(), [], 'password')
    const first = ask(computerDraft({ secretRef }))
    const waiting = await sheet()
    const second = ask(computerDraft({ secretRef, use: 'ask' }))
    expect(await first).toContain('stays open')
    const next = await vi.waitFor(() => {
      const open = org.listProposals('pending', 10)
      expect(open.map(({ proposalId }) => proposalId)).not.toContain(waiting.proposalId)
      expect(open).toHaveLength(1)
      return open[0]!
    })
    await decide(next.proposalId)
    expect(await second).toContain('The owner said yes')
  })

  it('can be taken back: the tool goes, and its password', async () => {
    const result = ask(computerDraft({ secretRef: await bench.keep(fakeKey(), [], 'password') }))
    await decide((await sheet()).proposalId)
    await result
    await rollbackPelagoAuditRecord(runtime(), org.listAudits(1)[0]!)
    expect((await bench.store.listEntries()).entries).toEqual([])
  })
})

describe('no sheet at all', () => {
  const nothingAsked = () => expect(org.listProposals('pending', 10)).toEqual([])

  it('for a tool that exists: the employee is told its id', async () => {
    const result = ask(computerDraft({ secretRef: await bench.keep(fakeKey(), [], 'password') }))
    await decide((await sheet()).proposalId)
    await result
    const [entry] = (await bench.store.listEntries()).entries
    const again = computerDraft({ secretRef: await bench.keep(fakeKey(), [], 'password'), name: 'My VPS' })
    await expect(ask(again)).rejects.toThrow(`"id": this tool exists already: "Build server". Employees can use it as it is. To change it, send the draft again with "id":"${entry!.id}"`)
    nothingAsked()

    const change = ask(computerDraft({ id: entry!.id, use: 'ask' }))
    const waiting = await sheet()
    expect(readCompanyToolRequest(waiting.payloadJson)).toMatchObject({ changes: { id: entry!.id, name: 'Build server' }, unknownHost: false })
    await decide(waiting.proposalId)
    expect(await change).toContain('Changed for every employee, also those hired later')
  })

  it('for a draft that cannot be saved, a password in clear, or a step of a workflow', async () => {
    await expect(ask({ kind: 'vps' })).rejects.toThrow(/"kind"/)
    await expect(ask(webDraft())).rejects.toThrow(/"secretRef": is missing/)
    await expect(ask(webDraft({ howToUse: `Key: ${fakeKey()}`, secretRef: await bench.keep(fakeKey()) }))).rejects.toThrow(/"howToUse": holds a password/)
    inWorkflow = true
    await expect(ask(computerDraft({ secretRef: await bench.keep(fakeKey(), [], 'password') }))).rejects.toThrow(/step of a workflow/)
    nothingAsked()
  })
})
