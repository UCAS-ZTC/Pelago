// Shared bot/group/org-state derivation hook for PelagoWorkspaceShell (host-qualified, thread-aware, zero cross-host fallback leaks).
import { useMemo } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { findBotByWorkspace } from '@/components/bots/bot-workspace'
import { usePelagoOrgState } from '@/components/pelago-org/pelago-org-client'
import { buildDepartmentLookupMaps } from '@/components/pelago-org/pelago-team-sidebar-sorting'
import { usePelagoHostSelection } from '@/components/ztc-dashboard/use-pelago-host-selection'
import { useBots } from '@/lib/bot-catalog'
import { useBotGroups } from '@/lib/bot-group-list'
import { botTarget } from '@/lib/bot-hosts'
import { selectBotsEnabled } from '@/lib/bots-enabled'
import { recordedWorkspaceOwner } from '@/lib/workspace/ownership/recorded-workspace-owner'
import { useAppStore } from '@/store/index'
import { selectFrontTab } from '@/store/slices/tabs/active-tab-selection'
import { botGroupRoom, findBotGroupRoom, type BotGroup } from '../../../shared/bots/bot-group'
import {
  folderWorkspaceKey,
  parseWorkspaceKey
} from '../../../shared/workspace/identity/workspace-scope'
import type {
  PelagoDepartmentRecord,
  PelagoGroupMetaRecord
} from '../../../shared/ztc-bots/pelago-department-schema'

const EMPTY_DEPARTMENTS: readonly PelagoDepartmentRecord[] = []
const EMPTY_GROUP_META: readonly PelagoGroupMetaRecord[] = []

function resolveActiveGroupPlace(
  allGroups: readonly BotGroup[],
  activeWorktreeId: string | null,
  frontRoomId: string | null,
  explicitHostId: string | null
): { group: BotGroup; threadId?: string } | null {
  const hostFiltered = explicitHostId
    ? allGroups.filter((group) => group.hostId === explicitHostId)
    : allGroups
  if (activeWorktreeId) {
    const folderScoped = hostFiltered.filter(
      (group) => folderWorkspaceKey(group.folderWorkspaceId) === activeWorktreeId
    )
    if (frontRoomId) {
      const exact = findBotGroupRoom(folderScoped, frontRoomId)
      if (exact) {
        return exact
      }
    }
    if (folderScoped.length === 1) {
      return { group: folderScoped[0]! }
    }
    if (folderScoped.length > 1) {
      return { group: folderScoped[0]! }
    }
  }
  if (frontRoomId) {
    return findBotGroupRoom(hostFiltered, frontRoomId) ?? null
  }
  return null
}

