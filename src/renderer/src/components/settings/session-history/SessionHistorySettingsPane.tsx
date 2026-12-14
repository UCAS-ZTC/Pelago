import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Info } from 'lucide-react'
import { hasAnyEnabledExternalAgents } from '../../../../../shared/agent-launch/catalog/pelago-external-agent-policy'
import type { GlobalSettings } from '../../../../../shared/settings/global-settings-types'
import {
  AiVaultSearchSettingsSchema,
  resolveAiVaultSearchSettings
} from '../../../../../shared/ai-vault/search/ai-vault-search-settings'
import {
  getLocalExecutionHostLabel,
  LOCAL_EXECUTION_HOST_ID,
  toRuntimeExecutionHostId
} from '../../../../../shared/execution-host/execution-host'
import { folderWorkspaceKey } from '../../../../../shared/workspace/identity/workspace-scope'
import { isWorktreeRetiredByRemoval } from '../../../../../shared/worktree/removal/removal-visibility'
import { getEffectivePelagoWorkspaceTier } from '@/app-shell/appearance/pelago-experience-mode-store'
import {
  isBotOrGroupHomeWorkspace,
  openCodeWorkspaceFromRail
} from '@/components/app-rail/pelago-code-workspace-switch'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { translateLocalExecutionHostLabel } from '@/runtime/hosts/display/execution-host-label'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { translate } from '@/i18n/i18n'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { useBots } from '@/lib/bot-catalog'
import { switchPelagoWorkspaceTier } from '@/pelago-shell/pelago-mode-workspace-memory'
import { useAppStore } from '@/store/index'
import { selectFolderWorkspaces } from '@/store/workspaces/catalog/workspace-record-fields'
import { SettingsRow } from '../form-controls/SettingsFormControls'
import { SettingsGroup } from '../section-layout/SettingsGroup'
import { SessionSearchAdvancedSection } from './SessionSearchAdvancedSection'
import { SessionHistoryComputerRow } from './SessionHistoryComputerRow'
import { SessionHistoryServerRow } from './SessionHistoryServerRow'
import { SessionSearchComputerList } from './SessionSearchComputerList'
import {
  isTurnOnableSessionSearchState,
  orderSessionSearchServers,
  type SessionSearchComputerEntry,
  type SessionSearchComputerState
} from './session-search-computer-rollup'
import {
  sessionSearchCheckingMessage,
  sessionSearchReadErrorMessage,
  sessionSearchStatusDetails,
  sessionSearchStatusMessage
} from '../../session-search/session-search-status'
import { useSessionSearchStatus } from '../../session-search/use-session-search-status'
import { useRuntimeEnvironmentCatalog } from '../runtime-environments/catalog/use-runtime-environment-catalog'

