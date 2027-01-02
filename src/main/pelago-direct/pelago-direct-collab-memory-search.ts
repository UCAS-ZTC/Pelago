// `shared_memory_read` with a query: one search over all an employee may read of what the company keeps, so that nobody
// has to know first which department wrote something down.
import type { Bot } from '../../shared/bot-types'
import { askedWords } from '../../shared/text/asked-words'
import { foundSkillsText } from '../../shared/skills/company-skill-words'
import type { PelagoDepartmentRecord } from '../../shared/ztc-bots/pelago-department-schema'
import { ztcBotSharedMemoryEnabled } from '../../shared/ztc-bots/ztc-shared-bot-contract'
import { readPelagoDepartmentMemory } from '../bots/pelago-org/pelago-department-memory'
import { departmentsOpenTo, notesOnWords, noteShownToChat } from '../bots/pelago-org/pelago-kept-notes'
import { searchCompanySkills } from '../bots/ztc-shared/ztc-company-skills'
import { readZtcSharedRawFiles } from '../bots/ztc-shared/ztc-shared-bot-store'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { searchRawSharedMemory } from './pelago-direct-shared-memory-search'

const MAX_PARTLY = 10
const MAX_PART_CHARS = 2_000

type DepartmentMatch = { department: string; departmentId: string; line: number; text: string }

export async function searchDepartmentNotes(
  callerBot: Bot,
  departments: readonly PelagoDepartmentRecord[],
  query: string
): Promise<{ matches: DepartmentMatch[]; searched: string[] }> {
  const open = departmentsOpenTo(callerBot, departments)
  const found = await Promise.all(
    open.map(async ({ deptId, name }) =>
      searchRawSharedMemory(
        { memory: await readPelagoDepartmentMemory(deptId).catch(() => '') },
        query
      ).map(({ line, text }) => ({ department: name, departmentId: deptId, line, text }))
    )
  )
  return { matches: found.flat(), searched: open.map(({ name }) => name) }
}

export async function searchKeptByCompany(
  runtime: OrcaRuntimeService,
  callerBot: Bot,
  input: { query: string; withCompany: boolean; sessionId?: string }
): Promise<Record<string, unknown>> {
  const { query, withCompany, sessionId } = input
  const departments = await runtime.pelagoOrg.listDepartments().catch(() => [])
  const isMemoryOn = withCompany && ztcBotSharedMemoryEnabled(callerBot)
  const [skills, company, inDepartments] = await Promise.all([
    withCompany ? searchCompanySkills(query, callerBot) : null,
    isMemoryOn ? readZtcSharedRawFiles().then((raw) => searchRawSharedMemory(raw, query)) : [],
    searchDepartmentNotes(callerBot, departments, query)
  ])
  if (withCompany && !isMemoryOn && !skills && inDepartments.searched.length === 0) {
    throw new Error('Company shared memory access is disabled for this employee.')
  }
  const hasMatches = company.length + inDepartments.matches.length > 0
  // No note holds all the words: then the notes that hold some of them, those with the most first.
  const partly = hasMatches
    ? []
    : (
        await notesOnWords({ bot: callerBot, bots: runtime.bots?.list() ?? [], departments }, askedWords(query))
      ).filter((note) => withCompany || note.place.startsWith('memory of '))
  const shownPartly = partly.slice(0, MAX_PARTLY)
  if (sessionId) {
    noteShownToChat(
      sessionId,
      [...company, ...inDepartments.matches, ...shownPartly].map(({ text }) => text)
    )
  }
  const found = skills && foundSkillsText(skills, hasMatches || shownPartly.length > 0)
  return {
    scope: withCompany ? 'company' : 'department',
    query,
    matches: company,
    ...(inDepartments.matches.length > 0 ? { departmentMatches: inDepartments.matches } : {}),
    ...(shownPartly.length > 0
      ? {
          note: `No note holds all of these words. ${partly.length > shownPartly.length ? `The best ${shownPartly.length} of ${partly.length}` : 'These'} hold some of them.`,
          partMatches: shownPartly.map(({ place, text }) => ({ place, text: text.slice(0, MAX_PART_CHARS) }))
        }
      : {}),
    searched: [...(isMemoryOn ? ['company memory'] : []), ...inDepartments.searched],
    ...(found ? { skills: found } : {})
  }
}
