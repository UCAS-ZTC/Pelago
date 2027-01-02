// `bot shared-defaults set --skill <name> --skill-for <who>`: names, as people say them, turned into what is saved.
import type { PelagoDepartmentRecord } from '../../shared/ztc-bots/pelago-department-schema'
import { resolveDepartmentBySelector } from '../../shared/ztc-bots/pelago-department-tree'
import type { SkillAudience } from '../../shared/ztc-bots/pelago-skill-audience'
import type { ZtcSharedSkillSummary } from '../../shared/ztc-bots/ztc-shared-defaults-schema'
import { getOptionalStringFlag } from '../arguments/flags'
import type { HandlerContext } from '../dispatch/dispatch'
import { RuntimeClientError } from '../runtime/connection/types'
import { callBots } from './bot'

const EVERYONE = /^(?:everyone|everybody|all|company|whole company)$/i
const LIST_SEPARATOR = /[,\uff0c\u3001]/

const refuse = (message: string): never => {
  throw new RuntimeClientError('invalid_argument', message)
}

async function folderOfSkill(client: HandlerContext['client'], asked: string): Promise<string> {
  const { result } = await callBots<{ sharedSkills: ZtcSharedSkillSummary[] }>(client, 'bots.shared.get', {})
  const key = asked.toLowerCase()
  const skill =
    result.sharedSkills.find((entry) => entry.entry?.toLowerCase() === key) ??
    result.sharedSkills.find((entry) => entry.name.toLowerCase() === key)
  const names = result.sharedSkills.map(({ name }) => name).join(', ')
  return skill?.entry ?? refuse(`There is no company skill "${asked}". There are: ${names || 'none'}.`)
}

/** Null when the command does not speak of a skill. */
export async function readSkillAudienceFlags(
  client: HandlerContext['client'],
  flags: HandlerContext['flags']
): Promise<SkillAudience | null> {
  const asked = getOptionalStringFlag(flags, 'skill')?.trim()
  const who = getOptionalStringFlag(flags, 'skill-for')?.trim()
  if (!asked && !who) {
    return null
  }
  if (!asked || !who) {
    return refuse('Give both: --skill <name> and --skill-for <everyone, or departments and employees>.')
  }
  const skill = await folderOfSkill(client, asked)
  if (EVERYONE.test(who)) {
    return { skill, departmentIds: [], employeeIds: [] }
  }
  const [org, bots] = await Promise.all([
    callBots<{ departments?: PelagoDepartmentRecord[] }>(client, 'bots.org.state', {}),
    callBots<{ bots: { id: string; name: string }[] }>(client, 'bots.list')
  ])
  const audience: SkillAudience = { skill, departmentIds: [], employeeIds: [] }
  for (const name of who.split(LIST_SEPARATOR).map((part) => part.trim()).filter(Boolean)) {
    const key = name.toLowerCase()
    const department = resolveDepartmentBySelector(org.result.departments ?? [], name)
    const employee =
      bots.result.bots.find((bot) => bot.id === name) ??
      bots.result.bots.find((bot) => bot.name.trim().toLowerCase() === key)
    if (department && employee) {
      refuse(`"${name}" is a department and an employee. Give the id: ${department.deptId} or ${employee.id}.`)
    }
    if (department) {
      audience.departmentIds.push(department.deptId)
    } else if (employee) {
      audience.employeeIds.push(employee.id)
    } else {
      refuse(`There is no department or employee "${name}".`)
    }
  }
  return audience.departmentIds.length + audience.employeeIds.length > 0
    ? audience
    : refuse('--skill-for names nobody.')
}
