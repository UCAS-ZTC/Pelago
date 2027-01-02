// The chief's changes of the shared defaults, the previews, and the search over departments, on real files, the real
// org store and the real permission checks.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../shared/bot-types'
import type { PelagoDepartmentMemorySearchResult } from '../../../shared/ztc-bots/pelago-department-memory-search'
import { ZTC_SHARED_DEFAULTS_OWNER_FIELDS } from '../../../shared/ztc-bots/ztc-shared-defaults-rights'
import type * as BotHomeModule from '../bot-home'

const state = vi.hoisted(() => ({ root: null as string | null }))

vi.mock('../bot-home', async () => {
  const actual = await vi.importActual<typeof BotHomeModule>('../bot-home')
  return {
    ...actual,
    botsRootFolder: () => state.root ?? actual.botsRootFolder(),
    botHomeFolder: (bot: Pick<Bot, 'folder'>, botsRoot?: string) =>
      actual.botHomeFolder(bot, botsRoot ?? state.root ?? actual.botsRootFolder())
  }
})
vi.mock('../bot-turn-for', () => ({
  sameSession: (a: string, b: string) => a === b,
  botTurnFor: async () => 'owner'
}))

import { PELAGO_DEPARTMENT_AUX_METHODS } from '../../runtime/rpc/methods/pelago-department-aux-methods'
import { ZTC_BOTS_SHARED_METHODS } from '../../runtime/rpc/methods/ztc-bots-shared'
import { readZtcSharedSnapshot, writeZtcSharedSoul } from '../ztc-shared/ztc-shared-bot-store'
import { readZtcSharedDefaults, writeZtcSharedDefaults } from '../ztc-shared/ztc-shared-defaults-and-skills'
import { writePelagoDepartmentMemory } from './pelago-department-memory'
import { rollbackPelagoAuditRecord } from './pelago-governance-executor'
import { decideAndApplyPelagoProposal } from './pelago-proposal-decision'
import {
  callMethod,
  createSharedBrainCompany,
  type SharedBrainCompany
} from './pelago-shared-brain.test-fixture'

type Saved = { pendingApproval?: boolean; dryRun?: boolean; predictedEffect?: string; diffPreview?: string; conflict?: boolean }

let company: SharedBrainCompany

const saveDefaults = (
  defaults: Record<string, unknown>,
  context = company.employee('chief'),
  more: Record<string, unknown> = {}
) => callMethod<Saved>(ZTC_BOTS_SHARED_METHODS, 'bots.shared.saveDefaults', { defaults, ...more }, context)
const saveSoul = (params: Record<string, unknown>, context = company.employee('chief')) =>
  callMethod<Saved>(ZTC_BOTS_SHARED_METHODS, 'bots.shared.saveSoul', params, context)
const search = (query: string, context: never) =>
  callMethod<PelagoDepartmentMemorySearchResult>(
    PELAGO_DEPARTMENT_AUX_METHODS,
    'bots.org.departments.memory.search',
    { query },
    context
  )
const sharedFile = (name: string): string => readFileSync(join(company.root, '_shared', name), 'utf8')

const CHIEF_CHANGES = {
  webAccessAllowedDomains: ['example.com'],
  webAccessBlockedDomains: ['ads.example'],
  combatMemoryAutoEnabled: false,
  combatMemoryDaytimeCatchup: false,
  orgTerminology: { preset: 'corporate' },
  operatingDigestMode: 'zero_token',
  operatingDigestSchedule: { dailyEnabled: true }
}

beforeEach(async () => {
  company = createSharedBrainCompany((root) => {
    state.root = root
  })
  await writeZtcSharedDefaults({ governancePolicy: 'balanced' })
})

afterEach(() => company.dispose())

describe('shared defaults by command', () => {
  it('lets the chief change web domains, work memory, terms and skill projects when the owner asks', async () => {
    const before = await readZtcSharedDefaults()
    const saved = await saveDefaults({ ...CHIEF_CHANGES, defaultSkillProjects: ['repo-1'] })
    expect(saved.pendingApproval).toBeFalsy()
    expect(await readZtcSharedDefaults()).toMatchObject({ ...CHIEF_CHANGES, defaultSkillProjects: ['repo-1'] })
    await rollbackPelagoAuditRecord(company.runtime, company.store.listAudits(1)[0]!)
    expect(await readZtcSharedDefaults()).toEqual(before)
  })

  it('puts the same change on a sheet by the clock and after reading a website', async () => {
    for (const turn of ['scheduled_task', 'external_web_read'] as const) {
      for (const [field, value] of Object.entries(CHIEF_CHANGES)) {
        const saved = await saveDefaults({ [field]: value }, company.employee('chief', turn))
        expect(saved.pendingApproval, `${turn} ${field}`).toBe(true)
      }
    }
    expect((await readZtcSharedDefaults()).webAccessBlockedDomains).toEqual([])
    const pending = company.store.listProposals('pending')
    expect(pending).toHaveLength(Object.keys(CHIEF_CHANGES).length * 2)
    const domains = pending.find((entry) => entry.payloadJson.includes('"webAccessBlockedDomains":["ads.example"]'))!
    await decideAndApplyPelagoProposal(company.runtime, { proposalId: domains.proposalId, decision: 'approved' })
    expect((await readZtcSharedDefaults()).webAccessBlockedDomains).toEqual(['ads.example'])
  })

  it('sends everybody else to the chief, also with a permission passed on and in autonomous mode', async () => {
    await writeZtcSharedDefaults({ governancePolicy: 'autonomous' })
    company.setDelegation({
      delegationId: 'D-1', issuerBotId: 'chief', assigneeBotId: 'member', grantScopes: ['manage_shared_hub']
    })
    for (const bot of ['lead', 'member']) {
      for (const [field, value] of Object.entries(CHIEF_CHANGES)) {
        await expect(saveDefaults({ [field]: value }, company.employee(bot)), `${bot} ${field}`).rejects.toThrow(/Chief of Staff/)
      }
    }
    expect(company.store.listProposals()).toHaveLength(0)
  })

  it('keeps every field of the owner with the owner, and names it', async () => {
    const values: Record<(typeof ZTC_SHARED_DEFAULTS_OWNER_FIELDS)[number], unknown> = {
      toolEntranceEnabled: true,
      governancePolicy: 'autonomous',
      defaultPermissionMode: 'full-access',
      defaultGoogleEnabled: false,
      defaultHostMcpEnabled: false,
      defaultWebAccessEnabled: false,
      linkAllLocalProjects: true
    }
    const before = sharedFile('defaults.json')
    for (const field of ZTC_SHARED_DEFAULTS_OWNER_FIELDS) {
      for (const dryRun of [false, true]) {
        await expect(
          saveDefaults({ [field]: values[field], chiefGroupTriage: false }, company.employee('chief'), { dryRun }),
          field
        ).rejects.toThrow(new RegExp(`human owner.*${field}`))
      }
    }
    expect(sharedFile('defaults.json')).toBe(before)
    await saveDefaults({ toolEntranceEnabled: true }, company.desktop())
    expect((await readZtcSharedDefaults()).toolEntranceEnabled).toBe(true)
  })
})

