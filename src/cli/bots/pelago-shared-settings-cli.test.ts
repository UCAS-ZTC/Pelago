// The commands for shared defaults, shared skills and the search over departments: what they send and what they print.
import { resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PELAGO_SHARED_SETTINGS_COMMAND_SPECS } from '../specs/pelago-shared-settings'
import { ZTC_SHARED_DEFAULTS_OWNER_FIELDS } from '../../shared/ztc-bots/ztc-shared-defaults-rights'
import {
  DEFAULT_ZTC_SHARED_BOT_DEFAULTS,
  ZtcSharedSaveDefaultsParams
} from '../../shared/ztc-bots/ztc-shared-defaults-schema'
import { PELAGO_GOVERNANCE_HANDLERS } from './pelago-governance'
import { PELAGO_SHARED_SKILLS_HANDLERS } from './pelago-shared-skills-cli'
import { ZTC_BOT_SHARED_MEMORY_HANDLERS } from './ztc-shared-memory'

type Sent = { method: string; params: Record<string, unknown> }
const HANDLERS = {
  ...PELAGO_GOVERNANCE_HANDLERS,
  ...PELAGO_SHARED_SKILLS_HANDLERS,
  ...ZTC_BOT_SHARED_MEMORY_HANDLERS
}

async function run(
  key: string,
  flags: Record<string, string | boolean>,
  answers: Record<string, unknown>,
  json = false
): Promise<{ sent: Sent[]; text: string }> {
  const out: string[] = []
  vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => void out.push(args.join(' ')))
  const sent: Sent[] = []
  const client = {
    isRemote: false,
    call: async (method: string, params: Record<string, unknown> = {}) => {
      sent.push({ method, params })
      if (!(method in answers)) {
        throw new Error(`Unexpected ${method}`)
      }
      return { result: answers[method] }
    }
  }
  await HANDLERS[key]!({ flags: new Map(Object.entries(flags)), client: client as never, cwd: '/work', json })
  return { sent, text: out.join('\n') }
}

const SHARED = {
  'bots.shared.get': {
    defaults: {
      ...DEFAULT_ZTC_SHARED_BOT_DEFAULTS,
      orgTerminology: { preset: 'custom', companyName: 'Northwind', leadLabel: 'Captain' }
    }
  }
}

afterEach(() => vi.restoreAllMocks())

describe('bot shared-defaults', () => {
  it('has a switch for every field that is not the owner\u2019s, and get names those of the owner', async () => {
    const { text } = await run('bot shared-defaults get', {}, SHARED)
    for (const field of ZTC_SHARED_DEFAULTS_OWNER_FIELDS) {
      expect(text.split('Only the owner changes these')[1], field).toContain(field)
    }
    const { text: json } = await run('bot shared-defaults get', {}, SHARED, true)
    expect(JSON.parse(json).result.ownerOnlyFields).toContain('toolEntranceEnabled')

    const { sent } = await run(
      'bot shared-defaults set',
      {
        agent: 'codex',
        'inherit-soul': 'true', 'inherit-memory': 'true', 'inherit-skills': 'true', 'team-roster': 'true',
        'chief-group-triage': 'true', 'delegation-timeout': '30',
        'web-allow': 'Example.com, docs.example', 'web-block': 'none',
        'combat-memory': 'false', 'combat-memory-daytime': 'true', terms: 'corporate', 'skill-projects': 'shop,r2',
        'digest-mode': 'zero_token', 'daily-digest': 'true'
      },
      {
        ...SHARED,
        'repo.list': { repos: [{ id: 'r1', displayName: 'Shop', path: '/a' }, { id: 'r2', displayName: 'Blog', path: '/b' }] },
        'bots.shared.saveDefaults': { defaults: {} }
      }
    )
    const { params } = sent.at(-1)!
    const { defaults } = ZtcSharedSaveDefaultsParams.parse(params)
    expect(defaults).toMatchObject({
      webAccessAllowedDomains: ['example.com', 'docs.example'],
      webAccessBlockedDomains: [],
      combatMemoryAutoEnabled: false,
      combatMemoryDaytimeCatchup: true,
      orgTerminology: { preset: 'corporate', companyName: 'Northwind' },
      defaultSkillProjects: ['r1', 'r2'],
      operatingDigestMode: 'zero_token',
      operatingDigestSchedule: { dailyEnabled: true }
    })
    const owners: readonly string[] = [...ZTC_SHARED_DEFAULTS_OWNER_FIELDS, 'toolEntranceChosen']
    const ordinary = Object.keys(DEFAULT_ZTC_SHARED_BOT_DEFAULTS).filter((field) => !owners.includes(field))
    expect(Object.keys(defaults).sort()).toEqual(ordinary.sort())
  })

  it.each([
    [{ 'web-block': 'not a domain' }, /not domains: not, a, domain/],
    [{ 'web-allow': ' , ' }, /1 to 100 domains/],
    [{ terms: 'custom' }, /must be one of: pragmatic/],
    [{ 'skill-projects': 'Unknown' }, /no project "Unknown"/],
    [{ 'skill-projects': 'Twin' }, /Several projects are named "Twin"/],
    [{ 'combat-memory': 'maybe' }, /true or false/],
    [{}, /at least one default flag/]
  ])('refuses %j before anything is sent', async (flags, message) => {
    const answers = {
      ...SHARED,
      'repo.list': { repos: [{ id: '1', displayName: 'Twin', path: '/a' }, { id: '2', displayName: 'Twin', path: '/b' }] }
    }
    await expect(run('bot shared-defaults set', flags, answers)).rejects.toThrow(message)
  })

  it('prints a preview as it is, and says when the rules changed in between', async () => {
    const preview = {
      dryRun: true, predictedEffect: 'direct', targetBotName: 'company', targetLabel: '_shared/defaults.json',
      diffSummary: '+1 / -1 lines', diffPreview: '-a\n+b'
    }
    const defaults = await run('bot shared-defaults set', { 'combat-memory': 'false', 'dry-run': true }, { 'bots.shared.saveDefaults': preview })
    expect(defaults.sent[0]!.params.dryRun).toBe(true)
    expect(defaults.text).toContain('[DRY-RUN] target=company (_shared/defaults.json) predictedEffect=direct')
    expect(defaults.text).toContain('-a\n+b')
    const soul = await run(
      'bot shared-soul set',
      { append: 'Be exact.', 'dry-run': true },
      { 'bots.shared.get': { soul: '# Rules\n', soulSignature: 's1' }, 'bots.shared.saveSoul': preview }
    )
    expect(soul.sent.at(-1)!.params).toMatchObject({ dryRun: true, expectedSignature: 's1', text: '# Rules\n\nBe exact.\n' })
    await expect(
      run('bot shared-soul set', { text: 'x' }, { 'bots.shared.saveSoul': { ok: false, conflict: true } })
    ).rejects.toThrow(/nothing was written/)
  })
})

