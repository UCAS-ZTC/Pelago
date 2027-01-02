// Saving whom company skills are meant for, as a part of the company settings: with their rights, approval and undo.
import type { Bot } from '../../../shared/bot-types'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import {
  audienceOfSkill,
  readSkillAudiences,
  SKILL_AUDIENCE_SUMMARY_PREFIX,
  SKILL_FOR_WHOLE_COMPANY,
  type SkillAudience
} from '../../../shared/ztc-bots/pelago-skill-audience'
import { inlineUntrusted } from '../../../shared/quoted-text-fence'
import { InvalidArgumentError } from '../../runtime/rpc/core'
import {
  markSkillAudiences,
  skillAudiencesInForce,
  skillAudiencesToKeep,
  unmarkSkills
} from './ztc-company-skill-audiences'
import {
  mergeZtcSharedDefaultsPatch,
  readZtcSharedDefaults,
  writeZtcSharedDefaults
} from './ztc-shared-defaults-and-skills'
import { listZtcSharedSkills } from './ztc-shared-skills-sync'

type Defaults = Awaited<ReturnType<typeof readZtcSharedDefaults>>
type DefaultsPatch = Parameters<typeof mergeZtcSharedDefaultsPatch>[1]

const withAudiences = (
  { skillAudiences: _replaced, ...others }: Defaults,
  skillAudiences: readonly SkillAudience[]
): Defaults => (skillAudiences.length > 0 ? { ...others, skillAudiences: [...skillAudiences] } : others)

/** The settings without entries of skills that are gone for good. */
export async function readTidySharedDefaults(): Promise<Defaults> {
  const saved = await readZtcSharedDefaults()
  return withAudiences(saved, await skillAudiencesToKeep(saved.skillAudiences ?? []))
}

/** The settings as they are shown: only what holds for the skills that are there. */
export async function shownSharedDefaults(saved?: Defaults): Promise<Defaults> {
  const defaults = saved ?? (await readZtcSharedDefaults())
  return withAudiences(defaults, await skillAudiencesInForce(defaults.skillAudiences ?? []))
}

/** Takes a change of the settings back, as its record has them before and after. */
export async function restoreSharedDefaults(before: Defaults, after: unknown): Promise<void> {
  await writeZtcSharedDefaults(before)
  const changed = after && typeof after === 'object' && 'skillAudiences' in after ? after.skillAudiences : []
  await unmarkSkills(before.skillAudiences ?? [], readSkillAudiences(changed))
}

/** Writes the entries of removed skills out of the settings; true when there were any. */
export async function tidySkillAudiences(): Promise<boolean> {
  const [saved, tidy] = [await readZtcSharedDefaults(), await readTidySharedDefaults()]
  if (JSON.stringify(saved.skillAudiences ?? []) === JSON.stringify(tidy.skillAudiences ?? [])) {
    return false
  }
  await writeZtcSharedDefaults(tidy)
  return true
}

/** Lays a change over the settings and saves it; a skill that is not for everybody gets its mark here. */
export async function saveSharedDefaultsPatch(before: Defaults, patch: DefaultsPatch): Promise<Defaults> {
  const marked = patch.skillAudiences && {
    skillAudiences: await markSkillAudiences(patch.skillAudiences)
  }
  return writeZtcSharedDefaults(mergeZtcSharedDefaultsPatch(before, { ...patch, ...marked }))
}

/** What a change of skills says, for the approval and the record; refuses a skill or somebody not there. */
export async function describeSkillAudiences(
  patch: readonly SkillAudience[],
  company: { bots: readonly Bot[]; departments: readonly PelagoDepartmentRecord[] }
): Promise<string> {
  const skills = await listZtcSharedSkills()
  const nameOf = <T extends { name: string }>(found: T | undefined, id: string, what: string): string => {
    if (!found) {
      throw new InvalidArgumentError(`There is no ${what} "${id}".`)
    }
    return inlineUntrusted(found.name, 80)
  }
  const changes = patch
    .map((entry) => {
      const skill = skills.find(({ entry: folder }) => audienceOfSkill([entry], folder))
      const who = [
        ...entry.departmentIds.map((id) =>
          nameOf(company.departments.find((dept) => dept.deptId === id), id, 'department')
        ),
        ...entry.employeeIds.map((id) =>
          nameOf(company.bots.find((bot) => bot.id === id), id, 'employee')
        )
      ]
      return `"${nameOf(skill, entry.skill, 'company skill')}" for ${who.join(', ') || SKILL_FOR_WHOLE_COMPANY}`
    })
    .join('; ')
  return `${SKILL_AUDIENCE_SUMMARY_PREFIX}${changes}`
}
