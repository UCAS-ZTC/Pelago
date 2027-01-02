// Shared skills by command: adding, showing, removing and taking back, on real files, the real org store and the
// real permission checks, with every refusal.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../shared/bot-types'
import type {
  PelagoSharedSkillChangeResult,
  PelagoSharedSkillEntry,
  PelagoSharedSkillShowResult
} from '../../../shared/ztc-bots/pelago-shared-skill-contract'
import type * as BotHomeModule from '../bot-home'

const state = vi.hoisted(() => ({
  root: null as string | null,
  turnFor: 'owner' as 'owner' | 'someone_else' | 'none'
}))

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
  botTurnFor: async () => state.turnFor
}))

import { PELAGO_SHARED_SKILLS_METHODS } from '../../runtime/rpc/methods/pelago-shared-skills-methods'
import { writeZtcSharedDefaults } from '../ztc-shared/ztc-shared-defaults-and-skills'
import { rollbackPelagoAuditRecord } from './pelago-governance-executor'
import { decideAndApplyPelagoProposal } from './pelago-proposal-decision'
import {
  callMethod,
  createSharedBrainCompany,
  type SharedBrainCompany,
  type TurnKind
} from './pelago-shared-brain.test-fixture'

const SKILL = '---\nname: Daily report\ndescription: Write the daily report.\n---\n\n# Steps\n\nRead the numbers.\n'

let company: SharedBrainCompany

const add = (params: Record<string, unknown>, context = company.employee('chief')) =>
  callMethod<PelagoSharedSkillChangeResult>(
    PELAGO_SHARED_SKILLS_METHODS,
    'bots.shared.skills.add',
    params,
    context
  )
const remove = (params: Record<string, unknown>, context = company.employee('chief')) =>
  callMethod<PelagoSharedSkillChangeResult>(
    PELAGO_SHARED_SKILLS_METHODS,
    'bots.shared.skills.remove',
    params,
    context
  )
const show = (params: Record<string, unknown>, context = company.employee('member')) =>
  callMethod<PelagoSharedSkillShowResult>(
    PELAGO_SHARED_SKILLS_METHODS,
    'bots.shared.skills.show',
    params,
    context
  )
const list = async (context = company.employee('member')) =>
  (
    await callMethod<{ skills: PelagoSharedSkillEntry[] }>(
      PELAGO_SHARED_SKILLS_METHODS,
      'bots.shared.skills.list',
      {},
      context
    )
  ).skills

const pool = (...parts: string[]): string => join(company.root, '_shared', 'skills', ...parts)
const poolNames = (): string[] => (existsSync(pool()) ? readdirSync(pool()) : [])
const linkOf = (bot: string): string =>
  join(company.root, bot, '.agents', 'skills', 'ztc-shared-daily-report')
const draft = (): string => join(company.root, 'chief', 'drafts', 'daily-report')

beforeEach(async () => {
  state.turnFor = 'owner'
  company = createSharedBrainCompany((root) => {
    state.root = root
  })
  await writeZtcSharedDefaults({ governancePolicy: 'balanced' })
  company.write({
    'chief/drafts/daily-report/SKILL.md': SKILL,
    'chief/drafts/daily-report/references/format.md': 'One page.\r\n',
    'chief/drafts/daily-report/.git/config': '[core]\n'
  })
})

afterEach(() => company.dispose())

