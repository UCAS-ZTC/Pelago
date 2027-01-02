// `bots.org.departments.memory.search`: the chief searches all departments, a manager those they lead, everybody else
// only the department whose memory they may read anyway.
import {
  PelagoDepartmentMemorySearchParams,
  type PelagoDepartmentMemoryMatch,
  type PelagoDepartmentMemorySearchResult
} from '../../../../shared/ztc-bots/pelago-department-memory-search'
import type { PelagoDepartmentRecord } from '../../../../shared/ztc-bots/pelago-department-schema'
import { normalizeBotOrg } from '../../../../shared/ztc-bots/pelago-org-tree'
import { scoreSharedMemoryLineMatch } from '../../../../shared/text/cjk-tokenizer'
import { readPelagoDepartmentMemory } from '../../../bots/pelago-org/pelago-department-memory'
import {
  isLocalHumanCliCaller,
  resolveCallerBotFromRpc
} from '../../../bots/pelago-org/pelago-governance-runtime-auth'
import { collectAuthorizedDepartmentsForDeliverables } from '../../../bots/pelago-shared-deliverables'
import { defineMethod, InvalidArgumentError, type RpcContext } from '../core'
import { assertNonBrowserNonPluginCaller } from './bots-caller-gates'

const MAX_MATCHES = 100

function searchableDepartments(
  context: RpcContext,
  params: { callerSessionId?: string; botToken?: string },
  departments: readonly PelagoDepartmentRecord[]
): readonly PelagoDepartmentRecord[] {
  const resolved = resolveCallerBotFromRpc(context, params)
  if (resolved.callerBot) {
    return normalizeBotOrg(resolved.callerBot).role === 'chief'
      ? departments
      : collectAuthorizedDepartmentsForDeliverables(resolved.callerBot, departments)
  }
  if (!resolved.isAgent || isLocalHumanCliCaller(context, params, resolved)) {
    return departments
  }
  throw new InvalidArgumentError('Only the owner and employees can search department memories.')
}

export const PELAGO_DEPARTMENT_MEMORY_SEARCH_METHOD = defineMethod({
  name: 'bots.org.departments.memory.search',
  permission: 'workspace',
  params: PelagoDepartmentMemorySearchParams,
  handler: async (params, context): Promise<PelagoDepartmentMemorySearchResult> => {
    assertNonBrowserNonPluginCaller(
      context,
      'Only the owner and employees can search department memories.'
    )
    const departments = searchableDepartments(
      context,
      params,
      await context.runtime.pelagoOrg.listDepartments()
    )
    const found: (PelagoDepartmentMemoryMatch & { score: number })[] = []
    const searched: string[] = []
    const unreadable: string[] = []
    for (const { deptId, name } of departments) {
      const text = await readPelagoDepartmentMemory(deptId).catch(() => null)
      if (text === null) {
        unreadable.push(name)
        continue
      }
      searched.push(name)
      for (const line of new Set(text.split(/\r?\n/).map((raw) => raw.trim()))) {
        const score = line ? scoreSharedMemoryLineMatch(line, params.query) : 0
        if (score > 0) {
          found.push({ departmentId: deptId, department: name, line, score })
        }
      }
    }
    found.sort((a, b) => b.score - a.score)
    return {
      matches: found
        .slice(0, MAX_MATCHES)
        .map(({ departmentId, department, line }) => ({ departmentId, department, line })),
      searched,
      unreadable
    }
  }
})
