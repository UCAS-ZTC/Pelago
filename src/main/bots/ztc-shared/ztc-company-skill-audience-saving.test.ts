// Setting whom a company skill is meant for through the real company-settings path: rights, approval, record and undo.
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as BotHomeModule from '../bot-home'

const state = vi.hoisted(() => ({ root: '' }))
vi.mock('../bot-home', async () => {
  const actual = await vi.importActual<typeof BotHomeModule>('../bot-home')
  return { ...actual, botsRootFolder: () => state.root }
})
vi.mock('../bot-turn-for', () => ({
  sameSession: (a: string, b: string) => a === b,
  botTurnFor: async () => 'owner'
}))
vi.mock('../pelago-vault/pelago-credential-vault-store', () => ({
  collectAllPelagoCredentialVaultSecrets: async () => []
}))

import { readCollabSharedMemory } from '../../pelago-direct/pelago-direct-collab-memory-ops'
import { ZTC_BOTS_SHARED_METHODS } from '../../runtime/rpc/methods/ztc-bots-shared'
import { attachBotCliAuthToContext } from '../../runtime/rpc/server/bot-cli-auth-tokens'
import {
  applyApprovedPelagoProposal,
  rollbackPelagoAuditRecord
} from '../pelago-org/pelago-governance-executor'
import { inProcessPelagoOrg } from '../pelago-org/pelago-org-ops'
import { PelagoOrgStore } from '../pelago-org/pelago-org-store'
import { SKILL_MARK_FILE } from './ztc-company-skill-audiences'
import { readZtcSharedDefaults, writeZtcSharedDefaults } from './ztc-shared-defaults-and-skills'

const bot = (id: string, org: Record<string, unknown>) => ({
  id, name: id, folder: id, agent: 'pelago-direct', chatSessionId: `sess-${id}`, paused: false, org
})
const BOTS = [
  bot('chief', { role: 'chief', managerBotId: null }),
  bot('anna', { role: 'member', managerBotId: 'chief', departmentId: 'design' })
]

function company() {
  const store = PelagoOrgStore.open(':memory:')
  store.upsertDepartment({ deptId: 'design', name: 'Design' })
  const remote = inProcessPelagoOrg(() => store)
  const runtime = {
    bots: { enabled: () => true, assertEnabled: () => {}, list: () => BOTS },
    listAutomationRuns: () => [],
    notifyBotsChanged: vi.fn(),
    pelagoArtifacts: { listMemoryProvenance: async () => [] },
    lookAround: { botOfLook: () => null, botOfTidyUp: () => null },
    pelagoPipelines: {
      getBoundBotIdForSession: (id: string) =>
        BOTS.find((entry) => entry.chatSessionId === id)?.id ?? null
    },
    pelagoOrg: {
      ...remote,
      findActiveDelegationForSession: async () => null,
      recordAudit: async (input: Parameters<PelagoOrgStore['appendAudit']>[0]) => remote.appendAudit(input)
    }
  } as never
  const call = async (name: string, params: unknown, botId = 'chief') => {
    const context = { runtime, caller: { kind: 'local-cli' } } as never
    attachBotCliAuthToContext(context, { kind: 'session', sessionId: `sess-${botId}` })
    const method = ZTC_BOTS_SHARED_METHODS.find((entry) => entry.name === name)!
    return (await method.handler(params as never, context)) as never as Record<string, unknown>
  }
  const set = (audience: Record<string, unknown>, botId?: string) =>
    call(
      'bots.shared.saveDefaults',
      { defaults: { skillAudiences: [{ departmentIds: [], employeeIds: [], ...audience }] } },
      botId
    )
  return { store, runtime, call, set }
}

const skillFolder = (name: string): string => join(state.root, '_shared', 'skills', name)
const savedFor = async (): Promise<unknown> =>
  (await readZtcSharedDefaults()).skillAudiences?.map(({ mark: _mark, ...entry }) => entry) ?? []
const FOR_DESIGN = { skill: 'figma', departmentIds: ['design'], employeeIds: [] }

beforeEach(async () => {
  state.root = mkdtempSync(join(tmpdir(), 'pelago-skill-audience-'))
  mkdirSync(skillFolder('figma'), { recursive: true })
  writeFileSync(join(skillFolder('figma'), 'SKILL.md'), '---\nname: Figma\ndescription: Hand over\n---\n')
  await writeZtcSharedDefaults({ ...(await readZtcSharedDefaults()), governancePolicy: 'balanced' })
})
afterEach(() => rmSync(state.root, { recursive: true, force: true }))