export function SessionHistorySettingsPane({
  settings,
  updateSettings
}: {
  settings: GlobalSettings
  updateSettings: (updates: Partial<GlobalSettings>) => Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const policy = resolveAiVaultSearchSettings(settings)
  const isWebClient = isWebClientLocation()
  const closeSettingsPage = useAppStore((state) => state.closeSettingsPage)
  const markFeatureTipsSeen = useAppStore((state) => state.markFeatureTipsSeen)
  const hasExternalAgents = hasAnyEnabledExternalAgents(settings.pelagoEnabledExternalAgents)
  const bots = useBots()
  const worktreesByRepo = useAppStore((state) => state.worktreesByRepo)
  const folderWorkspaces = useAppStore(selectFolderWorkspaces)
  const hasCodeWorktree = useMemo(() => {
    const hasGitWorktree = Object.values(worktreesByRepo ?? {})
      .flat()
      .some((wt) => !wt.isArchived && !isWorktreeRetiredByRemoval(wt))
    if (hasGitWorktree) {
      return true
    }
    const botHomeKeys = new Set<string>()
    for (const bot of bots) {
      if (bot.folderWorkspaceId) {
        botHomeKeys.add(folderWorkspaceKey(bot.folderWorkspaceId))
      }
    }
    return folderWorkspaces.some((folder) => {
      if (folder.isArchived || folder.orcadRetained) {
        return false
      }
      const key = folderWorkspaceKey(folder.id)
      return !botHomeKeys.has(key) && !isBotOrGroupHomeWorkspace(key, null)
    })
  }, [bots, folderWorkspaces, worktreesByRepo])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [refresh, setRefresh] = useState(0)
  const [serverStates, setServerStates] = useState<Record<string, SessionSearchComputerState>>({})
  const { environments, detailsByEnvironmentId } = useRuntimeEnvironmentCatalog()
  const localRead = useSessionSearchStatus({
    executionHostId: LOCAL_EXECUTION_HOST_ID,
    active: policy.enabled && !isWebClient,
    refresh
  })
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  const servers = isWebClient ? [] : environments
  const localEntry: SessionSearchComputerEntry = {
    id: LOCAL_EXECUTION_HOST_ID,
    name: translateLocalExecutionHostLabel(getLocalExecutionHostLabel()),
    state: policy.enabled ? 'on' : 'off'
  }
  const serverEntries = servers.map((environment) => ({
    id: environment.id,
    name: environment.name,
    state: serverStates[environment.id] ?? 'checking',
    environment
  }))
  const orderedServers = orderSessionSearchServers(serverEntries)
  const enableableServers = serverEntries.filter((entry) =>
    isTurnOnableSessionSearchState(entry.state)
  )

  const handleServerState = useCallback(
    (environmentId: string, state: SessionSearchComputerState) => {
      setServerStates((current) =>
        current[environmentId] === state ? current : { ...current, [environmentId]: state }
      )
    },
    []
  )

  function writePolicy(updates: Partial<typeof policy>): Promise<void> {
    if (updates.enabled !== undefined) {
      // Changing search proves discovery; later disabling it must not re-offer the tip.
      markFeatureTipsSeen(['agent-session-search'])
    }
    return updateSettings({
      aiVaultSearch: AiVaultSearchSettingsSchema.parse({ ...policy, ...updates })
    })
  }

  async function save(updates: Partial<typeof policy>): Promise<void> {
    setBusy(true)
    setError(null)
    try {
      await writePolicy(updates)
    } catch {
      if (mounted.current) {
        setError(saveErrorMessage())
      }
    } finally {
      if (mounted.current) {
        setBusy(false)
      }
    }
  }

  function toggleEnabled(): Promise<void> {
    return save({ enabled: !policy.enabled })
  }

  /** Act on current row state without persisting a separate enable-all preference. */
  async function enableOnAllComputers(): Promise<void> {
    setBusy(true)
    setError(null)
    try {
      if (!policy.enabled) {
        try {
          await writePolicy({ enabled: true })
        } catch {
          setError(saveErrorMessage())
        }
      }
      // Handle hosts serially and keep one failure from stopping the rest.
      for (const entry of enableableServers) {
        try {
          await window.api.aiVault.setSearchEnabled(toRuntimeExecutionHostId(entry.id), true)
        } catch {
          setError(serverToggleErrorMessage(entry.name))
        }
      }
    } finally {
      if (mounted.current) {
        setBusy(false)
        setRefresh((value) => value + 1)
      }
    }
  }

  /** False when the settings write failed or the pane went away, so the delete is skipped. */
  async function turnSearchOffBeforeDelete(): Promise<boolean> {
    try {
      await writePolicy({ enabled: false })
    } catch {
      if (mounted.current) {
        setError(saveErrorMessage())
      }
      return false
    }
    return mounted.current
  }

  // Disabled search must not display progress from an earlier status response.
  const localStatus = policy.enabled ? localRead.status : null
  let localStatusText: string | undefined
  if (policy.enabled) {
    localStatusText = localRead.failed
      ? sessionSearchReadErrorMessage(t)
      : localStatus
        ? sessionSearchStatusMessage(localStatus, t, intlLocale)
        : sessionSearchCheckingMessage(t)
  }

  const handleOpenInSidebar = (): void => {
    if (!hasCodeWorktree) {
      return
    }
    closeSettingsPage()
    if (getEffectivePelagoWorkspaceTier() !== 'pro') {
      switchPelagoWorkspaceTier('pro', { exitZen: true })
    }
    void openCodeWorkspaceFromRail(useAppStore, { ensureOpen: true })
      .catch((err: unknown) => {
        console.error(
          '[session-history] Failed to open code workspace before AI Vault search:',
          err
        )
      })
      .finally(() => {
        useAppStore.getState().showAiVaultSearch()
      })
  }

  return (
    <SettingsGroup>
      {!hasExternalAgents ? (
        <div
          data-pelago-session-history-direct-notice=""
          className="mb-2 flex items-start gap-2.5 rounded-lg border border-border/80 bg-muted/30 px-3.5 py-3 text-xs text-muted-foreground"
        >
          <Info className="mt-0.5 size-4 shrink-0 text-foreground/75" aria-hidden />
          <div className="min-w-0 space-y-0.5">
            <p className="font-medium text-foreground">
              {t(
                'pelago.sessionHistory.directNoticeTitle',
                'Session History indexes external CLI transcripts'
              )}
            </p>
            <p className="leading-relaxed">
              {t(
                'pelago.sessionHistory.directNoticeBody',
                'Pelago Direct employee conversations and workspace chats are saved directly inside each AI employee and workspace. Enable external CLI harnesses in Settings → Agents if you also want to index external transcripts.'
              )}
            </p>
          </div>
        </div>
      ) : null}
      <div data-settings-row="" className="space-y-1 py-3">
        <Label className="select-text">
          {t('sessionHistory.settings.indexComputers', 'Search inside sessions')}
        </Label>
        <p className="select-text text-xs text-muted-foreground">
          {isWebClient
            ? t(
                'sessionHistory.settings.webUnsupported',
                'Turn on session search from the Orca desktop app on that computer.'
              )
            : t(
                'sessionHistory.settings.computersConsent',
                'Each computer keeps its own searchable index of agent conversations. Authenticated paired clients can receive search results.'
              )}
        </p>
      </div>
      {enableableServers.length === 0 ? null : (
        <div className="flex items-center justify-end pt-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => void enableOnAllComputers()}
          >
            {t('sessionHistory.settings.enableOnAll', 'Enable everywhere')}
          </Button>
        </div>
      )}
      <SessionSearchComputerList
        local={
          <SessionHistoryComputerRow
            kind="local"
            name={localEntry.name}
            checked={policy.enabled}
            disabled={busy || isWebClient}
            onToggle={() => void toggleEnabled()}
            {...(isWebClient || localStatusText === undefined
              ? {}
              : { status: localStatusText, details: sessionSearchStatusDetails(localStatus, t) })}
          />
        }
        servers={orderedServers.map((entry) => ({
          id: entry.id,
          node: (
            <SessionHistoryServerRow
              environment={entry.environment}
              details={detailsByEnvironmentId[entry.id]}
              refresh={refresh}
              onError={setError}
              onStateChange={handleServerState}
            />
          )
        }))}
      />
      {isWebClient ? null : (
        <SettingsRow
          label={t('sessionHistory.settings.openInSidebar', 'Open in the sidebar')}
          description={t(
            'sessionHistory.settings.openInSidebarCopy',
            'Type what you remember, or ask an agent: “find the session where we fixed the login timeout.”'
          )}
          control={
            hasCodeWorktree ? (
              <Button type="button" variant="outline" size="sm" onClick={handleOpenInSidebar}>
                {t('sessionHistory.settings.open', 'Open')}
              </Button>
            ) : (
              <TooltipProvider>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <span className="inline-flex">
                      <Button type="button" variant="outline" size="sm" disabled>
                        {t('sessionHistory.settings.open', 'Open')}
                      </Button>
                    </span>
                  </TooltipTrigger>
                  <TooltipContent side="left" sideOffset={6} className="max-w-xs">
                    {t(
                      'pelago.sessionHistory.noCodeWorktreeTooltip',
                      'Open or add a code project first to browse Session History in the right sidebar.'
                    )}
                  </TooltipContent>
                </Tooltip>
              </TooltipProvider>
            )
          }
        />
      )}
      <SessionSearchAdvancedSection
        enabled={policy.enabled}
        disabled={isWebClient}
        turnSearchOff={turnSearchOffBeforeDelete}
        onError={setError}
        onCleared={() => setRefresh((value) => value + 1)}
      />
      {error ? (
        <p role="alert" className="pb-3 text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </SettingsGroup>
  )
}

function saveErrorMessage(): string {
  return translate('sessionHistory.settings.saveError', 'Could not save. Try again.')
}

function serverToggleErrorMessage(host: string): string {
  return translate(
    'sessionHistory.settings.serverToggleError',
    'Could not change session search on {{host}}. Try again.',
    { host }
  )
}
