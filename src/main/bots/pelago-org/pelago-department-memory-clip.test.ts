import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { Bot } from '../../../shared/bot-types'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import { localBotHomeFilesystem } from '../bot-home'
import { buildPelagoOrgRosterSection } from '../ztc-shared/pelago-org-preamble'
import { writePelagoDepartmentMemory } from './pelago-department-memory'
import { clipDepartmentMemory, NEWEST_DEPARTMENT_NOTES_CHARS } from './pelago-department-memory-clip'

const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true })
  }
})

const WAY = '`shared_memory_read`'

const note = (n: number): string => `- [2027-01-01] Lesson ${n}: ${'detail '.repeat(20)}end${n}.`

describe('clipDepartmentMemory', () => {
  it('leaves a file alone that fits', () => {
    const text = [note(1), note(2)].join('\n')
    expect(clipDepartmentMemory(text, WAY)).toBe(text)
  })

  it('keeps the newest notes whole and names every older one, with the way to read it', () => {
    const text = Array.from({ length: 60 }, (_, i) => note(i + 1)).join('\n')
    const shown = clipDepartmentMemory(text, WAY)
    const lines = shown.split('\n')
    expect(lines.at(-1)).toBe(note(60))
    const older = 60 - (lines.length - 1)
    expect(lines[0]).toContain(`(${older} older notes, here only by their first words`)
    expect(lines[0]).toContain(WAY)
    for (let n = 1; n <= older; n += 1) {
      expect(lines[0]).toContain(`Lesson ${n}: detail`)
    }
    expect(shown).not.toContain('end1.')
    expect(lines.slice(1).every((line) => /^- .*end\d+\.$/.test(line))).toBe(true)
    expect(lines.slice(1).join('\n').length).toBeLessThanOrEqual(NEWEST_DEPARTMENT_NOTES_CHARS)
  })

  it('does not begin in the middle of a note that runs over several lines', () => {
    const shown = clipDepartmentMemory('- first\n  more of first\n- second\n  more of second', WAY, 42)
    expect(shown.split('\n').slice(1).join('\n')).toBe('- second\n  more of second')
    expect(shown).toContain('(1 older note,')
    expect(shown).toContain('first more of first')
  })

  it('shows the newest note whole however long it is', () => {
    const long = `- ${'x'.repeat(5_000)}`
    const shown = clipDepartmentMemory(`- old\n${long}`, WAY)
    expect(shown.endsWith(`\n${long}`)).toBe(true)
    expect(shown).toContain(': old)')
  })

  it('counts what it can no longer name', () => {
    const text = Array.from({ length: 260 }, (_, i) => note(i + 1)).join('\n')
    expect(clipDepartmentMemory(text, WAY)).toMatch(/ \| and \d+ older still\)/)
  })
})

describe('a department with a long memory', () => {
  it('gives a new chat of a member the newest lesson, read from the real file', async () => {
    const root = mkdtempSync(join(tmpdir(), 'pelago-dept-memory-'))
    roots.push(root)
    const text = `${Array.from({ length: 60 }, (_, i) => note(i + 1)).join('\n')}\n`
    await writePelagoDepartmentMemory('dept-shop', text, localBotHomeFilesystem, root)
    const department = {
      deptId: 'dept-shop',
      name: 'Shop',
      kind: 'department',
      headBotId: 'lead',
      parentDeptId: null,
      charter: null
    } as unknown as PelagoDepartmentRecord
    const person = (id: string, role: 'lead' | 'member', managerBotId: string | null): Bot =>
      ({
        id,
        name: id,
        folder: id,
        agent: 'pelago-direct',
        org: { role, managerBotId, departmentId: 'dept-shop' }
      }) as unknown as Bot
    const section = await buildPelagoOrgRosterSection({
      selfBotId: 'writer',
      allBots: [person('lead', 'lead', null), person('writer', 'member', 'lead')],
      includeTeamRoster: true,
      departments: [department],
      fs: localBotHomeFilesystem,
      botsRoot: root,
      policy: 'balanced'
    })
    expect(section).toContain('Lesson 60:')
    expect(section).toContain('Lesson 1: detail')
    expect(section).not.toContain('end1.')
    expect(section).toContain('`shared_memory_read` (`scope: "department"`')
  })
})
