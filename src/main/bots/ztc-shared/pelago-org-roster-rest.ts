// Nobody of a large company is missing from a roster without a word: whoever gets no line of their own stands there by
// name. A chat used to be given the first twelve colleagues, and a thirteenth did not exist for it.
import type { Bot } from '../../../shared/bot-types'
import { inlineUntrusted } from '../../../shared/quoted-text-fence'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import { normalizeBotOrg } from '../../../shared/ztc-bots/pelago-org-tree'
import { BOT_ORCA_CLI } from '../bot-cli-command'

/** Of a company without departments, and of other departments: with what each is for. */
export const DESCRIBED_TEAMMATES = 20
const DESCRIBED_COLLEAGUES = 12

/** The own department, then whoever speaks for another one, then the others as far as they are few. */
export function nearestColleagues(
  peers: readonly Bot[],
  ownDepartmentId: string | null
): { described: Bot[]; named: Bot[] } {
  if (peers.length <= DESCRIBED_COLLEAGUES) {
    return { described: [...peers], named: [] }
  }
  const isOwn = (bot: Bot): boolean =>
    ownDepartmentId !== null && normalizeBotOrg(bot).departmentId === ownDepartmentId
  const speaksForOthers = (bot: Bot): boolean => normalizeBotOrg(bot).role !== 'member'
  const near = peers.filter((bot) => isOwn(bot) || speaksForOthers(bot))
  const far = peers.filter((bot) => !near.includes(bot))
  const room = Math.max(0, DESCRIBED_COLLEAGUES - near.length)
  return { described: [...near, ...far.slice(0, room)], named: far.slice(room) }
}

/** One line per department: who else is there, and how to learn more about them. */
export function namedOnlyLines(
  people: readonly Bot[],
  deptById: ReadonlyMap<string, PelagoDepartmentRecord>
): string[] {
  if (people.length === 0) {
    return []
  }
  const byDepartment = new Map<string, string[]>()
  for (const bot of people) {
    const org = normalizeBotOrg(bot)
    const place = (org.departmentId ? deptById.get(org.departmentId)?.name : null) ?? org.department ?? 'No department'
    byDepartment.set(place, [...(byDepartment.get(place) ?? []), inlineUntrusted(bot.name)])
  }
  return [
    `- By name only (\`${BOT_ORCA_CLI} bot list\` says what each is for):`,
    ...[...byDepartment].map(([place, names]) => `  - ${inlineUntrusted(place)}: ${names.join(', ')}`)
  ]
}
