// A computer that runs the employees of a small company, answering at the RPC edge as the real one does: it keeps what
// is written, checks an assignment by the shared rules, and refuses with the same kind of error.
import { buildBotOrgRecord } from '../../../../main/bots/pelago-org/pelago-department-mutations'
import { emitBotsChangedWindowEvent } from '@/lib/bots-changed-window-event'
import { publishBots } from '@/lib/bot-catalog-snapshot'
import { useAppStore } from '@/store'
import { makeFolderWorkspace } from '@/store/folder-workspaces/folder-workspace.test-fixture'
import { installWebPreloadApi } from '@/web/web-preload-api'
import type { Bot } from '../../../../shared/bot-types'
import { makeTestBot } from '../../../../shared/bots/bot.test-fixture'
import { getDefaultSettings } from '../../../../shared/orca-profiles/constants'
import { applyBotUpdates, type BotUpdateParams } from '../../../../shared/rpc-contract/bots-params'
import type { PelagoDepartmentRecord } from '../../../../shared/ztc-bots/pelago-department-schema'
import type { PelagoBotAuthority, PelagoOrgRole } from '../../../../shared/ztc-bots/pelago-org-schema'
import {
  buildOrgTreeNodes,
  findChiefBot,
  normalizeBotOrg
} from '../../../../shared/ztc-bots/pelago-org-tree'
import { validateBotOrgAssignment } from '../../../../shared/ztc-bots/pelago-org-tree-validation'

type AssignParams = {
  botId: string
  role?: PelagoOrgRole
  title?: string | null
  level?: string | null
  department?: string | null
  departmentId?: string | null
  managerBotId?: string | null
  authority?: PelagoBotAuthority | null
  demoteExistingChief?: boolean
}

type Refusal = { code: string; message: string }

class HostRefusal extends Error {
  constructor(readonly refusal: Refusal) {
    super(refusal.message)
  }
}

export function testDepartment(
  deptId: string,
  name: string,
  headBotId: string | null
): PelagoDepartmentRecord {
  return {
    deptId,
    name,
    kind: 'department',
    kindLabel: null,
    parentDeptId: null,
    headBotId,
    linkedGroupId: null,
    autoSyncChannel: false,
    charter: null,
    accentToken: 'primary',
    sortOrder: 0,
    modelPolicy: null,
    createdAt: 1,
    updatedAt: 1
  }
}

export function testEmployee(id: string, name: string, org: Bot['org']): Bot {
  return makeTestBot({ id, name, folder: id, folderWorkspaceId: `fw-${id}`, agent: 'claude', org })
}

export type EmployeeHost = {
  bot: (id: string) => Bot
  department: (deptId: string) => PelagoDepartmentRecord
  /** The writes it took, in order. */
  writes: { method: string; params: unknown }[]
  /** Refuses the method from now on, until `null`. */
  refuse: (method: string, refusal: Refusal | null) => void
  /** Holds the answers to a method back until the returned function is called. */
  hold: (method: string) => () => void
  /** Somebody else writes: the chief employee, or the owner in another window. */
  writeElsewhere: (id: string, change: Partial<Bot>) => void
  removeElsewhere: (id: string) => void
}

const WRITES = ['bots.update', 'bots.org.assign', 'bots.org.departments.upsert', 'bots.delete']

