// Audit copies lose their secrets, so a copy that lost one is never written back, and an approval
// checks and scrubs what a direct write already does.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PelagoGovernanceAuditRecord } from '../../../shared/ztc-bots/pelago-governance-contract'
import type * as BotHomeModule from '../bot-home'

const state = vi.hoisted(() => ({
  botsRoot: '',
  vaultSecrets: [] as string[],
  verdict: 'allow' as 'allow' | 'propose'
}))

vi.mock('../bot-home', async (importOriginal) => ({
  ...(await importOriginal<typeof BotHomeModule>()),
  botsRootFolder: () => state.botsRoot
}))
vi.mock('../pelago-vault/pelago-credential-vault-store', () => ({
  collectAllPelagoCredentialVaultSecrets: async () => state.vaultSecrets
}))
vi.mock('../memory-index/shared-memory-derived-index', () => ({
  syncSharedBrainDerivedMemoryIndex: async () => undefined
}))
vi.mock('./pelago-governance-runtime-auth', () => ({
  authorizePelagoGovernance: vi.fn(async () => ({
    verdict: state.verdict,
    actorKind: 'bot',
    actorBot: { id: 'fe', name: 'Frontend' },
    authorizedByBotId: null,
    delegationId: null
  }))
}))

import { ZTC_BOTS_SHARED_TOPIC_METHODS } from '../../runtime/rpc/methods/ztc-bots-shared-topics'
import { localBotHomeFilesystem } from '../bot-home'
import { createBotMemoryRecord } from '../bot-memory-record'
import {
  ensureZtcSharedBotFolder,
  readZtcSharedSnapshot,
  readZtcSharedTopic,
  writeZtcSharedTopic
} from '../ztc-shared/ztc-shared-bot-store'
import { writeSafeZtcSharedFile } from '../ztc-shared/ztc-shared-safe-fs'
import { rollbackPelagoAuditRecord } from './pelago-governance-rollback'
import { inProcessPelagoOrg } from './pelago-org-ops'
import { PelagoOrgStore } from './pelago-org-store'
import { decideAndApplyPelagoProposal } from './pelago-proposal-decision'
import { serializeScrubbedAuditSnapshot } from './pelago-shared-hub-governance'

const KEY = ['vault', 'only', 'value', '4815162342'].join('-')
const REFUSED = 'removed from its saved copy'
let store: PelagoOrgStore

beforeEach(async () => {
  state.botsRoot = mkdtempSync(join(tmpdir(), 'pelago-audit-scrub-'))
  state.vaultSecrets = [KEY]
  state.verdict = 'allow'
  store = PelagoOrgStore.open(':memory:')
  await ensureZtcSharedBotFolder()
})

afterEach(() => {
  store.dispose()
  rmSync(state.botsRoot, { recursive: true, force: true })
})

function makeRuntime(): never {
  const historyDb = {
    append: () => undefined,
    list: () => [],
    get: () => null,
    markUndone: () => undefined
  }
  return {
    bots: {
      enabled: () => false,
      assertEnabled: () => undefined,
      list: () => [],
      memory: createBotMemoryRecord(localBotHomeFilesystem, historyDb as never)
    },
    notifyBotsChanged: vi.fn(),
    pelagoArtifacts: {
      get: async () => ({ artifactId: 'part_1234abcd', spans: [] }),
      listMemoryProvenance: async () => [],
      linkMemoryProvenance: async (input: Record<string, unknown>) => input,
      unlinkMemoryProvenance: async () => false
    },
    pelagoOrg: {
      ...inProcessPelagoOrg(() => store),
      decideProposalWithScreenAskId: undefined,
      decideProposal: async (id: string, decision: 'approved' | 'rejected') =>
        store.decideProposal(id, decision),
      createProposal: async (input: Parameters<PelagoOrgStore['createProposal']>[0]) =>
        store.createProposal(input),
      notifyProposalDecided: vi.fn(),
      recordAudit: async (input: Parameters<PelagoOrgStore['appendAudit']>[0]) =>
        store.appendAudit(input)
    }
  } as never
}

const topicMethod = (name: string, params: unknown) =>
  ZTC_BOTS_SHARED_TOPIC_METHODS.find((method) => method.name === name)!.handler(
    params as never,
    { runtime: makeRuntime() } as never
  )

const lastAudit = (): PelagoGovernanceAuditRecord => store.listAudits(1)[0]!
const rollback = () => rollbackPelagoAuditRecord(makeRuntime(), lastAudit())

