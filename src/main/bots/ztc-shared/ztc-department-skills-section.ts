// For whoever leads people: which skills each department has beside the company's, so that it knows whom to give what.
import type { Bot } from '../../../shared/bot-types'
import { inlineUntrusted } from '../../../shared/quoted-text-fence'
import { skillLabel } from '../../../shared/skills/company-skill-words'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import { listSubtreeDepartmentIds } from '../../../shared/ztc-bots/pelago-department-tree'
import { audienceOfSkill } from '../../../shared/ztc-bots/pelago-skill-audience'
import { BOT_ORCA_CLI } from '../bot-cli-command'
import { readSkillAudiencesInForce } from './ztc-company-skill-audiences'
import { listZtcSharedSkills } from './ztc-shared-skills-sync'

/** Empty for an employee who leads nobody, and while every skill is meant for the whole company. */
export async function buildDepartmentSkillsSection(input: {
  self: Bot
  allBots: readonly Bot[]
  departments: readonly PelagoDepartmentRecord[]
  /** The chief, or whoever else looks after the whole company. */
  leadsCompany: boolean
  /** Those below it. */
  subtreeIds: ReadonlySet<string>
  botsRoot: string
}): Promise<string[]> {
  const { self, allBots, departments, leadsCompany, subtreeIds, botsRoot } = input
  if (!leadsCompany && subtreeIds.size === 0) {
    return []
  }
  const audiences = await readSkillAudiencesInForce(botsRoot)
  if (audiences.length === 0) {
    return []
  }
  const skills = (await listZtcSharedSkills(botsRoot)).flatMap((skill) => {
    const audience = audienceOfSkill(audiences, skill.entry)
    return audience ? [{ name: skillLabel(skill), ...audience }] : []
  })
  const ledIds = new Set(
    departments.flatMap((dept) =>
      leadsCompany || dept.headBotId === self.id
        ? [dept.deptId, ...listSubtreeDepartmentIds(departments, dept.deptId)]
        : []
    )
  )
  const namesFor = (matches: (skill: (typeof skills)[number]) => boolean): string =>
    skills
      .filter(matches)
      .map((skill) => skill.name)
      .join(', ')
  const lines = [
    ...departments
      .filter((dept) => ledIds.has(dept.deptId))
      .map((dept) => ({
        who: dept.name,
        names: namesFor((skill) => skill.departmentIds.includes(dept.deptId))
      })),
    ...allBots
      .filter((bot) => !bot.paused && bot.id !== self.id && (leadsCompany || subtreeIds.has(bot.id)))
      .map((bot) => ({
        who: bot.name,
        names: namesFor((skill) => skill.employeeIds.includes(bot.id))
      }))
  ]
    .filter(({ names }) => names)
    .map(({ who, names }) => `- **${inlineUntrusted(who)}**: ${names}`)
  return lines.length > 0
    ? [
        '',
        '### Skills by Department',
        `Beside what the whole company has; a department's skills are there for those below it too.${leadsCompany ? ` Change it with \`${BOT_ORCA_CLI} bot shared-defaults set --skill <name> --skill-for "<departments or employees, or everyone>"\`.` : ''}`,
        ...lines
      ]
    : []
}