describe('previews', () => {
  it('show the change of the defaults and the rules, and change nothing', async () => {
    await writeZtcSharedSoul('# Rules\n\nBe brief.\n')
    const files = [sharedFile('defaults.json'), sharedFile('SOUL.md')]
    const defaults = await saveDefaults({ webAccessBlockedDomains: ['ads.example'] }, undefined, { dryRun: true })
    expect(defaults).toMatchObject({ dryRun: true, predictedEffect: 'direct' })
    expect(defaults.diffPreview).toContain('+    "ads.example"')
    const soul = await saveSoul(
      { text: '# Rules\n\nBe exact.\n', dryRun: true },
      company.employee('chief', 'scheduled_task')
    )
    expect(soul).toMatchObject({ dryRun: true, predictedEffect: 'staged_approval' })
    expect(soul.diffPreview).toContain('-Be brief.')
    expect(soul.diffPreview).toContain('+Be exact.')
    expect([sharedFile('defaults.json'), sharedFile('SOUL.md')]).toEqual(files)
    expect(company.store.listAudits(5)).toHaveLength(0)
    expect(company.store.listProposals()).toHaveLength(0)
  })

  it('ask for the same rights as the change, and notice a file changed in between', async () => {
    await writeZtcSharedSoul('# Rules\n')
    for (const bot of ['lead', 'member']) {
      await expect(saveSoul({ text: 'x', dryRun: true }, company.employee(bot))).rejects.toThrow(/Chief of Staff/)
      await expect(
        saveDefaults({ chiefGroupTriage: false }, company.employee(bot), { dryRun: true })
      ).rejects.toThrow(/Chief of Staff/)
    }
    const stale = await saveSoul({ text: '# Rules\n\nx\n', expectedSignature: 'old', dryRun: true })
    expect(stale.conflict).toBe(true)
    const key = ['sk', 'proj', 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6'].join('-')
    await expect(saveSoul({ text: `Use ${key}`, dryRun: true })).rejects.toThrow()
    expect((await readZtcSharedSnapshot()).soul).toBe('# Rules\n')
  })
})

describe('search over departments', () => {
  beforeEach(async () => {
    await writePelagoDepartmentMemory('dept-eng', '# Notes\n- Invoice service runs at night.\n')
    await writePelagoDepartmentMemory('dept-web', '- Invoice page uses the new layout.\n- Other line\n')
    await writePelagoDepartmentMemory('dept-ops', '- Invoice 7 was paid.\n')
  })
  const names = (found: PelagoDepartmentMemorySearchResult): string[] =>
    found.matches.map((match) => match.department).sort()

  it('gives the chief all departments, a manager those they lead, a member their own, and others none', async () => {
    const all = ['Engineering', 'Operations', 'Web']
    expect(names(await search('Invoice', company.employee('chief')))).toEqual(all)
    expect(names(await search('Invoice', company.desktop()))).toEqual(all)
    const led = await search('Invoice', company.employee('lead'))
    expect(names(led)).toEqual(['Engineering', 'Web'])
    expect([...led.searched].sort()).toEqual(['Engineering', 'Web'])
    expect((await search('Invoice', company.employee('member'))).matches).toEqual([
      { departmentId: 'dept-ops', department: 'Operations', line: '- Invoice 7 was paid.' }
    ])
    expect(await search('Invoice', company.employee('loner'))).toEqual({ matches: [], searched: [], unreadable: [] })
  })

  it('searches more departments than a folder list shows, and refuses a command nobody is known to run', async () => {
    for (let n = 1; n <= 25; n += 1) {
      company.store.upsertDepartment({ deptId: `dept-${n}`, name: `Team ${n}` })
    }
    await writePelagoDepartmentMemory('dept-25', '- Invoice template changed.\n')
    const found = await search('Invoice', company.employee('chief'))
    expect(names(found)).toContain('Team 25')
    expect(found.searched).toHaveLength(28)
    await expect(search('Invoice', company.employee('nobody'))).rejects.toThrow(/owner and employees/)
    const plugin = { runtime: company.runtime, caller: { kind: 'desktop' }, plugin: { id: 'p' } } as never
    await expect(search('Invoice', plugin)).rejects.toThrow(/owner and employees/)
  })
})
