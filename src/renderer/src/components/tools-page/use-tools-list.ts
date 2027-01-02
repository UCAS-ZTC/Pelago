// The one list of tools, joined from where each kind is kept. Every source has its own state: one that is slow or broken
// never holds back or hides the others.
import { useCallback, useEffect, useMemo, useState } from 'react'
import { isPairedWebClientWindow } from '@/app-shell/chrome/desktop-window-chrome'
import { useMcpCapabilityStatus } from '@/components/settings/mcp-servers/use-mcp-capability-status'
import { useMcpServers, type McpServersState } from '@/components/settings/mcp-servers/use-mcp-servers'
import { useCompanyToolRows, type CompanyToolRows } from '@/lib/company-tool/use-company-tool-rows'
import { onMcpServersChanged } from '@/lib/mcp-servers-changed-window-event'
import { getRuntimeTargetHostId } from '@/runtime/rpc/targets/runtime-client-target'
import type { Bot } from '../../../../shared/bot-types'
import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type { PelagoDepartmentRecord } from '../../../../shared/ztc-bots/pelago-department-schema'
import { inPlace, toolOfServer, toolsRows, type RowPlaces, type ToolsRow } from './tools-list-rows'
import { useOnlineServices, type OnlineServices } from './use-online-services'
import { useToolsDepartments, useToolsVault, type ToolsVault } from './use-tools-vault'

export type ToolsList = {
  hostId: string
  /** This computer in its own window: the only place for saved keys, approvals and requests. */
  isOwn: boolean
  rows: readonly ToolsRow[]
  /** The first answers are still on their way. */
  isLoading: boolean
  /** A source gave no answer: a missing row says nothing then. */
  isIncomplete: boolean
  readAt: number
  tools: CompanyToolRows
  vault: ToolsVault
  servers: McpServersState
  /** Whether the computer in view can be asked for its tool services. */
  support: ReturnType<typeof useMcpCapabilityStatus>
  online: OnlineServices
  departments: readonly PelagoDepartmentRecord[] | null
  reload: () => Promise<void>
  /** Asks every address again; programs are not started. */
  checkAll: () => void
}

const NO_NAMES: ReadonlyMap<string, string> = new Map()

export function useToolsList(target: RuntimeClientTarget, bots: readonly Bot[]): ToolsList {
  const hostId = getRuntimeTargetHostId(target)
  const isOwn = target.kind === 'local' && !isPairedWebClientWindow()
  const tools = useCompanyToolRows(isOwn)
  const vault = useToolsVault(isOwn)
  const servers = useMcpServers(target, true, false)
  const support = useMcpCapabilityStatus(target)
  const online = useOnlineServices(hostId)
  const departments = useToolsDepartments(target)
  const [places] = useState<RowPlaces>(() => new Map())

  const { rows: ownRows } = tools
  const { list, problems } = servers
  const entries = vault.read?.entries
  // Where the table of the company is refused or broken, the list of tool services still tells of them.
  const isElsewhere = !isOwn
  const isTableMissing = isElsewhere || (ownRows === null && tools.failed)
  const rows = useMemo(() => {
    const names = {
      employees: new Map(bots.map(({ id, name }) => [id, name])),
      departments: departments ? new Map(departments.map(({ deptId, name }) => [deptId, name])) : NO_NAMES
    }
    return inPlace(
      toolsRows(hostId, {
        tools: isTableMissing
          ? (list?.servers ?? []).map((server) => toolOfServer(server, problems[server.id], names))
          : (ownRows ?? []),
        isElsewhere: isTableMissing,
        entries: entries ?? [],
        servers: list?.servers ?? [],
        online: online.services
      }),
      places
    )
  }, [bots, departments, entries, hostId, isTableMissing, list, online.services, ownRows, places, problems])

  const { reload: reloadTools } = tools
  const { reload: reloadVault } = vault
  const { reload: reloadServers, refresh: refreshServers } = servers
  const { checkCode } = online
  // A switch for a program or a project changes what the table says of the tool.
  useEffect(
    () => (isOwn ? onMcpServersChanged(() => void reloadTools(), hostId) : undefined),
    [hostId, isOwn, reloadTools]
  )
  const reloadOwn = useCallback(async (): Promise<void> => {
    await (isOwn ? Promise.all([reloadTools(), reloadVault()]) : undefined)
  }, [isOwn, reloadTools, reloadVault])
  const reload = useCallback(async (): Promise<void> => {
    reloadServers()
    await reloadOwn()
  }, [reloadOwn, reloadServers])
  const checkAll = useCallback(() => {
    refreshServers()
    checkCode()
    void reloadOwn()
  }, [checkCode, refreshServers, reloadOwn])
  const canAnswer = support.status !== 'unreachable' && support.status !== 'unsupported'

  return {
    hostId,
    isOwn,
    rows,
    isLoading: isOwn ? ownRows === null && !tools.failed : list === null && !servers.error && canAnswer,
    isIncomplete: isOwn
      ? tools.failed || tools.unread.length > 0 || vault.error !== null || (vault.read !== null && !vault.isSealed)
      : servers.error !== null || (list === null && !canAnswer),
    readAt: tools.readAt,
    tools,
    vault,
    servers,
    support,
    online,
    departments,
    reload,
    checkAll
  }
}
