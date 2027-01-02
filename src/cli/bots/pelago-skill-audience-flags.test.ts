// `pelago bot shared-defaults set --skill ... --skill-for ...` from the typed words to what is sent.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { normalizeCommandPositionals, parseArgs, validateCommandAndFlags } from '../arguments/args'
import { PELAGO_ORG_COMMAND_SPECS } from '../specs/pelago-org'
import { PELAGO_GOVERNANCE_HANDLERS } from './pelago-governance'

async function sent(...words: string[]): Promise<unknown> {
  const parsed = normalizeCommandPositionals(
    PELAGO_ORG_COMMAND_SPECS,
    parseArgs(['bot', 'shared-defaults', 'set', ...words])
  )
  validateCommandAndFlags(PELAGO_ORG_COMMAND_SPECS, parsed)
  const answers: Record<string, unknown> = {
    'bots.shared.get': { sharedSkills: [{ entry: 'figma-handoff', name: 'Figma Handoff' }] },
    'bots.org.state': {
      departments: [
        { deptId: 'd-1', name: '\u8bbe\u8ba1\u90e8' },
        { deptId: 'd-2', name: 'Anna' }
      ]
    },
    'bots.list': { bots: [{ id: 'b-1', name: 'Anna' }, { id: 'b-2', name: 'Carl' }] },
    'bots.shared.saveDefaults': { defaults: {} }
  }
  let saved: unknown
  await PELAGO_GOVERNANCE_HANDLERS['bot shared-defaults set']!({
    flags: parsed.flags,
    json: false,
    client: {
      call: async (method: string, params: { defaults?: unknown }) => {
        saved = method === 'bots.shared.saveDefaults' ? params.defaults : saved
        return { result: answers[method] }
      }
    }
  } as never)
  return saved
}

beforeEach(() => void vi.spyOn(console, 'log').mockImplementation(() => {}))
afterEach(() => vi.restoreAllMocks())

describe('whom a company skill is for, by command', () => {
  it('takes the names people use, for skills, departments and employees', async () => {
    expect(await sent('--skill', 'figma handoff', '--skill-for', '\u8bbe\u8ba1\u90e8\uff0cCarl')).toEqual({
      skillAudiences: [{ skill: 'figma-handoff', departmentIds: ['d-1'], employeeIds: ['b-2'] }]
    })
    expect(await sent('--skill', 'figma-handoff', '--skill-for', 'everyone')).toEqual({
      skillAudiences: [{ skill: 'figma-handoff', departmentIds: [], employeeIds: [] }]
    })
  })

  it('asks back instead of guessing', async () => {
    await expect(sent('--skill', 'figma-handoff')).rejects.toThrow('Give both')
    await expect(sent('--skill', 'other', '--skill-for', 'Carl')).rejects.toThrow('There are: Figma Handoff')
    await expect(sent('--skill', 'figma-handoff', '--skill-for', 'Nobody')).rejects.toThrow('"Nobody"')
    await expect(sent('--skill', 'figma-handoff', '--skill-for', 'Anna')).rejects.toThrow('d-2 or b-1')
  })
})
