import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ save: vi.fn(async () => ({ defaults: {} })) }))
vi.mock('@/components/settings/bots/ztc-shared/ztc-shared-bot-client', () => ({
  saveZtcSharedDefaults: mocks.save
}))

import {
  PELAGO_SNAPSHOT_SCHEMA_VERSION,
  parsePelagoCompanySnapshot,
  redactPelagoCompanySnapshot,
  type PelagoCompanySnapshot
} from '../../../../shared/ztc-bots/pelago-company-snapshot-schema'
import {
  exportSnapshotSkillAudiences,
  importSnapshotSkillAudiences
} from './pelago-company-snapshot-skill-audiences'

const EMPLOYEE = '3f0c9a52-6f0e-4d1b-9f53-0a6c1f8e77aa'
const company = {
  departments: [{ deptId: 'design', name: 'Design' }],
  bots: [{ snapshotBotId: EMPLOYEE, name: 'Anna' }],
  sharedSkills: ['figma', 'handbook'].map((skillName) => ({
    skillName, relativePath: 'SKILL.md', content: '# x'
  }))
} as unknown as PelagoCompanySnapshot
const FIGMA = { skillName: 'figma', departmentIds: ['design'], employeeIds: [EMPLOYEE] }

const importAll = (mode: 'merge' | 'replace', live: string[]) =>
  importSnapshotSkillAudiences({
    incoming: { skillAudiences: [FIGMA] },
    liveSkills: live.map((skillName) => ({ skillName, relativePath: 'SKILL.md', content: '' })),
    departmentIdMap: new Map([['design', 'design-2']]),
    botIdMap: new Map([[EMPLOYEE, 'new-id']]),
    mode,
    target: { kind: 'local' } as never
  })

beforeEach(() => mocks.save.mockClear())

describe('whom company skills are for in a company snapshot', () => {
  it('is exported without those who are gone, survives redaction, and is absent when all are for everybody', () => {
    const saved = [{ skill: 'Figma', departmentIds: ['design', 'gone'], employeeIds: [EMPLOYEE], mark: 'm' }]
    expect(exportSnapshotSkillAudiences(saved, company)).toEqual([FIGMA])
    expect(exportSnapshotSkillAudiences([], company)).toBeUndefined()
    const parsed = parsePelagoCompanySnapshot(
      JSON.stringify({
        schemaVersion: PELAGO_SNAPSHOT_SCHEMA_VERSION, exportedAt: 1, skillAudiences: [FIGMA]
      })
    )
    expect(parsed.ok && redactPelagoCompanySnapshot(parsed.snapshot).skillAudiences).toEqual([FIGMA])
  })

  it('is imported for the new ids, and merging leaves a skill that was there as it is', async () => {
    await importAll('merge', ['figma'])
    expect(mocks.save).not.toHaveBeenCalled()
    for (const [mode, live] of [['merge', []], ['replace', ['figma']]] as const) {
      await importAll(mode, [...live])
      expect(mocks.save).toHaveBeenLastCalledWith(
        { skillAudiences: [{ skill: 'figma', departmentIds: ['design-2'], employeeIds: ['new-id'] }] },
        { kind: 'local' }
      )
    }
  })
})