describe('shared skills by command', () => {
  it('adds a folder for all employees, shows it, removes it, and the audit record brings it back', async () => {
    const added = await add({ source: draft() })
    expect(added).toMatchObject({ applied: true, skill: 'daily-report', leftOut: ['.git'] })
    expect(readFileSync(pool('daily-report', 'references', 'format.md'), 'utf8')).toBe('One page.\r\n')
    expect(existsSync(pool('daily-report', '.git'))).toBe(false)
    expect(existsSync(join(linkOf('member'), 'SKILL.md'))).toBe(true)
    expect(existsSync(linkOf('loner'))).toBe(false)
    expect(await list()).toEqual([
      { entry: 'daily-report', name: 'Daily report', description: 'Write the daily report.' }
    ])
    const shown = await show({ name: 'daily-report' })
    expect(shown.content).toBe(SKILL)
    expect(shown.files.map((file) => file.path)).toEqual(['references/format.md', 'SKILL.md'])
    expect((await show({ name: 'daily-report', path: 'references/format.md' })).content).toBe('One page.\r\n')

    const removed = await remove({ name: 'daily-report', reason: 'not needed' })
    expect(removed.applied).toBe(true)
    expect(poolNames()).toEqual([])
    expect(existsSync(linkOf('member'))).toBe(false)
    const [removal, addition] = company.store.listAudits(5)
    expect(removal).toMatchObject({
      auditId: removed.auditId,
      action: 'shared_skill.edit',
      actorBotId: 'chief',
      reason: 'not needed',
      summary: 'Removed shared skill "daily-report" (2 files)'
    })
    expect(addition!.summary).toBe('Created shared skill "daily-report" (2 files)')

    await rollbackPelagoAuditRecord(company.runtime, removal!)
    expect(readFileSync(pool('daily-report', 'SKILL.md'), 'utf8')).toBe(SKILL)
    expect(existsSync(join(linkOf('member'), 'SKILL.md'))).toBe(true)
    await rollbackPelagoAuditRecord(company.runtime, addition!)
    expect(poolNames()).toEqual([])
  })

  it('takes one text file as the skill, and replaces only when told to', async () => {
    company.write({ 'chief/weekly.md': SKILL.replace('Daily', 'Weekly') })
    const source = join(company.root, 'chief', 'weekly.md')
    await add({ source, name: 'daily-report' })
    await expect(add({ source: draft() })).rejects.toThrow(/already a shared skill "daily-report"/)
    await add({ source: draft(), replace: true })
    expect(readFileSync(pool('daily-report', 'SKILL.md'), 'utf8')).toBe(SKILL)
    const [replacement, first] = company.store.listAudits(5)
    await expect(rollbackPelagoAuditRecord(company.runtime, first!)).rejects.toThrow(/changed again/)
    await rollbackPelagoAuditRecord(company.runtime, replacement!)
    expect(readFileSync(pool('daily-report', 'SKILL.md'), 'utf8')).toContain('Weekly report')
  })

  it('shows a preview and changes nothing', async () => {
    const preview = await add({ source: draft(), dryRun: true })
    expect(preview).toMatchObject({ dryRun: true, predictedEffect: 'direct' })
    expect(preview.diffPreview).toContain('+Read the numbers.')
    expect(poolNames()).toEqual([])
    await add({ source: draft() })
    const removal = await remove(
      { name: 'daily-report', dryRun: true },
      company.employee('chief', 'scheduled_task')
    )
    expect(removal).toMatchObject({ dryRun: true, predictedEffect: 'staged_approval' })
    expect(removal.diffPreview).toContain('-Read the numbers.')
    expect(poolNames()).toEqual(['daily-report'])
    expect(company.store.listAudits(5)).toHaveLength(1)
    expect(company.store.listProposals()).toHaveLength(0)
  })

  it.each<[string, TurnKind, 'balanced' | 'approval']>([
    ['by the clock', 'scheduled_task', 'balanced'],
    ['after reading a website', 'external_web_read', 'balanced'],
    ['when the owner wants to approve everything', 'owner_in_chat', 'approval']
  ])('puts the chief\u2019s change on a sheet %s, and the yes carries it out', async (_label, turn, policy) => {
    await writeZtcSharedDefaults({ governancePolicy: policy })
    const queued = await add({ source: draft() }, company.employee('chief', turn))
    expect(queued.pendingApproval).toBe(true)
    expect(poolNames()).toEqual([])
    const { proposalId } = company.store.listProposals('pending')[0]!
    for (const origin of ['im-bridge', 'paired-device'] as const) {
      await expect(
        decideAndApplyPelagoProposal(company.runtime, { proposalId, decision: 'approved', origin })
      ).rejects.toThrow(/desktop host/)
    }
    // The draft may change after the request; what the owner saw is what is written.
    company.write({ 'chief/drafts/daily-report/SKILL.md': 'something else' })
    const decided = await decideAndApplyPelagoProposal(company.runtime, {
      proposalId,
      decision: 'approved'
    })
    expect(decided.ok).toBe(true)
    expect(readFileSync(pool('daily-report', 'SKILL.md'), 'utf8')).toBe(SKILL)
    const audit = company.store.listAudits(1)[0]!
    expect(audit).toMatchObject({ action: 'shared_skill.edit', actorBotId: 'chief' })
    await rollbackPelagoAuditRecord(company.runtime, audit)
    expect(poolNames()).toEqual([])
  })

  it('refuses a yes when the skill changed after the request', async () => {
    await add({ source: draft() })
    await remove({ name: 'daily-report' }, company.employee('chief', 'scheduled_task'))
    company.write({ '_shared/skills/daily-report/SKILL.md': `${SKILL}New line.\n` })
    const { proposalId } = company.store.listProposals('pending')[0]!
    await expect(
      decideAndApplyPelagoProposal(company.runtime, { proposalId, decision: 'approved' })
    ).rejects.toThrow(/changed after this request/)
    expect(poolNames()).toEqual(['daily-report'])
  })

  it('sends everybody else to the chief, and refuses strangers, look-arounds and bare commands', async () => {
    await add({ source: draft() })
    const audits = company.store.listAudits(20).length
    company.write({ 'lead/x/SKILL.md': SKILL, 'member/x/SKILL.md': SKILL })
    for (const bot of ['lead', 'member']) {
      const source = join(company.root, bot, 'x')
      await expect(add({ source }, company.employee(bot))).rejects.toThrow(/Chief of Staff/)
      await expect(add({ source, dryRun: true }, company.employee(bot))).rejects.toThrow(/Chief of Staff/)
      await expect(remove({ name: 'daily-report' }, company.employee(bot))).rejects.toThrow(/Chief of Staff/)
    }
    await expect(remove({ name: 'daily-report' }, company.localCli())).rejects.toThrow(/desktop host/)
    company.setLookSession('sess-chief')
    await expect(remove({ name: 'daily-report' })).rejects.toThrow(/look-around/i)
    company.setLookSession(null)
    state.turnFor = 'someone_else'
    await expect(remove({ name: 'daily-report' })).rejects.toThrow(/externally triggered/)
    expect(company.store.listProposals()).toHaveLength(0)
    expect(company.store.listAudits(20)).toHaveLength(audits)
    expect(poolNames()).toEqual(['daily-report'])
  })

  it('always asks the owner when an employee acts on a permission the chief passed on', async () => {
    await writeZtcSharedDefaults({ governancePolicy: 'autonomous' })
    company.write({ 'member/x/SKILL.md': SKILL })
    company.setDelegation({
      delegationId: 'D-1', issuerBotId: 'chief', assigneeBotId: 'member', grantScopes: ['manage_shared_hub']
    })
    const queued = await add({ source: join(company.root, 'member', 'x') }, company.employee('member'))
    expect(queued.pendingApproval).toBe(true)
    expect(poolNames()).toEqual([])
  })

  it('lets the owner remove in the window, with an audit entry, and shows nothing to whoever does not inherit', async () => {
    await add({ source: draft() })
    await expect(show({ name: 'daily-report' }, company.employee('loner'))).rejects.toThrow(/turned off/)
    await expect(show({ name: '../../chief' })).rejects.toThrow(/no shared skill/)
    await expect(add({ source: draft() }, company.desktop())).rejects.toThrow(/New Skill/)
    await remove({ name: 'daily-report' }, company.desktop())
    expect(company.store.listAudits(1)[0]).toMatchObject({ actorKind: 'owner', action: 'shared_skill.edit' })
    expect(poolNames()).toEqual([])
  })
})

