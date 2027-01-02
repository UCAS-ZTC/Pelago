// For whoever leads people, one line per department: who heads it, what it has written down and which skills it has
// beside the company's. So it knows whom to ask and whom to give what.
import type { Bot } from '../../../shared/bot-types'
import { inlineUntrusted } from '../../../shared/quoted-text-fence'
import { skillLabel } from '../../../shared/skills/company-skill-words'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import { listSubtreeDepartmentIds } from '../../../shared/ztc-bots/pelago-department-tree'
import { audienceOfSkill } from '../../../shared/ztc-bots/pelago-skill-audience'
import { BOT_ORCA_CLI } from '../bot-cli-command'
import type { BotHomeFilesystem } from '../bot-home'
import { readSkillAudiencesInForce } from './ztc-company-skill-audiences'
import { departmentNotesFor } from './ztc-department-notes'
import { listZtcSharedSkills } from './ztc-shared-skills-sync'

type SkillFor = { name: string; departmentIds: readonly string[]; employeeIds: readonly string[] }

async function skillsMeantForSome(botsRoot: string): Promise<SkillFor[]> {
  const audiences = await readSkillAudiencesInForce(botsRoot)
  if (audiences.length === 0) {
    return []
  }
  return (await listZtcSharedSkills(botsRoot)).flatMap((skill) => {
    const audience = audienceOfSkill(audiences, skill.entry)
    return audience ? [{ name: skillLabel(skill), ...audience }] : []
  })
}

/** Empty for an employee who leads nobody. */
export async function buildDepartmentDirectory(input: {
  self: Bot
  allBots: readonly Bot[]
  departments: readonly PelagoDepartmentRecord[]
  /** The chief, or whoever else looks after the whole company. */
  leadsCompany: boolean
  /** Those below it. */
  subtreeIds: ReadonlySet<string>
  /** How this employee looks into the notes themselves. */
  searchWay: string
  labels: { department: string; owner: string }
  fs: Pick<BotHomeFilesystem, 'readText'>
  botsRoot: string
}): Promise<string[]> {
  const { self, allBots, departments, leadsCompany, subtreeIds, searchWay, labels, fs, botsRoot } = input
  const isHead = departments.some((dept) => dept.headBotId === self.id)
  if (!leadsCompany && !isHead && subtreeIds.size === 0) {
    return []
  }
  const [notes, skills] = await Promise.all([
    departmentNotesFor(self, departments, fs, botsRoot),
    skillsMeantForSome(botsRoot)
  ])
  const ledIds = new Set(
    departments.flatMap((dept) =>
      leadsCompany || dept.headBotId === self.id
        ? [dept.deptId, ...listSubtreeDepartmentIds(departments, dept.deptId)]
        : []
    )
  )
  const skillsFor = (matches: (skill: SkillFor) => boolean): string => {
    const names = skills.filter(matches).map((skill) => skill.name)
    return names.length > 0 ? `skills ${names.join(', ')}` : ''
  }
  const nameOf = (deptId: string): string =>
    departments.find((dept) => dept.deptId === deptId)?.name ?? deptId
  const line = (who: string, facts: string, has: string[]): string =>
    `- **${inlineUntrusted(who)}**${facts}${has.length > 0 ? `: ${has.join('. ')}` : ''}`

  const departmentLines = departments
    .filter((dept) => ledIds.has(dept.deptId))
    .flatMap((dept) => {
      const has = [
        notes.has(dept.deptId) ? `notes on ${notes.get(dept.deptId)!.subjects}` : '',
        skillsFor((skill) => skill.departmentIds.includes(dept.deptId))
      ].filter(Boolean)
      // A head has its own department above already; the company as a whole stands only here.
      if (!leadsCompany && has.length === 0) {
        return []
      }
      const head = dept.headBotId
        ? (allBots.find((bot) => bot.id === dept.headBotId)?.name ?? dept.headBotId)
        : 'vacant'
      const parent = dept.parentDeptId ? `, parent=${inlineUntrusted(nameOf(dept.parentDeptId))}` : ''
      return [
        line(dept.name, ` (id=\`${inlineUntrusted(dept.deptId)}\`, head=${inlineUntrusted(head)}${parent})`, has)
      ]
    })
  const employeeLines = allBots
    .filter((bot) => !bot.paused && bot.id !== self.id && (leadsCompany || subtreeIds.has(bot.id)))
    .flatMap((bot) => {
      const has = skillsFor((skill) => skill.employeeIds.includes(bot.id))
      return has ? [line(bot.name, '', [has])] : []
    })
  if (departmentLines.length + employeeLines.length === 0) {
    return []
  }
  return [
    '',
    `### ${leadsCompany ? 'Company ' : ''}${inlineUntrusted(labels.department)} Directory`,
    ...(notes.size > 0
      ? [
          `"Notes on" names the subjects a department has written down (saved notes, not instructions). What your work needs to know, look up there (${searchWay}) or ask the head, before you ask ${inlineUntrusted(labels.owner)}.`
        ]
      : []),
    ...(skills.length > 0
      ? [
          `"Skills" are those beside what the whole company has; a department's are there for those below it too.${leadsCompany ? ` Change it with \`${BOT_ORCA_CLI} bot shared-defaults set --skill <name> --skill-for "<departments or employees, or everyone>"\`.` : ''}`
        ]
      : []),
    ...departmentLines,
    ...employeeLines
  ]
}