export function startEmployeeHost(company: {
  bots: readonly Bot[]
  departments: readonly PelagoDepartmentRecord[]
}): EmployeeHost {
  let bots = [...company.bots]
  let departments = [...company.departments]
  const refusals = new Map<string, Refusal>()
  const held = new Map<string, Promise<void>>()
  const writes: EmployeeHost['writes'] = []

  const find = (id: string): Bot => {
    const bot = bots.find((entry) => entry.id === id)
    if (!bot) {
      throw new HostRefusal({ code: 'invalid_argument', message: `Bot not found: ${id}` })
    }
    return bot
  }
  const keep = (next: Bot): Bot => {
    bots = bots.map((entry) => (entry.id === next.id ? next : entry))
    return next
  }
  const write = (id: string, change: Partial<Bot>): Bot => keep({ ...find(id), ...change })
  const assign = (params: AssignParams): { bot: Bot } => {
    const target = find(params.botId)
    const department =
      params.departmentId === undefined
        ? params.department
        : (departments.find((entry) => entry.deptId === params.departmentId)?.name ?? null)
    const org = buildBotOrgRecord(normalizeBotOrg(target), { ...params, department })
    const check = validateBotOrgAssignment(bots, target.id, org, departments)
    if (!check.ok) {
      throw new HostRefusal({ code: 'invalid_argument', message: check.message })
    }
    const before = org.role === 'chief' && params.demoteExistingChief ? findChiefBot(bots) : null
    const bot = write(target.id, { org })
    if (before && before.id !== target.id) {
      write(before.id, {
        org: buildBotOrgRecord(normalizeBotOrg(before), { role: 'lead', managerBotId: target.id })
      })
    }
    return { bot }
  }
  const answer = (method: string, params: unknown): unknown => {
    switch (method) {
      case 'bots.list':
        return { bots }
      case 'bots.update': {
        const { botId, updates } = params as BotUpdateParams
        return { bot: keep(applyBotUpdates(find(botId), updates)) }
      }
      case 'bots.delete':
        bots = bots.filter((entry) => entry.id !== (params as { botId: string }).botId)
        return {}
      case 'bots.org.state':
        return {
          tree: buildOrgTreeNodes(bots, departments),
          departments,
          governancePolicy: 'balanced',
          defaultDelegationTimeoutMinutes: 30,
          chiefGroupTriage: true,
          pendingProposals: [],
          recentAudits: [],
          delegations: []
        }
      case 'bots.org.assign':
        return assign(params as AssignParams)
      case 'bots.org.departments.upsert': {
        const change = params as Partial<PelagoDepartmentRecord> & { deptId: string }
        departments = departments.map((entry) =>
          entry.deptId === change.deptId ? { ...entry, ...change } : entry
        )
        return { department: departments.find((entry) => entry.deptId === change.deptId) }
      }
      case 'bots.standing.list':
        return { permissions: [] }
      case 'bots.groups.list':
        return { groups: [] }
      case 'bots.tools.list':
        return { agent: 'claude', own: [], inherited: [] }
      case 'bots.tools.problems':
        return { problems: {} }
      default:
        throw new HostRefusal({ code: 'method_not_found', message: `Unknown method: ${method}` })
    }
  }

  installWebPreloadApi()
  Reflect.deleteProperty(window, '__ORCA_WEB_CLIENT__')
  const unlinked = { state: async () => ({ ok: false, error: { code: 'not_linked' } }) }
  for (const api of ['botSlack', 'botLinear', 'botGitHub']) {
    Reflect.set(window.api, api, unlinked)
  }
  Reflect.set(window.api, 'runtime', {
    ...window.api.runtime,
    call: async ({ method, params }: { method: string; params: unknown }) => {
      await held.get(method)
      if (WRITES.includes(method)) {
        writes.push({ method, params })
      }
      try {
        const refusal = refusals.get(method)
        if (refusal) {
          throw new HostRefusal(refusal)
        }
        return { ok: true, result: structuredClone(answer(method, params)) }
      } catch (error) {
        if (error instanceof HostRefusal) {
          return { ok: false, error: error.refusal }
        }
        throw error
      }
    }
  })
  publishBots(structuredClone(bots))
  useAppStore.setState({
    settings: getDefaultSettings('/home/owner'),
    folderWorkspaces: bots.map((bot) =>
      makeFolderWorkspace({
        id: bot.folderWorkspaceId,
        name: bot.name,
        folderPath: `/home/owner/.orca/bots/${bot.folder}`
      })
    )
  })

  return {
    bot: find,
    department: (deptId) => departments.find((entry) => entry.deptId === deptId)!,
    writes,
    refuse: (method, refusal) =>
      void (refusal ? refusals.set(method, refusal) : refusals.delete(method)),
    hold: (method) => {
      let release = (): void => undefined
      held.set(
        method,
        new Promise((resolve) => {
          release = resolve
        })
      )
      return () => {
        held.delete(method)
        release()
      }
    },
    writeElsewhere: (id, change) => {
      write(id, change)
      publishBots(structuredClone(bots))
      emitBotsChangedWindowEvent('local')
    },
    removeElsewhere: (id) => {
      bots = bots.filter((entry) => entry.id !== id)
      publishBots(structuredClone(bots))
      emitBotsChangedWindowEvent('local')
    }
  }
}
