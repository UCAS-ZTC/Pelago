import { runWithFinally } from '@/lib/run-with-finally'
import { useEffect, useRef, useState } from 'react'
import { useFloatingWorkspaceShortcutLabel } from '@/lib/keyboard/with-shortcut-hint'
import { useAppStore } from '../../../store/index'
import { selectFloatingWorkspaceHasUnread } from '../../../store/workspaces/floating/floating-workspace-unread-selector'
import type { TuiAgent } from '../../../../../shared/agent-launch/catalog/tui-agent'
import type { ProviderRateLimits } from '../../../../../shared/agent-usage/rate-limits/rate-limit-types'
import {
  hasAnyEnabledExternalAgents,
  isStatusBarProviderAllowedByPelagoPolicy
} from '../../../../../shared/agent-launch/catalog/pelago-external-agent-policy'
import { normalizeUsagePercentageDisplay } from '../../../../../shared/agent-usage/display/usage-percentage-display'
import { normalizeStatusBarUsageMode } from '../../../../../shared/status-bar/status-bar-usage-mode'
import { isStatusBarItemAvailable, isZcodeStatusBarItemAvailable } from './status-bar-agent-gating'
import {
  getVisibleUsageProvider,
  isAnyUsageProviderFetching,
  isUsageEmptyState
} from './status-bar-provider-visibility'
import {
  getUsageProviderAccountsSectionId,
  usageRowSignInOpensSettings
} from '../usage/usage-provider-settings-target'
import { useStatusBarMenuFocusHandoff } from '../usage/ProviderDetailsMenu'
import { CLOSE_ALL_CONTEXT_MENUS_EVENT } from '@/lib/overlay-interaction/close-all-context-menus'
import {
  getUsageOwnerHostScope,
  useOwnerUsageRateLimits,
  type OwnerUsageRateLimits
} from '../usage/use-owner-usage-rate-limits'
import { isOwnerNotSetUpPlaceholder } from '../usage/owner-usage-rate-limits'
import { useTranslate } from '@/i18n/use-translate'

const EMPTY_EXTERNAL_AGENTS: readonly TuiAgent[] = []

export function useStatusBarController(floatingTerminalOpen: boolean) {
  const localRateLimits = useAppStore((s) => s.rateLimits)
  // Why: with a remote account owner the agents run there, so its usage is the one to show.
  const ownerUsage = useOwnerUsageRateLimits(localRateLimits)
  return useStatusBarControllerWithOwner(floatingTerminalOpen, ownerUsage)
}