const queue = (payload: Record<string, unknown>, reason: string | null = null): string =>
  store.createProposal({
    actorBotId: 'fe',
    actorBotName: 'Frontend',
    authorizedByBotId: null,
    delegationId: null,
    action: 'shared_memory.edit',
    targetId: '_shared/MEMORY.md',
    summary: 'Edit shared memory',
    reason,
    payloadJson: JSON.stringify(payload)
  }).proposalId

const approve = (proposalId: string) =>
  decideAndApplyPelagoProposal(makeRuntime(), { proposalId, decision: 'approved' })

describe('rolling back a change whose saved copy lost a secret', () => {
  it('refuses a topic instead of writing the scrubbed text over it', async () => {
    await writeZtcSharedTopic('guide.md', `Use ${KEY} here`)
    await topicMethod('bots.shared.topic.write', { name: 'guide.md', content: 'Clean' })
    expect(lastAudit().beforeJson).not.toContain(KEY)

    await expect(rollback()).rejects.toThrow(REFUSED)
    expect(await readZtcSharedTopic('guide.md')).toBe('Clean')
    expect(lastAudit().rolledBackAt).toBeNull()
  })

  it('refuses shared memory, where a request was approved', async () => {
    await writeSafeZtcSharedFile('MEMORY.md', `- Key ${KEY}\n- Old rule\n`)
    await approve(queue({ op: 'forget', fact: 'Old rule' }))
    const kept = (await readZtcSharedSnapshot()).memory
    expect(kept).toContain(KEY)

    await expect(rollback()).rejects.toThrow(REFUSED)
    expect((await readZtcSharedSnapshot()).memory).toBe(kept)
  })

  it('still restores a copy that lost nothing, or only a control character', async () => {
    await writeZtcSharedTopic('guide.md', 'First')
    await topicMethod('bots.shared.topic.write', { name: 'guide.md', content: 'Second' })
    await rollback()
    expect(await readZtcSharedTopic('guide.md')).toBe('First')

    const snapshot = await serializeScrubbedAuditSnapshot({ text: 'a\u0007b' })
    expect(JSON.parse(snapshot)).toEqual({ text: 'a b' })
  })
})

describe('approving a shared memory request', () => {
  it.each([
    ['a topic', { op: 'topic_write', name: 'guide.md', content: `Use ${KEY}` }],
    ['a new fact', { op: 'add', text: `Use ${KEY}` }],
    ['a new fact by edit', { op: 'edit', text: `Use ${KEY}` }],
    ['a changed fact', { op: 'edit', fact: 'Old rule', text: `Use ${KEY}` }],
    [
      'an evidence link',
      { op: 'link_provenance', artifactId: 'part_1234abcd', factText: `Use ${KEY}` }
    ]
  ])('refuses %s with a secret in it', async (_name, payload) => {
    await writeSafeZtcSharedFile('MEMORY.md', '- Old rule\n')
    const id = queue(payload)

    await expect(approve(id)).rejects.toThrow('detected secret or credential material')
    expect((await readZtcSharedSnapshot()).memory).toBe('- Old rule\n')
    expect(await readZtcSharedTopic('guide.md')).toBeNull()
    expect(store.getProposal(id)?.status).toBe('pending')
    expect(store.listAudits(1)).toEqual([])
  })

  it('lets a secret be forgotten and keeps it out of the audit', async () => {
    await writeSafeZtcSharedFile('MEMORY.md', `- Key ${KEY}\n- Old rule\n`)
    await approve(queue({ op: 'forget', fact: `Key ${KEY}` }, `${KEY} leaked`))

    expect((await readZtcSharedSnapshot()).memory).not.toContain(KEY)
    expect(lastAudit().reason).toContain('leaked')
    expect(JSON.stringify(lastAudit())).not.toContain(KEY)
  })
})

describe('the reason given for a topic change', () => {
  it.each(['allow', 'propose'] as const)('is stored without secrets (%s)', async (verdict) => {
    state.verdict = verdict
    await writeZtcSharedTopic('guide.md', 'First')
    const reason = `Rotated ${KEY}`
    await topicMethod('bots.shared.topic.write', { name: 'guide.md', content: 'Second', reason })
    await topicMethod('bots.shared.topic.delete', { name: 'guide.md', reason })

    const rows = verdict === 'allow' ? store.listAudits(10) : store.listProposals()
    expect(rows.map((row) => row.reason?.startsWith('Rotated '))).toEqual([true, true])
    expect(JSON.stringify(rows)).not.toContain(KEY)
  })
})