describe('what cannot become a shared skill', () => {
  const key = ['sk', 'proj', 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6'].join('-')

  it.each<[string, Record<string, string | Buffer>, RegExp]>([
    ['a folder without SKILL.md', { 'chief/s/readme.md': 'x' }, /no SKILL\.md/],
    ['a SKILL.md without name and description', { 'chief/s/SKILL.md': '# Steps\n' }, /name and description/],
    ['a password or key', { 'chief/s/SKILL.md': SKILL, 'chief/s/run.sh': `export KEY=${key}\n` }, /run\.sh: /],
    ['a binary file', { 'chief/s/SKILL.md': SKILL, 'chief/s/a.bin': Buffer.from([0, 1, 2]) }, /a\.bin.*text/],
    ['text that is not UTF-8', { 'chief/s/SKILL.md': SKILL, 'chief/s/a.txt': Buffer.from([0xb0, 0xa1]) }, /a\.txt.*UTF-8/],
    ['a file that is too large', { 'chief/s/SKILL.md': SKILL, 'chief/s/big.md': 'x'.repeat(100_001) }, /big\.md.*100000/],
    [
      'too much text together',
      { 'chief/s/SKILL.md': SKILL, ...Object.fromEntries([1, 2, 3, 4].map((n) => [`chief/s/${n}.md`, 'x'.repeat(90_000)])) },
      /300000 bytes/
    ],
    [
      'too many files',
      { 'chief/s/SKILL.md': SKILL, ...Object.fromEntries(Array.from({ length: 51 }, (_, n) => [`chief/s/f${n}.md`, 'x'])) },
      /more than 50 files/
    ],
    ['a name Windows reserves', { 'chief/s/SKILL.md': SKILL, 'chief/s/nul.txt': 'x' }, /nul\.txt/]
  ])('refuses %s', async (_label, files, message) => {
    company.write(files)
    await expect(add({ source: join(company.root, 'chief', 's') })).rejects.toThrow(message)
    expect(poolNames()).toEqual([])
    expect(company.store.listProposals()).toHaveLength(0)
  })

  it('refuses places the employee may not read, the folders of agent programs, and its whole home', async () => {
    company.write({
      'outside/s/SKILL.md': SKILL,
      'chief/.claude/skills/s/SKILL.md': SKILL,
      'chief/work/.agents/skills/s/SKILL.md': SKILL,
      'chief/work/.codex/s/SKILL.md': SKILL,
      'chief/work/.cursor/s.md': SKILL,
      'chief/SKILL.md': SKILL
    })
    const at = (...parts: string[]): string => join(company.root, ...parts)
    await expect(add({ source: at('outside', 's') })).rejects.toThrow()
    await expect(add({ source: `${at('chief')}/../outside/s` })).rejects.toThrow()
    await expect(add({ source: 'drafts/daily-report' })).rejects.toThrow(/absolute/)
    await expect(add({ source: at('chief', 'nothing') })).rejects.toThrow()
    for (const source of [
      at('chief', '.claude', 'skills', 's'),
      at('chief', 'work', '.agents', 'skills', 's'),
      at('chief', 'work', '.codex', 's'),
      at('chief', 'work', '.cursor', 's.md')
    ]) {
      await expect(add({ source, name: 's' }), source).rejects.toThrow(/belong to those programs/)
    }
    await expect(add({ source: at('chief') })).rejects.toThrow(/whole work folder/)
    for (const name of ['../x', 'a/b', 'nul', 'With Space']) {
      await expect(add({ source: draft(), name }), name).rejects.toThrow(/cannot be used/)
    }
    expect(poolNames()).toEqual([])
  })

  it('never follows a link: not in the folder, not as the folder, not in the pool', async () => {
    company.write({ 'outside/s/SKILL.md': SKILL, 'outside/secret.md': 'private' })
    const link = (from: string, to: string): void => symlinkSync(join(company.root, from), join(company.root, to), 'junction')
    link('outside/s', 'chief/linked')
    await expect(add({ source: join(company.root, 'chief', 'linked') })).rejects.toThrow()
    link('outside', 'chief/drafts/daily-report/more')
    await expect(add({ source: draft() })).rejects.toThrow(/"more" is a link/)

    mkdirSync(pool(), { recursive: true })
    link('outside/s', '_shared/skills/team')
    expect(await list()).toEqual([{ entry: 'team', name: 'team', description: '', problem: 'link' }])
    await expect(show({ name: 'team' })).rejects.toThrow(/link to another folder/)
    await remove({ name: 'team' })
    expect(poolNames()).toEqual([])
    expect(readFileSync(join(company.root, 'outside', 's', 'SKILL.md'), 'utf8')).toBe(SKILL)
    await rollbackPelagoAuditRecord(company.runtime, company.store.listAudits(1)[0]!)
    expect(poolNames()).toEqual(['team'])
  })

  it('touches nothing when the whole pool is a link to another place', async () => {
    rmSync(pool(), { recursive: true, force: true })
    mkdirSync(join(company.root, 'owners-own'))
    symlinkSync(join(company.root, 'owners-own'), pool(), 'junction')
    await expect(add({ source: draft() })).rejects.toThrow(/link to another place/)
    await expect(list()).rejects.toThrow(/link to another place/)
    expect(readdirSync(join(company.root, 'owners-own'))).toEqual([])
  })
})
