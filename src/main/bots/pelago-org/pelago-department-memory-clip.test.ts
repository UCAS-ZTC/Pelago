import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { Bot } from '../../../shared/bot-types'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import { localBotHomeFilesystem } from '../bot-home'
import { buildPelagoOrgRosterSection } from '../ztc-shared/pelago-org-preamble'
import { writePelagoDepartmentMemory } from './pelago-department-memory'
import { clipDepartmentMemory, MAX_DEPARTMENT_MEMORY_CHARS } from './pelago-department-memory-clip'

const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true })
  }
})

const note = (n: number): string => `- [2027-01-01] Lesson ${n}: ${'detail '.repeat(20)}end${n}.`

describe('clipDepartmentMemory', () => {
  it('leaves a file alone that fits', () => {
    const text = [note(1), note(2)].join('\n')
    expect(clipDepartmentMemory(text)).toBe(text)
  })

  it('keeps the newest notes whole and says how many older lines are left out', () => {
    const text = Array.from({ length: 60 }, (_, i) => note(i + 1)).join('\n')
    const shown = clipDepartmentMemory(text)
    const lines = shown.split('\n')
    expect(lines.at(-1)).toBe(note(60))
    expect(shown).not.toContain('Lesson 1:')
    expect(lines[0]).toBe(`(${60 - (lines.length - 1)} older lines of this MEMORY.md not shown)`)
    expect(lines.slice(1).every((line) => /^- .*end\d+\.$/.test(line))).toBe(true)
    expect(lines.slice(1).join('\n').length).toBeLessThanOrEqual(MAX_DEPARTMENT_MEMORY_CHARS)
  })

  it('does not begin in the middle of a note that runs over several lines', () => {
    const shown = clipDepartmentMemory('- first\n  more of first\n- second\n  more of second', 42)
    expect(shown).toBe('(2 older lines of this MEMORY.md not shown)\n- second\n  more of second')
  })

  it('shows the beginning of one note that is longer than everything allowed', () => {
    const shown = clipDepartmentMemory(`- old\n- ${'x'.repeat(5_000)}`)
    expect(shown.startsWith('- xxx')).toBe(true)
    expect(shown.endsWith('...(truncated)')).toBe(true)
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
    expect(section).not.toContain('Lesson 1:')
  })
})