export function usePelagoShellContext(activeView: string) {
  const botsEnabled = useAppStore(selectBotsEnabled)
  const activeWorktreeId = useAppStore((s) => s.activeWorktreeId)
  const activeWorkspaceHostId = useAppStore((s) => s.activeWorkspaceExecutionHostId ?? null)
  const frontTab = useAppStore(
    useShallow((s) => {
      const tab = selectFrontTab(s)
      return {
        roomId: tab?.contentType === 'room' ? tab.entityId : null,
        hostId: tab?.executionHostId ?? null,
        isRoom: tab?.contentType === 'room'
      }
    })
  )
  const ztcSection = useAppStore((s) => s.ztcDashboardSection)

  const { hosts, activeHost, hostOptions, setSelectedHostId } = usePelagoHostSelection()
  const allBots = useBots(botsEnabled)
  const allGroups = useBotGroups(botsEnabled)

  const hostBots = useMemo(
    () => allBots.filter((bot) => bot.hostId === activeHost.hostId),
    [activeHost.hostId, allBots]
  )
  const hostGroups = useMemo(
    () => allGroups.filter((group) => group.hostId === activeHost.hostId),
    [activeHost.hostId, allGroups]
  )

  const recordedHostId = useAppStore((s) =>
    activeWorktreeId && !frontTab.hostId && !activeWorkspaceHostId
      ? recordedWorkspaceOwner(s, activeWorktreeId)
      : null
  )
  const explicitHostId = frontTab.hostId ?? activeWorkspaceHostId ?? recordedHostId

  const activeBot = useMemo(() => {
    if (!botsEnabled || activeView !== 'terminal' || !activeWorktreeId || frontTab.isRoom) {
      return null
    }
    if (parseWorkspaceKey(activeWorktreeId)?.type !== 'folder') {
      return null
    }
    return findBotByWorkspace(allBots, activeWorktreeId, explicitHostId ?? undefined) ?? null
  }, [activeView, activeWorktreeId, allBots, botsEnabled, explicitHostId, frontTab.isRoom])

  const activeGroupPlace = useMemo(() => {
    if (!botsEnabled || activeView !== 'terminal' || activeBot !== null) {
      return null
    }
    if (
      activeWorktreeId &&
      parseWorkspaceKey(activeWorktreeId)?.type !== 'folder' &&
      !frontTab.roomId
    ) {
      return null
    }
    return resolveActiveGroupPlace(allGroups, activeWorktreeId, frontTab.roomId, explicitHostId)
  }, [
    activeBot,
    activeView,
    activeWorktreeId,
    allGroups,
    botsEnabled,
    explicitHostId,
    frontTab.roomId
  ])

  const activeGroup = activeGroupPlace?.group ?? null
  const activeGroupThreadId = activeGroupPlace?.threadId ?? null
  const activeGroupRoom = useMemo(
    () => (activeGroup ? botGroupRoom(activeGroup, activeGroupThreadId ?? undefined) : null),
    [activeGroup, activeGroupThreadId]
  )

  const dashboardOwnsOrgState =
    activeView === 'ztc-dashboard' &&
    (ztcSection === 'cards' ||
      ztcSection === 'org' ||
      ztcSection === 'shared' ||
      ztcSection === 'guide')

  // Keep primary org state active whenever the Company Sidebar shell is mounted so empty departments never vanish across views.
  const needsPrimaryOrg = botsEnabled

  const primaryOrg = usePelagoOrgState({
    hostId: activeHost.hostId,
    target: activeHost.target,
    enabled: needsPrimaryOrg && !dashboardOwnsOrgState
  })

  const activeEntityHostId = activeBot?.hostId ?? activeGroup?.hostId ?? null
  const crossHostId =
    activeEntityHostId && activeEntityHostId !== activeHost.hostId ? activeEntityHostId : null
  const crossHostTarget = useMemo(() => {
    if (!crossHostId) {
      return activeHost.target
    }
    const matched = hosts.find((entry) => entry.hostId === crossHostId)
    return matched?.target ?? botTarget({ hostId: crossHostId })
  }, [activeHost.target, crossHostId, hosts])

  const secondaryOrg = usePelagoOrgState({
    hostId: crossHostId ?? activeHost.hostId,
    target: crossHostTarget,
    enabled: botsEnabled && crossHostId !== null
  })

  const primaryDepartments = primaryOrg.state?.departments ?? EMPTY_DEPARTMENTS
  const secondaryDepartments = secondaryOrg.state?.departments ?? EMPTY_DEPARTMENTS
  const primaryGroupMeta = primaryOrg.state?.groupMeta ?? EMPTY_GROUP_META
  const secondaryGroupMeta = secondaryOrg.state?.groupMeta ?? EMPTY_GROUP_META

  const orgContextValue = useMemo(() => {
    const departmentsByHost = new Map<string, readonly PelagoDepartmentRecord[]>()
    const groupMetaByHost = new Map<string, readonly PelagoGroupMetaRecord[]>()
    if (primaryDepartments.length > 0) {
      departmentsByHost.set(activeHost.hostId, primaryDepartments)
    }
    if (primaryGroupMeta.length > 0) {
      groupMetaByHost.set(activeHost.hostId, primaryGroupMeta)
    }
    if (crossHostId && secondaryDepartments.length > 0) {
      departmentsByHost.set(crossHostId, secondaryDepartments)
    }
    if (crossHostId && secondaryGroupMeta.length > 0) {
      groupMetaByHost.set(crossHostId, secondaryGroupMeta)
    }
    return { departmentsByHost, groupMetaByHost }
  }, [
    activeHost.hostId,
    crossHostId,
    primaryDepartments,
    primaryGroupMeta,
    secondaryDepartments,
    secondaryGroupMeta
  ])

  const deptNameById = useMemo(
    () => buildDepartmentLookupMaps(primaryDepartments).deptNameById,
    [primaryDepartments]
  )

  const activeEntityHostLabel = activeEntityHostId
    ? (hostOptions.find((entry) => entry.id === activeEntityHostId)?.label ?? null)
    : null
  const activeBotTarget = activeBot
    ? (hosts.find((entry) => entry.hostId === activeBot.hostId)?.target ?? botTarget(activeBot))
    : activeHost.target
  const activeEntitySameHostBots = useMemo(() => {
    if (!activeEntityHostId) {
      return []
    }
    return activeEntityHostId === activeHost.hostId
      ? hostBots
      : allBots.filter((entry) => entry.hostId === activeEntityHostId)
  }, [activeEntityHostId, activeHost.hostId, allBots, hostBots])
  const activeEntityDepartments = activeEntityHostId
    ? (orgContextValue.departmentsByHost.get(activeEntityHostId) ?? EMPTY_DEPARTMENTS)
    : EMPTY_DEPARTMENTS
  const activeEntityGroupMeta = activeEntityHostId
    ? (orgContextValue.groupMetaByHost.get(activeEntityHostId) ?? EMPTY_GROUP_META)
    : EMPTY_GROUP_META
  const activeEntityOrgLoaded = activeEntityHostId
    ? activeEntityHostId === activeHost.hostId
      ? primaryOrg.state !== null
      : secondaryOrg.state !== null
    : true

  return {
    hosts,
    activeHost,
    hostOptions,
    setSelectedHostId,
    activeWorktreeId,
    hostBots,
    hostGroups,
    primaryDepartments,
    deptNameById,
    orgContextValue,
    activeBot,
    activeGroup,
    activeGroupRoom,
    activeGroupThreadId,
    activeBotTarget,
    activeEntityHostLabel,
    activeEntitySameHostBots,
    activeEntityDepartments,
    activeEntityGroupMeta,
    activeEntityOrgLoaded
  }
}
