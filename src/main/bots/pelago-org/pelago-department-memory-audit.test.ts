// Department memory keeps before and after copies as shared memory does: readable to those who may read the file,
// free of secrets, bounded, and rolled back without losing what others saved since.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../shared/bot-types'
import type { PelagoGovernanceAuditRecord } from '../../../shared/ztc-bots/pelago-governance-contract'
import type * as BotHomeModule from '../bot-home'

const state = vi.hoisted(() => ({ botsRoot: '', vaultSecrets: [] as string[] }))

vi.mock('../bot-home', async (importOriginal) => ({
  ...(await importOriginal<typeof BotHomeModule>()),
  botsRootFolder: () => state.botsRoot
}))
vi.mock('../pelago-vault/pelago-credential-vault-store', () => ({
  collectAllPelagoCredentialVaultSecrets: async () => state.vaultSecrets
}))
vi.mock('./pelago-governance-runtime-auth', () => ({
  authorizePelagoGovernance: vi.fn(async () => ({
    verdict: 'allow',
    actorKind: 'bot',
    actorBot: { id: 'fe', name: 'Frontend' },
    authorizedByBotId: null,
    delegationId: null
  }))
}))

import { PELAGO_DEPARTMENT_AUX_METHODS } from '../../runtime/rpc/methods/pelago-department-aux-methods'
import { PELAGO_ORG_METHODS } from '../../runtime/rpc/methods/pelago-org-methods'
import { attachBotCliAuthToContext } from '../../runtime/rpc/server/bot-cli-auth-tokens'
import { readPelagoDepartmentMemory, writePelagoDepartmentMemory } from './pelago-department-memory'
import { departmentMemorySnapshot } from './pelago-department-memory-snapshot'
import { rollbackPelagoAuditRecord } from './pelago-governance-rollback'
import { inProcessPelagoOrg } from './pelago-org-ops'
import { PelagoOrgStore } from './pelago-org-store'
import { decideAndApplyPelagoProposal } from './pelago-proposal-decision'

const KEY = ['vault', 'only', 'value', '4815162342'].join('-')
const START = '# Core\n\n- 2026-11-01 Ship on Mondays.\n'
let store: PelagoOrgStore

const bot = (id: string, org: Bot['org']) =>
  ({ id, name: id, agent: 'pelago-direct', paused: false, chatSessionId: `sess-${id}`, org }) as Bot
const BOTS = [
  bot('chief', { role: 'chief' } as Bot['org']),
  bot('fe', { role: 'member', departmentId: 'dept-core' } as Bot['org']),
  bot('ads', { role: 'member', departmentId: 'dept-ads' } as Bot['org'])
]

beforeEach(async () => {
  state.botsRoot = mkdtempSync(join(tmpdir(), 'pelago-dept-audit-'))
  state.vaultSecrets = []
  store = PelagoOrgStore.open(':memory:')
  store.upsertDepartment({ deptId: 'dept-core', name: 'Core' })
  store.upsertDepartment({ deptId: 'dept-ads', name: 'Ads' })
  await writePelagoDepartmentMemory('dept-core', START)
})

afterEach(() => {
  store.dispose()
  rmSync(state.botsRoot, { recursive: true, force: true })
})

function makeRuntime(): never {
  return {
    bots: { enabled: () => true, list: () => BOTS },
    lookAround: { botOfLook: () => null, botOfTidyUp: () => null },
    pelagoPipelines: {
      getBoundBotIdForSession: (sessionId: string) =>
        BOTS.find((entry) => entry.chatSessionId === sessionId)?.id ?? null
    },
    notifyBotsChanged: vi.fn(),
    pelagoOrg: {
      ...inProcessPelagoOrg(() => store),
      decideProposalWithScreenAskId: undefined,
      decideProposal: async (id: string, decision: 'approved' | 'rejected') =>
        store.decideProposal(id, decision),
      notifyProposalDecided: vi.fn(),
      findActiveDelegationForSession: async () => null,
      recordAudit: async (input: Parameters<PelagoOrgStore['appendAudit']>[0]) =>
        store.appendAudit(input)
    }
  } as never
}

