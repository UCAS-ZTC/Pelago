// The company skills one employee has now: those meant for it, for its departments and for the whole company.
import { join } from 'node:path'
import type { Bot } from '../../../shared/bot-types'
import {
  foundSkills,
  type FoundSkills,
  type NamedSkill
} from '../../../shared/skills/company-skill-words'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import {
  splitSkillsFor,
  type SkillAudience,
  type SplitSkills
} from '../../../shared/ztc-bots/pelago-skill-audience'
import { ztcBotSharedSkillsEnabled } from '../../../shared/ztc-bots/ztc-shared-bot-contract'
import { botHomeFolder, botsRootFolder } from '../bot-home'
import { readSkillAudiencesInForce } from './ztc-company-skill-audiences'
import { listZtcSharedSkills, syncZtcSharedSkillsForBot } from './ztc-shared-skills-sync'

export type CompanySkill = NamedSkill & { entry: string }
export type SkillsEmployee = Pick<Bot, 'id'> & Partial<Pick<Bot, 'org' | 'inheritSharedSkills'>>
export type ListDepartments = () => Promise<readonly PelagoDepartmentRecord[]>

const allCompanySkills = async (botsRoot?: string): Promise<CompanySkill[]> =>
  (await listZtcSharedSkills(botsRoot)).map(({ entry, name, description, folder }) => ({
    entry,
    name,
    description,
    skillFile: join(folder, 'SKILL.md')
  }))

/** Splits skills read in any way by what holds at this moment. Fails when the departments cannot be read: then a chat
 *  keeps the links it has, instead of losing what a department above its own gives it. */
export async function splitCompanySkills<T>(
  employee: SkillsEmployee,
  skills: readonly T[],
  folderOf: (skill: T) => string,
  listDepartments?: ListDepartments,
  botsRoot: string = botsRootFolder()
): Promise<SplitSkills<T>> {
  const audiences: SkillAudience[] = await readSkillAudiencesInForce(botsRoot)
  const departments = audiences.length > 0 && listDepartments ? await listDepartments() : []
  return splitSkillsFor(employee, { skills, folderOf, audiences, departments })
}

export async function companySkillsOf(
  employee: SkillsEmployee,
  listDepartments?: ListDepartments,
  botsRoot?: string
): Promise<SplitSkills<CompanySkill>> {
  if (!ztcBotSharedSkillsEnabled(employee)) {
    return { near: [], company: [], others: [] }
  }
  const skills = await allCompanySkills(botsRoot)
  return splitCompanySkills(employee, skills, (skill) => skill.entry, listDepartments, botsRoot)
}

/** Brings the links an engine loads skills through up to date; gives back what the employee has now. */
export async function linkCompanySkills(
  employee: SkillsEmployee & Pick<Bot, 'folder'>,
  listDepartments?: ListDepartments,
  botsRoot?: string
): Promise<SplitSkills<CompanySkill>> {
  const split = await companySkillsOf(employee, listDepartments, botsRoot)
  const own = new Set([...split.near, ...split.company].map((skill) => skill.entry))
  await syncZtcSharedSkillsForBot(
    botHomeFolder(employee, botsRoot),
    ztcBotSharedSkillsEnabled(employee),
    botsRoot,
    own
  )
  return split
}

/** For an employee's search in what the company keeps: every company skill may be borrowed. Null: there is none. */
export async function searchCompanySkills(
  query: string,
  employee: SkillsEmployee | null,
  botsRoot?: string
): Promise<FoundSkills | null> {
  return ztcBotSharedSkillsEnabled(employee)
    ? foundSkills(await allCompanySkills(botsRoot), query)
    : null
}
