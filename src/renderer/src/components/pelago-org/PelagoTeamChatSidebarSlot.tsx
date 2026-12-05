// Full-height Team Org-Tree sidebar slot and host-qualified active-team-workspace detector for Bot & Department/Squad chats.
import { useMemo, useState } from 'react'
import { findBotByWorkspace } from '@/components/bots/bot-workspace'
import { HostCombobox, type HostComboboxOption } from '@/components/host-picker/HostCombobox'
import { useTranslate } from '@/i18n/use-translate'
import { useBots, useBotsEnabled } from '@/lib/bot-catalog'
import { useBotGroups } from '@/lib/bot-group-list'
import { useLiveBotHosts } from '@/lib/bot-hosts'
import { getTranslatedExecutionHostLabel } from '@/runtime/hosts/display/execution-host-label'
import { useAppStore } from '@/store/index'
import { botOfHomeWorkspace } from '../../../../shared/bots/bot-homes'
import {
  parseExecutionHostId,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import { getHostSettingOverride } from '../../../../shared/execution-host/host-setting-overrides'
import { parseWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import { usePelagoOrgState } from './pelago-org-client'
import { PelagoTeamOrgSidebar } from './PelagoTeamOrgSidebar'

export function useActiveTeamChatHostId(): ExecutionHostId | null {
  const activeView = useAppStore((s) => s.activeView)
  const activeWorktreeId = useAppStore((s) => s.activeWorktreeId)
  const activeHostId = useAppStore((s) => s.activeWorkspaceExecutionHostId ?? null)
  const botsEnabled = useBotsEnabled()
  const isFolderWorkspace =
    activeView === 'terminal' && parseWorkspaceKey(activeWorktreeId ?? '')?.type === 'folder'
  const bots = useBots(botsEnabled && isFolderWorkspace)
  const groups = useBotGroups(botsEnabled && isFolderWorkspace)

  if (!botsEnabled || !isFolderWorkspace || !activeWorktreeId) {
    return null
  }
  const activeBot = findBotByWorkspace(bots, activeWorktreeId, activeHostId ?? undefined)
  if (activeBot) {
    return activeBot.hostId
  }
  const scopedGroups = activeHostId ? groups.filter((g) => g.hostId === activeHostId) : groups
  return botOfHomeWorkspace(scopedGroups, activeWorktreeId)?.hostId ?? null
}

export function PelagoTeamChatSidebarSlot({
  hostId
}: {
  hostId: ExecutionHostId
}): React.JSX.Element {
  const t = useTranslate()
  const hosts = useLiveBotHosts()
  const allBots = useBots(true)
  const hostSettingOverrides = useAppStore((s) => s.settings?.hostSettingOverrides)
  const runtimeEnvironments = useAppStore((s) => s.runtimeEnvironments)
  const [overrideHost, setOverrideHost] = useState<{
    base: ExecutionHostId
    picked: ExecutionHostId
  } | null>(null)

  // Preserve an offline remote hostId (with its kept bots) instead of silently falling back to local.
  const selectedHostId =
    overrideHost?.base === hostId && hosts.some((entry) => entry.hostId === overrideHost.picked)
      ? overrideHost.picked
      : hostId
  const liveHost = hosts.find((entry) => entry.hostId === selectedHostId) ?? null

  const org = usePelagoOrgState({
    hostId: selectedHostId,
    target: liveHost?.target,
    enabled: liveHost !== null
  })

  const hostOptions = useMemo<HostComboboxOption[]>(() => {
    const settingsSlice = { hostSettingOverrides }
    return hosts.map((host) => {
      const override = getHostSettingOverride(settingsSlice, host.hostId, 'displayLabel')
      const parsed = parseExecutionHostId(host.hostId)
      const envName =
        parsed?.kind === 'runtime'
          ? runtimeEnvironments?.find((env) => env.id === parsed.environmentId)?.name.trim()
          : undefined
      return {
        id: host.hostId,
        label: override || envName || getTranslatedExecutionHostLabel(host.hostId, t)
      }
    })
  }, [hostSettingOverrides, hosts, runtimeEnvironments, t])

  const hostBots = useMemo(
    () => allBots.filter((bot) => bot.hostId === selectedHostId),
    [allBots, selectedHostId]
  )

  return (
    <PelagoTeamOrgSidebar
      key={selectedHostId}
      hostId={selectedHostId}
      target={liveHost?.target}
      bots={hostBots}
      orgState={liveHost ? org.state : null}
      onRefreshOrg={liveHost ? org.refresh : undefined}
      variant="sidebar"
      headerAccessory={
        hosts.length > 1 && liveHost ? (
          <HostCombobox
            value={selectedHostId}
            options={hostOptions}
            size="xs"
            className="w-full"
            ariaLabel={t('ztc.commandCenter.hostPickerAria', 'Select execution host')}
            onChange={(nextHostId) =>
              setOverrideHost({ base: hostId, picked: nextHostId as ExecutionHostId })
            }
          />
        ) : null
      }
    />
  )
}
