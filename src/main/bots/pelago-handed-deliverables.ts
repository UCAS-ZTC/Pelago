// Active-host registry and runtime resolver for temporary cross-department handed deliverables.
import type { Bot } from '../../shared/bot-types'
import type { PelagoDelegationRecord } from '../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoDepartmentRecord } from '../../shared/ztc-bots/pelago-department-schema'
import type { BotRequestRow } from '../runtime/orchestration/db/bot-requests/bot-request-store'
import type { MessageRow } from '../runtime/orchestration/db/orchestration-records'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import {
  collectHandedDeliverableDepartments,
  collectHandedDeliverableWorkItems,
  type HandedDeliverableDepartmentGrant,
  type HandedDeliverableWorkItem
} from './pelago-handed-deliverables-match'

export {
  appendSharedDeliverablesSection,
  collectHandedDeliverableDepartments,
  collectHandedDeliverableWorkItems,
  formatSharedDeliverablesSection,
  textMentionsDepartmentDeliverablesDir,
  type HandedDeliverableDepartmentGrant,
  type HandedDeliverableWorkItem
} from './pelago-handed-deliverables-match'

export type HandedDeliverableWorkResolver = (
  botId: string
) => Promise<readonly HandedDeliverableWorkItem[]>

let activeHandedWorkResolver: HandedDeliverableWorkResolver | null = null

export function registerHandedDeliverableWorkResolver(
  resolver: HandedDeliverableWorkResolver
): () => void {
  activeHandedWorkResolver = resolver
  return () => {
    if (activeHandedWorkResolver === resolver) {
      activeHandedWorkResolver = null
    }
  }
}

export async function resolveActiveHandedDeliverableWork(
  botId: string
): Promise<readonly HandedDeliverableWorkItem[]> {
  if (!botId || !activeHandedWorkResolver) {
    return []
  }
  return activeHandedWorkResolver(botId).catch(() => [])
}

export async function resolveHandedDeliverableGrantsForBot(input: {
  botId: string
  departments: readonly PelagoDepartmentRecord[]
  realBotsRoot: string
  rawBotsRoot: string | null
  handedWork?: readonly HandedDeliverableWorkItem[]
  resolveHandedWork?: HandedDeliverableWorkResolver
  authorizedDepartmentsOf: (
    dispatcher: Bot,
    departments: readonly PelagoDepartmentRecord[]
  ) => readonly PelagoDepartmentRecord[]
  departmentDeliverablesDir: (deptId: string, botsRoot: string) => string
}): Promise<HandedDeliverableDepartmentGrant[]> {
  if (input.departments.length === 0) {
    return []
  }
  const workItems =
    input.handedWork !== undefined
      ? input.handedWork
      : await (input.resolveHandedWork ?? resolveActiveHandedDeliverableWork)(input.botId).catch(
          () => []
        )
  return collectHandedDeliverableDepartments({
    workItems,
    departments: input.departments,
    realBotsRoot: input.realBotsRoot,
    rawBotsRoot: input.rawBotsRoot,
    authorizedDepartmentsOf: input.authorizedDepartmentsOf,
    departmentDeliverablesDir: input.departmentDeliverablesDir
  })
}

export function bindHandedDeliverableWorkResolver(deps: {
  isDisposed: () => boolean
  listBots: () => readonly Bot[]
  listActiveDelegations: (botId: string) => Promise<readonly PelagoDelegationRecord[]>
  listOpenIncomingRequests: (
    botId: string
  ) => readonly { request: BotRequestRow; message: MessageRow }[]
}): () => void {
  return registerHandedDeliverableWorkResolver(async (botId) => {
    if (deps.isDisposed()) {
      return []
    }
    const delegations = await deps.listActiveDelegations(botId).catch(() => [])
    const openIncomingRequests = (() => {
      try {
        return deps.listOpenIncomingRequests(botId)
      } catch {
        return []
      }
    })()
    return collectHandedDeliverableWorkItems({
      botId,
      bots: deps.listBots(),
      delegations,
      openIncomingRequests
    })
  })
}

export function splitSharedDeliverableDirs(
  zones: readonly { rootPath: string; writable: boolean }[]
): {
  writableDirs: string[]
  readonlyDirs: string[]
} {
  const writableDirs: string[] = []
  const readonlyDirs: string[] = []
  for (const zone of zones) {
    if (zone.writable) {
      writableDirs.push(zone.rootPath)
    } else {
      readonlyDirs.push(zone.rootPath)
    }
  }
  return { writableDirs, readonlyDirs }
}

export function mergeUniqueAllowedDirs(
  ...lists: readonly (readonly string[] | undefined)[]
): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const list of lists) {
    for (const dir of list ?? []) {
      const trimmed = dir.trim()
      if (!trimmed) {
        continue
      }
      const key = process.platform === 'win32' ? trimmed.toLowerCase() : trimmed
      if (!seen.has(key)) {
        seen.add(key)
        out.push(trimmed)
      }
    }
  }
  return out
}

export function createRuntimeHandedDeliverableWorkResolver(
  runtime: Pick<OrcaRuntimeService, 'bots' | 'pelagoOrg' | 'getExistingOrchestrationDb'>
): HandedDeliverableWorkResolver {
  return async (botId) => {
    const hasRuntimeSources =
      Boolean(runtime.pelagoOrg?.listDelegations) || Boolean(runtime.getExistingOrchestrationDb)
    if (!hasRuntimeSources) {
      return resolveActiveHandedDeliverableWork(botId)
    }
    const delegations = runtime.pelagoOrg?.listDelegations
      ? await runtime.pelagoOrg
          .listDelegations({ botId, activeOnly: true, limit: 200 })
          .catch(() => [])
      : []
    const openIncomingRequests = (() => {
      try {
        return runtime.getExistingOrchestrationDb?.()?.listOpenIncomingBotRequests?.(botId) ?? []
      } catch {
        return []
      }
    })()
    return collectHandedDeliverableWorkItems({
      botId,
      bots: runtime.bots?.list?.() ?? [],
      delegations,
      openIncomingRequests
    })
  }
}