export function useStatusBarControllerWithOwner(
  floatingTerminalOpen: boolean,
  ownerUsage: OwnerUsageRateLimits
) {
  const t = useTranslate()
  const floatingTerminalShortcut = useFloatingWorkspaceShortcutLabel('floatingTerminal.toggle')
  const { rateLimits, remoteOwner, refreshRemote } = ownerUsage
  const remoteOwned = remoteOwner !== null
  const settings = useAppStore((s) => s.settings)
  const refreshRateLimits = useAppStore((s) => s.refreshRateLimits)
  const openSettingsTarget = useAppStore((s) => s.openSettingsTarget)
  const openSettingsPage = useAppStore((s) => s.openSettingsPage)
  const usagePercentageDisplay = normalizeUsagePercentageDisplay(
    useAppStore((s) => s.usagePercentageDisplay)
  )
  const statusBarUsageMode = normalizeStatusBarUsageMode(useAppStore((s) => s.statusBarUsageMode))
  const setStatusBarUsageMode = useAppStore((s) => s.setStatusBarUsageMode)
  const [usageMenuOpen, setUsageMenuOpen] = useState(false)
  const usageMenuFocusHandoff = useStatusBarMenuFocusHandoff()
  const statusBarVisible = useAppStore((s) => s.statusBarVisible)
  const statusBarItems = useAppStore((s) => s.statusBarItems)
  const recordFeatureInteraction = useAppStore((s) => s.recordFeatureInteraction)
  // Why: reuse the floating-button's unread dot so activity shows for either trigger location (see FloatingTerminalToggleButton).
  const hasFloatingUnread = useAppStore(selectFloatingWorkspaceHasUnread)
  const floatingTerminalEnabled = settings?.floatingTerminalEnabled === true
  const floatingTerminalTriggerLocation =
    settings?.floatingTerminalTriggerLocation ?? 'floating-button'
  // Why: gate per-CLI bars on PATH detection so an uninstalled agent isn't shown a noisy empty bar (auto re-shows when installed).
  const localDetectedAgentIds = useAppStore((s) => s.detectedAgentIds)
  // Why: PATH detection describes this viewer, not the remote host whose bars are shown.
  const detectedAgentIds = remoteOwned ? null : localDetectedAgentIds
  const ensureDetectedAgents = useAppStore((s) => s.ensureDetectedAgents)
  // Why: pet segment is driven purely by experimentalPet, not statusBarItems, to avoid double-toggling the surface (see design doc).
  const petEnabled = useAppStore((s) => s.settings?.experimentalPet === true)
  const toggleStatusBarItem = useAppStore((s) => s.toggleStatusBarItem)
  const usageEmptyStateDismissed = useAppStore((s) => s.usageEmptyStateDismissed)
  const mountedRef = useRef(true)
  const [isRefreshing, setIsRefreshing] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [menuPoint, setMenuPoint] = useState({ x: 0, y: 0 })
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])
  useEffect(() => {
    const closeMenu = (): void => setMenuOpen(false)
    window.addEventListener(CLOSE_ALL_CONTEXT_MENUS_EVENT, closeMenu)
    return () => window.removeEventListener(CLOSE_ALL_CONTEXT_MENUS_EVENT, closeMenu)
  }, [])
  const enabledExternalAgents = settings?.pelagoEnabledExternalAgents ?? EMPTY_EXTERNAL_AGENTS
  const hasEnabledExternalUsageProviders = hasAnyEnabledExternalAgents(enabledExternalAgents)
  useEffect(() => {
    if (hasEnabledExternalUsageProviders) {
      void ensureDetectedAgents()
    }
  }, [ensureDetectedAgents, hasEnabledExternalUsageProviders])

  const refreshDetectedAgents = useAppStore((s) => s.refreshDetectedAgents)

  if (!statusBarVisible) {
    return null
  }

  const {
    claude,
    codex,
    opencodeGo,
    kimi,
    antigravity,
    minimax,
    grok,
    cursor,
    copilot,
    zcode,
    muse,
    deepseek
  } = rateLimits
  // Use owner-specific durable setup flags; viewer credentials cannot establish remote configuration.
  const usageSettings = {
    ...(remoteOwned ? {} : settings),
    minimaxCookieConfigured: rateLimits.minimaxCookieConfigured,
    minimaxApiKeyConfigured: rateLimits.minimaxApiKeyConfigured,
    opencodeGoApiKeyConfigured: rateLimits.opencodeGoApiKeyConfigured,
    grokAuthConfigured: rateLimits.grokAuthConfigured,
    cursorAuthConfigured: rateLimits.cursorAuthConfigured,
    copilotAuthConfigured: rateLimits.copilotAuthConfigured,
    zcodePlanApiKeyConfigured: rateLimits.zcodePlanApiKeyConfigured,
    deepseekApiKeyConfigured: rateLimits.deepseekApiKeyConfigured
  }
  const visibleClaude = getVisibleUsageProvider('claude', claude, usageSettings)
  const visibleCodex = getVisibleUsageProvider('codex', codex, usageSettings)
  const visibleKimi = getVisibleUsageProvider('kimi', kimi, usageSettings)
  const visibleAntigravity = getVisibleUsageProvider('antigravity', antigravity, usageSettings)
  const visibleMiniMax = getVisibleUsageProvider('minimax', minimax, usageSettings)
  const visibleGrok = getVisibleUsageProvider('grok', grok, usageSettings)
  const visibleCursor = getVisibleUsageProvider('cursor', cursor, usageSettings)
  const visibleCopilot = getVisibleUsageProvider('copilot', copilot, usageSettings)
  const visibleZcode = getVisibleUsageProvider('zcode', zcode, usageSettings)
  const visibleMuse = getVisibleUsageProvider('muse', muse, usageSettings)
  const visibleDeepSeek = getVisibleUsageProvider('deepseek', deepseek, usageSettings)
  const isProviderAllowedByPolicy = (id: ProviderRateLimits['provider']): boolean =>
    isStatusBarProviderAllowedByPelagoPolicy(id, enabledExternalAgents)
  const showCliProvider = (
    id: 'claude' | 'codex' | 'antigravity' | 'kimi' | 'grok' | 'muse',
    visible: ProviderRateLimits | null
  ): boolean =>
    visible !== null &&
    statusBarItems.includes(id) &&
    isStatusBarItemAvailable(id, detectedAgentIds, enabledExternalAgents)
  const showPolicyProvider = (
    id: 'minimax' | 'cursor' | 'copilot' | 'deepseek' | 'opencode-go',
    visible: ProviderRateLimits | null
  ): boolean => visible !== null && statusBarItems.includes(id) && isProviderAllowedByPolicy(id)
  const showClaude = showCliProvider('claude', visibleClaude)
  const showCodex = showCliProvider('codex', visibleCodex)
  const showKimi = showCliProvider('kimi', visibleKimi)
  const showAntigravity = showCliProvider('antigravity', visibleAntigravity)
  const showMiniMax = showPolicyProvider('minimax', visibleMiniMax)
  const showGrok = showCliProvider('grok', visibleGrok)
  const showCursor = showPolicyProvider('cursor', visibleCursor)
  const showCopilot = showPolicyProvider('copilot', visibleCopilot)
  const showZcode =
    visibleZcode !== null &&
    statusBarItems.includes('zcode') &&
    isZcodeStatusBarItemAvailable(
      detectedAgentIds,
      rateLimits.zcodePlanApiKeyConfigured,
      enabledExternalAgents
    )
  const showMuse = showCliProvider('muse', visibleMuse)
  const showDeepSeek = showPolicyProvider('deepseek', visibleDeepSeek)
  const visibleOpencodeGo = getVisibleUsageProvider('opencode-go', opencodeGo, usageSettings)
  const showOpencodeGo = showPolicyProvider('opencode-go', visibleOpencodeGo)
  const showSsh = statusBarItems.includes('ssh')
  const showResourceUsage = statusBarItems.includes('resource-usage')
  const showPorts = statusBarItems.includes('ports')
  const showGitBlame = statusBarItems.includes('git-blame')
  const showFloatingTerminalToggle =
    floatingTerminalEnabled && floatingTerminalTriggerLocation === 'status-bar'
  // Respect per-item visibility in the roster so its trigger cannot bypass hidden status items.
  const rosterProviders = [
    showClaude ? visibleClaude : null,
    showCodex ? visibleCodex : null,
    showAntigravity ? visibleAntigravity : null,
    showOpencodeGo ? visibleOpencodeGo : null,
    showKimi ? visibleKimi : null,
    showMiniMax ? visibleMiniMax : null,
    showGrok ? visibleGrok : null,
    showCursor ? visibleCursor : null,
    showCopilot ? visibleCopilot : null,
    showZcode ? visibleZcode : null,
    showMuse ? visibleMuse : null,
    showDeepSeek ? visibleDeepSeek : null
  ]
    .filter((p): p is ProviderRateLimits => p !== null)
    // Why: the usage row clips from the end, so placeholders give way first.
    .sort((a, b) => Number(isOwnerNotSetUpPlaceholder(a)) - Number(isOwnerNotSetUpPlaceholder(b)))
  const hasVisibleUsageMeters = rosterProviders.length > 0
  const anyVisible = hasEnabledExternalUsageProviders && hasVisibleUsageMeters
  const isEmptyUsageState =
    hasEnabledExternalUsageProviders && isUsageEmptyState(rateLimits, usageSettings)
  const showEmptyUsageCta = isEmptyUsageState && !usageEmptyStateDismissed
  const anyFetching = hasEnabledExternalUsageProviders && isAnyUsageProviderFetching(rateLimits)

  const floatingTerminalActionLabel = floatingTerminalOpen
    ? t('auto.components.status.bar.floatingWorkspace.minimize', 'Minimize Floating Workspace')
    : t('auto.components.status.bar.floatingWorkspace.show', 'Show Floating Workspace')
  const showFloatingWorkspaceAttentionDot = !floatingTerminalOpen && hasFloatingUnread

  const hostScope = getUsageOwnerHostScope(remoteOwner)
  const handleRefresh = async (): Promise<void> => {
    if (isRefreshing || !hostScope || !hasEnabledExternalUsageProviders) {
      return
    }
    const displayedAccounts = (['claude', 'codex'] as const).filter((provider) =>
      provider === 'claude' ? showClaude : showCodex
    )
    setIsRefreshing(true)
    await runWithFinally(
      () =>
        Promise.all([
          (refreshRemote ?? refreshRateLimits)(displayedAccounts),
          refreshDetectedAgents(undefined, { wakeWslDistro: true, userInitiated: true })
        ]),
      () => {
        if (mountedRef.current) {
          setIsRefreshing(false)
        }
      }
    )
  }
  const handleUsageDetails = (): void => {
    if (!hostScope) {
      return
    }
    setUsageMenuOpen(false)
    openSettingsTarget({ pane: 'stats', repoId: null, hostScope })
    openSettingsPage()
  }
  const handleOpenProviderAccounts = (provider: ProviderRateLimits['provider'] | null): void => {
    if (!hostScope) {
      return
    }
    const sectionId = provider ? getUsageProviderAccountsSectionId(provider) : null
    // Why: a placeholder for a CLI-owned provider still leads to the host's accounts.
    if (provider && !sectionId && !remoteOwner) {
      return
    }
    setUsageMenuOpen(false)
    openSettingsTarget({
      pane: 'accounts',
      repoId: null,
      hostScope,
      ...(sectionId ? { sectionId } : {})
    })
    openSettingsPage()
  }
  // Desktop manages WSL-via-orcad Claude rosters locally, so only non-WSL remote owners redirect sign-in to Settings.
  const canSignInFromUsageRow = (provider: ProviderRateLimits['provider']): boolean =>
    hostScope !== null &&
    usageRowSignInOpensSettings(provider, settings, remoteOwner !== null && !remoteOwner.wslDistro)
  const handleUsageMenuOpenChange = (nextOpen: boolean): void => {
    if (nextOpen) {
      usageMenuFocusHandoff.reset()
      recordFeatureInteraction('usage-tracking')
    }
    setUsageMenuOpen(nextOpen)
  }

  return {
    anyFetching,
    anyVisible,
    canSignInFromUsageRow,
    detectedAgentIds,
    enabledExternalAgents,
    floatingTerminalActionLabel,
    floatingTerminalShortcut,
    handleManageAccounts: () => handleOpenProviderAccounts(null),
    handleOpenProviderAccounts,
    handleRefresh,
    handleUsageDetails,
    handleUsageMenuOpenChange,
    hasEnabledExternalUsageProviders,
    hasVisibleUsageMeters,
    isEmptyUsageState,
    isRefreshing,
    menuOpen,
    menuPoint,
    ownerUsage,
    petEnabled,
    recordFeatureInteraction,
    remoteOwner,
    rosterProviders,
    setMenuOpen,
    setMenuPoint,
    setStatusBarUsageMode,
    showEmptyUsageCta,
    showFloatingTerminalToggle,
    showFloatingWorkspaceAttentionDot,
    showGitBlame,
    showPorts,
    showResourceUsage,
    showSsh,
    statusBarItems,
    statusBarUsageMode,
    toggleStatusBarItem,
    usageMenuFocusHandoff,
    usageMenuOpen,
    usagePercentageDisplay
  }
}

export type StatusBarController = NonNullable<ReturnType<typeof useStatusBarController>>