describe('bot shared-skills', () => {
  const files = [{ path: 'SKILL.md', bytes: 20 }]

  it('sends an absolute source and prints what happened', async () => {
    const applied = await run(
      'bot shared-skills add',
      { source: 'drafts/daily', name: 'daily', replace: true, reason: 'why' },
      { 'bots.shared.skills.add': { applied: true, skill: 'daily', files, leftOut: ['.git'], diffSummary: 'create' } }
    )
    expect(applied.sent[0]!.params).toEqual({ source: resolve('/work', 'drafts/daily'), name: 'daily', replace: true, reason: 'why' })
    expect(applied.text).toContain('Added the shared skill "daily" for all employees.')
    expect(applied.text).toContain('Left out: .git')
    const queued = await run(
      'bot shared-skills remove',
      { name: 'daily' },
      { 'bots.shared.skills.remove': { pendingApproval: true, message: 'Waiting for P-1.', skill: 'daily', files, diffSummary: 'remove' } }
    )
    expect(queued.text).toContain('Waiting for P-1.')
    expect(queued.text).not.toContain('Removed')
  })

  it('lists and shows', async () => {
    const entry = { entry: 'daily', name: 'Daily report', description: 'Write it.' }
    const listed = await run('bot shared-skills list', {}, {
      'bots.shared.skills.list': { skills: [entry, { entry: 'old', name: 'old', description: '', problem: 'no_skill_file' }] }
    })
    expect(listed.text).toContain('- daily (Daily report): Write it.')
    expect(listed.text).toContain('- old (no valid SKILL.md')
    const shown = await run('bot shared-skills show', { name: 'daily' }, {
      'bots.shared.skills.show': { ...entry, files, path: 'SKILL.md', content: '# Steps\n' }
    })
    expect(shown.text).toContain('SKILL.md:\n# Steps')
    await expect(run('bot shared-skills add', {}, {})).rejects.toThrow(/Missing --source/)
  })

  it('explains itself in the help of the commands', () => {
    const add = PELAGO_SHARED_SETTINGS_COMMAND_SPECS.find((spec) => spec.path.join(' ') === 'bot shared-skills add')!
    expect(add.notes!.join(' ')).toContain('300000 bytes together')
    const set = PELAGO_SHARED_SETTINGS_COMMAND_SPECS.find((spec) => spec.path.join(' ') === 'bot shared-defaults set')!
    expect(set.notes!.join(' ')).toContain('toolEntranceEnabled')
  })
})

describe('bot shared-memory search --departments', () => {
  const shared = { 'bots.shared.memory.search': { matches: [{ file: 'MEMORY.md', line: '- shared' }] } }

  it('names the department of each hit and what was searched', async () => {
    const found = await run('bot shared-memory search', { query: 'invoice', departments: true }, {
      ...shared,
      'bots.org.departments.memory.search': {
        matches: [{ departmentId: 'd1', department: 'Ops', line: '- invoice' }], searched: ['Ops', 'Web'], unreadable: ['Old']
      }
    })
    expect(found.text).toBe(
      '[MEMORY.md] - shared\n[dept:Ops] - invoice\nDepartments searched: Ops, Web.\nDepartments that could not be read: Old.'
    )
    const none = await run('bot shared-memory search', { query: 'x', departments: true }, {
      'bots.shared.memory.search': { matches: [] },
      'bots.org.departments.memory.search': { matches: [], searched: [], unreadable: [] }
    })
    expect(none.text).toBe('There is no department memory you may read.')
  })

  it('searches no department without the switch', async () => {
    const found = await run('bot shared-memory search', { query: 'invoice' }, shared)
    expect(found.sent.map(({ method }) => method)).toEqual(['bots.shared.memory.search'])
  })
})
