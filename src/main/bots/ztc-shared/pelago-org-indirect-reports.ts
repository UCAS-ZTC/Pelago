// Everyone below a manager's direct reports. They are neither direct reports nor peers, so without this
// section a chief of a three-level company is never told that its front-line employees exist.
import type { Bot } from '../../../shared/bot-types'
import { inlineUntrusted } from '../../../shared/quoted-text-fence'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import {
  ancestorBotsOf,
  listDirectReports,
  listSubtreeBotIds,
  normalizeBotOrg
} from '../../../shared/ztc-bots/pelago-org-tree'
import { namedOnlyLines } from './pelago-org-roster-rest'

/** With their own line; whoever comes after them stands there by name. */
const DESCRIBED_INDIRECT_REPORTS = 30

export function buildPelagoIndirectReportsSection(
  selfBotId: string,
  allBots: readonly Bot[],
  departments: readonly PelagoDepartmentRecord[]
): string[] {
  const direct = new Set(listDirectReports(allBots, selfBotId, departments).map(({ id }) => id))
  const subtree = new Set(listSubtreeBotIds(allBots, selfBotId, departments))
  const indirect = allBots.filter(
    ({ id }) => id !== selfBotId && subtree.has(id) && !direct.has(id)
  )
  if (indirect.length === 0) {
    return []
  }
  const lines = indirect.slice(0, DESCRIBED_INDIRECT_REPORTS).map((bot) => {
    const manager = ancestorBotsOf(allBots, bot.id, departments)[0]
    const org = normalizeBotOrg(bot)
    const facts = [
      org.title ?? org.role,
      departments.find(({ deptId }) => deptId === org.departmentId)?.name ?? org.department,
      manager ? `reports to ${manager.name}` : null,
      bot.paused ? 'paused' : null
    ].filter((fact): fact is string => Boolean(fact))
    return `- **${inlineUntrusted(bot.name)}** (${inlineUntrusted(facts.join(', '))})`
  })
  return [
    '',
    '### Your Indirect Reports (direct for small single tasks; via manager for synthesis)',
    ...lines,
    ...namedOnlyLines(
      indirect.slice(DESCRIBED_INDIRECT_REPORTS),
      new Map(departments.map((entry) => [entry.deptId, entry]))
    )
  ]
}