const save = (text: string) =>
  PELAGO_DEPARTMENT_AUX_METHODS.find(
    (method) => method.name === 'bots.org.departments.memory.save'
  )!.handler(
    { deptId: 'dept-core', text, reason: `Because of ${KEY}` } as never,
    { runtime: makeRuntime() } as never
  )

async function append(text: string): Promise<void> {
  const { proposalId } = store.createProposal({
    actorBotId: 'fe',
    actorBotName: 'Frontend',
    authorizedByBotId: null,
    delegationId: null,
    action: 'department.memory.set',
    targetId: 'dept-core',
    summary: 'Update department MEMORY.md for "Core"',
    reason: null,
    payloadJson: JSON.stringify({ deptId: 'dept-core', op: 'append', text })
  })
  const decided = await decideAndApplyPelagoProposal(makeRuntime(), { proposalId, decision: 'approved' })
  expect(decided.ok).toBe(true)
}

const lastAudit = (): PelagoGovernanceAuditRecord => store.listAudits(1)[0]!
const read = () => readPelagoDepartmentMemory('dept-core')

async function auditSeenBy(botId: string): Promise<PelagoGovernanceAuditRecord> {
  const context = { runtime: makeRuntime(), caller: { kind: 'local-cli' as const } } as never
  attachBotCliAuthToContext(context, { kind: 'session', sessionId: `sess-${botId}` })
  const orgState = PELAGO_ORG_METHODS.find((method) => method.name === 'bots.org.state')!
  const result = (await orgState.handler({} as never, context)) as {
    recentAudits: PelagoGovernanceAuditRecord[]
  }
  return result.recentAudits.find((entry) => entry.action === 'department.memory.set')!
}

describe('department memory audits', () => {
  it('shows both copies to whoever may read the file, and to nobody else', async () => {
    await save(`${START}- Two reviewers.\n`)
    for (const reader of ['chief', 'fe']) {
      const seen = await auditSeenBy(reader)
      expect(JSON.parse(seen.beforeJson!)).toEqual({ deptId: 'dept-core', text: START })
      expect(JSON.parse(seen.afterJson!).text).toContain('Two reviewers.')
    }
    expect(await auditSeenBy('ads')).toMatchObject({ beforeJson: null, afterJson: null })
  })

  it('keeps the whole text of an approved one-line addition too', async () => {
    await append('Two reviewers.')
    const audit = lastAudit()
    expect(JSON.parse(audit.beforeJson!)).toMatchObject({ op: 'append', text: START })
    expect(JSON.parse(audit.afterJson!).text).toBe(await read())
    await rollbackPelagoAuditRecord(makeRuntime(), audit)
    expect((await read()).trim()).toBe(START.trim())
  })

  it('stores no secret, and one elsewhere in the file does not stop taking a line back out', async () => {
    state.vaultSecrets = [KEY]
    await writePelagoDepartmentMemory('dept-core', `${START}- Old key ${KEY}\n`)
    await append('Two reviewers.')
    const added = lastAudit()
    expect(`${added.beforeJson}${added.afterJson}`).not.toContain(KEY)
    await rollbackPelagoAuditRecord(makeRuntime(), added)
    expect(await read()).toContain(KEY)
    expect(await read()).not.toContain('Two reviewers.')

    await save(START)
    const replaced = lastAudit()
    expect(JSON.stringify(replaced)).not.toContain(KEY)
    // Writing the scrubbed copy back would put a placeholder where the key was.
    await expect(rollbackPelagoAuditRecord(makeRuntime(), replaced)).rejects.toThrow()
    expect(await read()).toBe(START)
  })

  it('rolls back only its own change when others saved since', async () => {
    await save(`${START}- 2026-12-01 Two reviewers.\n`)
    const audit = lastAudit()
    await writePelagoDepartmentMemory('dept-core', `${await read()}- 2026-12-02 Owner note.\n`)
    await rollbackPelagoAuditRecord(makeRuntime(), audit)
    expect(await read()).toContain('Owner note.')
    expect(await read()).toContain('Ship on Mondays.')
    expect(await read()).not.toContain('Two reviewers.')
  })

  it('leaves out a text over the limit shared memory has', () => {
    expect(departmentMemorySnapshot('d', 'x'.repeat(500_000)).text).toHaveLength(500_000)
    expect(departmentMemorySnapshot('d', 'x'.repeat(500_001))).toEqual({ deptId: 'd' })
  })
})
