// Whom a company skill is meant for: the whole company (nothing is saved for it), departments with everything below
// them, or named employees. It decides whose list a skill stands in, never what anybody may do.
import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import type { PelagoDepartmentRecord } from './pelago-department-schema'
import { ancestorDepartmentsOf } from './pelago-department-tree'

// Far beyond any company; only there so that a broken or hostile file cannot grow without end.
const MAX_AUDIENCES = 5_000
const MAX_MEMBERS = 2_000
const IdSchema = z.string().trim().min(1).max(200)

const audienceFields = () => ({
  /** The name of the skill's folder: unlike the name in SKILL.md it exists once. */
  skill: z.string().trim().min(1).max(255),
  departmentIds: z.array(IdSchema).max(MAX_MEMBERS),
  employeeIds: z.array(IdSchema).max(MAX_MEMBERS)
})

const SavedSkillAudienceSchema = lazyZodSchema(() =>
  // `mark` is the host's own: it tells this very folder from a later one of the same name.
  z.object({ ...audienceFields(), mark: z.string().min(1).max(4_096).optional() })
)
export type SkillAudience = z.infer<typeof SavedSkillAudienceSchema>

/** As sent in a change: one entry per skill that changes; an entry without anybody means the whole company. */
export const SkillAudiencePatchSchema = lazyZodSchema(() =>
  z.array(z.strictObject(audienceFields())).max(MAX_AUDIENCES)
)

const keyOf = (skill: string): string => skill.trim().toLowerCase()

/** How a change is written in a request and in the record; the desktop says it in the owner's language. */
export const SKILL_AUDIENCE_SUMMARY_PREFIX = 'Set company skills: '
export const SKILL_FOR_WHOLE_COMPANY = 'the whole company'

export function readSkillAudienceSummary(summary: string): { skill: string; who: string | null }[] {
  return summary.startsWith(SKILL_AUDIENCE_SUMMARY_PREFIX)
    ? [...summary.matchAll(/"([^"\n]+)" for ([^;\n]+)/g)].map(([, skill, who]) => ({
        skill: skill!,
        who: who === SKILL_FOR_WHOLE_COMPANY ? null : who!
      }))
    : []
}

/** What a file holds, entry by entry: one that cannot be read must not take the others with it. */
export function readSkillAudiences(raw: unknown): SkillAudience[] {
  if (!Array.isArray(raw)) {
    return []
  }
  const readable = raw.slice(0, MAX_AUDIENCES).flatMap((entry) => {
    const parsed = SavedSkillAudienceSchema.safeParse(entry)
    return parsed.success ? [parsed.data] : []
  })
  return mergeSkillAudiences([], readable)
}

/** The saved list with a change laid over it, skill by skill. */
export function mergeSkillAudiences(
  before: readonly SkillAudience[],
  patch: readonly SkillAudience[]
): SkillAudience[] {
  const bySkill = new Map(before.map((entry) => [keyOf(entry.skill), entry]))
  for (const entry of patch) {
    bySkill.set(keyOf(entry.skill), {
      ...entry,
      departmentIds: [...new Set(entry.departmentIds)],
      employeeIds: [...new Set(entry.employeeIds)]
    })
  }
  return [...bySkill.values()]
    .filter((entry) => entry.departmentIds.length + entry.employeeIds.length > 0)
    .toSorted((a, b) => (keyOf(a.skill) < keyOf(b.skill) ? -1 : 1))
}

/** Null: the whole company. */
export function audienceOfSkill(
  audiences: readonly SkillAudience[],
  skill: string
): SkillAudience | null {
  return audiences.find((entry) => keyOf(entry.skill) === keyOf(skill)) ?? null
}

type EmployeeLike = { id: string; org?: { departmentId?: string | null } }

/** The departments an employee belongs to or leads, with everything above them. */
export function departmentIdsOfEmployee(
  employee: EmployeeLike,
  departments: readonly PelagoDepartmentRecord[]
): Set<string> {
  const own = [
    ...(employee.org?.departmentId ? [employee.org.departmentId] : []),
    ...departments.filter((dept) => dept.headBotId === employee.id).map((dept) => dept.deptId)
  ]
  return new Set(
    own.flatMap((id) => [id, ...ancestorDepartmentsOf(departments, id).map((dept) => dept.deptId)])
  )
}

export type SplitSkills<T> = {
  /** Meant for this employee or its departments. */
  near: T[]
  /** Meant for the whole company. */
  company: T[]
  /** Meant for somebody else: not in the employee's list, but it may look them up and read them. */
  others: T[]
}

export function splitSkillsFor<T>(
  employee: EmployeeLike,
  input: {
    skills: readonly T[]
    folderOf: (skill: T) => string
    audiences: readonly SkillAudience[]
    departments: readonly PelagoDepartmentRecord[]
  }
): SplitSkills<T> {
  const mine = departmentIdsOfEmployee(employee, input.departments)
  const split: SplitSkills<T> = { near: [], company: [], others: [] }
  for (const skill of input.skills) {
    const audience = audienceOfSkill(input.audiences, input.folderOf(skill))
    const group =
      audience === null
        ? split.company
        : audience.employeeIds.includes(employee.id) ||
            audience.departmentIds.some((id) => mine.has(id))
          ? split.near
          : split.others
    group.push(skill)
  }
  return split
}