describe('the chief sets whom a company skill is meant for', () => {
  it('saves it with a plain record, touches no other setting, and it can be undone', async () => {
    const { store, runtime, set } = company()
    const before = await readZtcSharedDefaults()
    await set(FOR_DESIGN)
    expect(await savedFor()).toEqual([FOR_DESIGN])
    const { skillAudiences: _set, ...others } = await readZtcSharedDefaults()
    expect(others).toEqual(before)
    const [audit] = store.listAudits(1)
    expect(audit?.summary).toBe('Set company skills: "Figma" for Design')

    await set({ skill: 'figma', employeeIds: ['anna'] })
    const [second] = store.listAudits(1)
    await rollbackPelagoAuditRecord(runtime, second!)
    expect(await savedFor()).toEqual([FOR_DESIGN])
    expect((await readZtcSharedDefaults()).skillAudiences?.[0]?.mark).toBe(
      readFileSync(join(skillFolder('figma'), SKILL_MARK_FILE), 'utf8').trim()
    )
  })

  it('asks the owner where company settings do, changes nothing before, and applies the yes', async () => {
    await writeZtcSharedDefaults({ ...(await readZtcSharedDefaults()), governancePolicy: 'approval' })
    const { store, runtime, set } = company()
    const answer = await set(FOR_DESIGN)
    expect(answer.pendingApproval).toBe(true)
    expect(await savedFor()).toEqual([])
    expect(existsSync(join(skillFolder('figma'), SKILL_MARK_FILE))).toBe(false)
    const [proposal] = store.listProposals('pending')
    expect(proposal?.summary).toBe('Set company skills: "Figma" for Design')
    await applyApprovedPelagoProposal(runtime, proposal!)
    expect(await savedFor()).toEqual([FOR_DESIGN])
  })

  it('refuses other employees, and a skill, department or employee that is not there', async () => {
    const { set } = company()
    await expect(set(FOR_DESIGN, 'anna')).rejects.toThrow('Chief of Staff')
    await expect(set({ ...FOR_DESIGN, skill: 'nothing' })).rejects.toThrow('no company skill "nothing"')
    await expect(set({ ...FOR_DESIGN, departmentIds: ['gone'] })).rejects.toThrow('no department "gone"')
    await expect(set({ skill: 'figma', employeeIds: ['gone'] })).rejects.toThrow('no employee "gone"')
    expect(await savedFor()).toEqual([])
  })
})

describe('an employee the skill is not meant for', () => {
  it('finds it with the search it has for the company memory, as a tool and as a command', async () => {
    const { runtime, call, set } = company()
    await set(FOR_DESIGN)
    const asTool = await readCollabSharedMemory(runtime, BOTS[0] as never, {
      scope: 'company',
      query: 'hand over a design'
    })
    expect(asTool.skills).toContain(join(skillFolder('figma'), 'SKILL.md'))
    const asCommand = await call('bots.shared.memory.search', { query: 'hand over a design' })
    expect(asCommand.skills).toMatchObject({ found: [{ name: 'Figma' }] })
  })
})

describe('a skill removed by somebody else', () => {
  it('takes its entry out of the settings when they are next read', async () => {
    const { call, set } = company()
    await set(FOR_DESIGN)
    rmSync(skillFolder('figma'), { recursive: true })
    const shown = await call('bots.shared.get', {})
    expect(shown.defaults).not.toHaveProperty('skillAudiences')
    await vi.waitFor(async () => expect(await savedFor()).toEqual([]))
  })

  // As `bot shared-skill remove` and its undo do it: the folder moves aside, and back.
  const removed = (): string => join(state.root, '_shared', 'removed-skills', 'figma-1a2b3c4d')
  const remove = (): void => {
    mkdirSync(join(removed(), '..'), { recursive: true })
    renameSync(skillFolder('figma'), removed())
  }

  it('gets its departments back when the removal is undone, whoever looked at the settings meanwhile', async () => {
    const { call, set } = company()
    await set(FOR_DESIGN)
    remove()
    expect((await call('bots.shared.get', {})).defaults).not.toHaveProperty('skillAudiences')
    await call('bots.shared.saveDefaults', { defaults: { chiefGroupTriage: false } })
    renameSync(removed(), skillFolder('figma'))
    expect((await call('bots.shared.get', {})).defaults).toMatchObject({ skillAudiences: [FOR_DESIGN] })
  })

  it('leaves nothing to a later skill of its name, which can be given to somebody itself', async () => {
    const { call, set } = company()
    await set(FOR_DESIGN)
    remove()
    mkdirSync(skillFolder('figma'))
    writeFileSync(join(skillFolder('figma'), 'SKILL.md'), '---\nname: Figma\ndescription: New\n---\n')
    expect((await call('bots.shared.get', {})).defaults).not.toHaveProperty('skillAudiences')
    const answer = await set({ skill: 'figma', employeeIds: ['anna'] })
    expect(answer.defaults).toMatchObject({ skillAudiences: [{ skill: 'figma', employeeIds: ['anna'] }] })
  })

  it('is byte for byte as it was added once "for whom" is taken back, so that the adding can be undone too', async () => {
    const { store, runtime, set } = company()
    await set(FOR_DESIGN)
    expect(readdirSync(skillFolder('figma'))).toContain(SKILL_MARK_FILE)
    await rollbackPelagoAuditRecord(runtime, store.listAudits(1)[0]!)
    expect(readdirSync(skillFolder('figma'))).toEqual(['SKILL.md'])
    expect(await savedFor()).toEqual([])
  })
})
