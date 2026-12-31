import { Activity, Blocks, GitCommitHorizontal, Plug, Server } from 'lucide-react'
import React from 'react'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { ShortcutKeyCombo } from '@/components/ui/ShortcutKeyCombo'
import { useShortcutKeyComboDetails } from '@/lib/keyboard/useShortcutLabel'
import { togglePluginsSettings } from '@/components/settings/navigation/open-plugins-settings'
import { shouldShowPluginsStatusSegment } from '@/components/app-rail/plugins-rail-page-visibility'
import { isPairedWebClientWindow } from '@/app-shell/chrome/desktop-window-chrome'
import { useAppStore } from '@/store/index'
import { AgentIcon } from '@/components/agent/icons/AgentIcon'
import { ClaudeIcon, MiniMaxIcon, OpenAIIcon, OpenCodeGoIcon } from '../accounts/provider-icons'
import { useTranslate } from '@/i18n/use-translate'
import { usePelagoWorkspaceTier } from '@/app-shell/appearance/pelago-experience-mode-store'
import { usePelagoStatusBarStyle } from '@/pelago-shell/pelago-atelier-preferences'
import { switchPelagoWorkspaceTier } from '@/pelago-shell/pelago-mode-workspace-memory'
import { isStatusBarItemAvailable, isZcodeStatusBarItemAvailable } from './status-bar-agent-gating'
import type { StatusBarController } from './use-status-bar-controller'

export function StatusBarVisibilityMenu({
  controller
}: {
  controller: StatusBarController
}): React.JSX.Element {
  const t = useTranslate()
  const isSimpleMode = usePelagoWorkspaceTier() === 'simple'
  const statusBarStyle = usePelagoStatusBarStyle()
  const proBadgeLabel = t('ztc.statusBar.proBadge', 'Pro')
  const {
    detectedAgentIds,
    enabledExternalAgents,
    hasEnabledExternalUsageProviders,
    hasVisibleUsageMeters,
    menuOpen,
    menuPoint,
    ownerUsage,
    recordFeatureInteraction,
    setMenuOpen,
    statusBarItems,
    toggleStatusBarItem
  } = controller
  const sshShownInSimpleSurface =
    statusBarStyle === 'compact' ||
    (statusBarStyle === 'dock' && (hasEnabledExternalUsageProviders || hasVisibleUsageMeters))
  const sshRequiresProSwitch = isSimpleMode && !sshShownInSimpleSurface
  // Plugins moved here from its status bar icon; with the app rail on it lives on the rail instead.
  const showPlugins =
    useAppStore((s) => shouldShowPluginsStatusSegment(s.settings)) && !isPairedWebClientWindow()
  const pluginsShortcut = useShortcutKeyComboDetails('view.plugins')
  const toggleProStatusBarItem = (
    item: 'ssh' | 'resource-usage' | 'ports' | 'git-blame',
    feature?: 'ssh' | 'resource-manager' | 'ports'
  ): void => {
    if (feature) {
      recordFeatureInteraction(feature)
    }
    const willEnable = !statusBarItems.includes(item)
    toggleStatusBarItem(item)
    if (isSimpleMode && willEnable) {
      switchPelagoWorkspaceTier('pro')
    }
  }

  return (
    <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen} modal={false}>
      <DropdownMenuTrigger asChild>
        <button
          aria-hidden
          tabIndex={-1}
          className="pointer-events-none absolute size-px opacity-0"
          style={{ left: menuPoint.x, top: menuPoint.y }}
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent className="min-w-0 w-fit" sideOffset={0} align="start">
        {isStatusBarItemAvailable('claude', detectedAgentIds, enabledExternalAgents) && (
          <DropdownMenuCheckboxItem
            checked={statusBarItems.includes('claude')}
            onCheckedChange={() => {
              recordFeatureInteraction('usage-tracking')
              toggleStatusBarItem('claude')
            }}
          >
            <ClaudeIcon size={14} />
            {t('auto.components.status.bar.StatusBar.3885eb74d8', 'Claude Usage')}
          </DropdownMenuCheckboxItem>
        )}
        {isStatusBarItemAvailable('codex', detectedAgentIds, enabledExternalAgents) && (
          <DropdownMenuCheckboxItem
            checked={statusBarItems.includes('codex')}
            onCheckedChange={() => {
              recordFeatureInteraction('usage-tracking')
              toggleStatusBarItem('codex')
            }}
          >
            <OpenAIIcon size={14} />
            {t('auto.components.status.bar.StatusBar.c0909c686e', 'Codex Usage')}
          </DropdownMenuCheckboxItem>
        )}
        {isStatusBarItemAvailable('antigravity', detectedAgentIds, enabledExternalAgents) && (
          <DropdownMenuCheckboxItem
            checked={statusBarItems.includes('antigravity')}
            onCheckedChange={() => {
              recordFeatureInteraction('usage-tracking')
              toggleStatusBarItem('antigravity')
            }}
          >
            <AgentIcon agent="antigravity" size={14} />
            {t('auto.components.status.bar.StatusBar.antigravityUsageMenu', 'Antigravity Usage')}
          </DropdownMenuCheckboxItem>
        )}
        {isStatusBarItemAvailable('opencode-go', detectedAgentIds, enabledExternalAgents) && (
          <DropdownMenuCheckboxItem
            checked={statusBarItems.includes('opencode-go')}
            onCheckedChange={() => {
              recordFeatureInteraction('usage-tracking')
              toggleStatusBarItem('opencode-go')
            }}
          >
            <OpenCodeGoIcon size={14} />
            {t('auto.components.status.bar.StatusBar.8c86cd77b0', 'OpenCode Go Usage')}
          </DropdownMenuCheckboxItem>
        )}
        {isStatusBarItemAvailable('kimi', detectedAgentIds, enabledExternalAgents) && (
          <DropdownMenuCheckboxItem
            checked={statusBarItems.includes('kimi')}
            onCheckedChange={() => {
              recordFeatureInteraction('usage-tracking')
              toggleStatusBarItem('kimi')
            }}
          >
            <AgentIcon agent="kimi" size={14} />
            {t('auto.components.status.bar.StatusBar.5e59007df4', 'Kimi Usage')}
          </DropdownMenuCheckboxItem>
        )}
        {isStatusBarItemAvailable('minimax', detectedAgentIds, enabledExternalAgents) && (
          <DropdownMenuCheckboxItem
            checked={statusBarItems.includes('minimax')}
            onCheckedChange={() => {
              recordFeatureInteraction('usage-tracking')
              toggleStatusBarItem('minimax')
            }}
          >
            <MiniMaxIcon size={14} />
            {t('auto.components.status.bar.StatusBar.3bbf140864', 'MiniMax Usage')}
          </DropdownMenuCheckboxItem>
        )}
        {isStatusBarItemAvailable('grok', detectedAgentIds, enabledExternalAgents) && (
          <DropdownMenuCheckboxItem
            checked={statusBarItems.includes('grok')}
            onCheckedChange={() => {
              recordFeatureInteraction('usage-tracking')
              toggleStatusBarItem('grok')
            }}
          >
            <AgentIcon agent="grok" size={14} />
            {t('auto.components.status.bar.StatusBar.grokUsageMenu', 'Grok Usage')}
          </DropdownMenuCheckboxItem>
        )}
        {isZcodeStatusBarItemAvailable(
          detectedAgentIds,
          ownerUsage.rateLimits.zcodePlanApiKeyConfigured,
          enabledExternalAgents
        ) && (
          <DropdownMenuCheckboxItem
            checked={statusBarItems.includes('zcode')}
            onCheckedChange={() => {
              recordFeatureInteraction('usage-tracking')
              toggleStatusBarItem('zcode')
            }}
          >
            <AgentIcon agent="zcode" size={14} />
            {t('auto.components.status.bar.StatusBar.zcodeUsageMenu', 'ZCode Usage')}
          </DropdownMenuCheckboxItem>
        )}
        {isStatusBarItemAvailable('muse', detectedAgentIds, enabledExternalAgents) && (
          <DropdownMenuCheckboxItem
            checked={statusBarItems.includes('muse')}
            onCheckedChange={() => {
              recordFeatureInteraction('usage-tracking')
              toggleStatusBarItem('muse')
            }}
          >
            <AgentIcon agent="muse" size={14} />
            {t('auto.components.status.bar.StatusBar.museUsageMenu', 'Muse Usage')}
          </DropdownMenuCheckboxItem>
        )}
        {isStatusBarItemAvailable('cursor', detectedAgentIds, enabledExternalAgents) && (
          <DropdownMenuCheckboxItem
            checked={statusBarItems.includes('cursor')}
            onCheckedChange={() => {
              recordFeatureInteraction('usage-tracking')
              toggleStatusBarItem('cursor')
            }}
          >
            <AgentIcon agent="cursor" size={14} />
            {t('auto.components.status.bar.StatusBar.cursorUsageMenu', 'Cursor Usage')}
          </DropdownMenuCheckboxItem>
        )}
        {isStatusBarItemAvailable('copilot', detectedAgentIds, enabledExternalAgents) && (
          <DropdownMenuCheckboxItem
            checked={statusBarItems.includes('copilot')}
            onCheckedChange={() => {
              recordFeatureInteraction('usage-tracking')
              toggleStatusBarItem('copilot')
            }}
          >
            <AgentIcon agent="copilot" size={14} />
            {t('auto.components.status.bar.StatusBar.copilotUsageMenu', 'Copilot Usage')}
          </DropdownMenuCheckboxItem>
        )}
        {isStatusBarItemAvailable('deepseek', detectedAgentIds, enabledExternalAgents) && (
          <DropdownMenuCheckboxItem
            checked={statusBarItems.includes('deepseek')}
            onCheckedChange={() => {
              recordFeatureInteraction('usage-tracking')
              toggleStatusBarItem('deepseek')
            }}
          >
            <AgentIcon agent="dsh" size={14} />
            {t('auto.components.status.bar.StatusBar.deepseekUsageMenu', 'DeepSeek Balance')}
          </DropdownMenuCheckboxItem>
        )}
        <DropdownMenuCheckboxItem
          checked={statusBarItems.includes('ssh')}
          onCheckedChange={() => {
            if (sshRequiresProSwitch) {
              toggleProStatusBarItem('ssh', 'ssh')
              return
            }
            recordFeatureInteraction('ssh')
            toggleStatusBarItem('ssh')
          }}
        >
          <Server className="size-3.5" />
          {t('auto.components.status.bar.StatusBar.24ac89df1a', 'Remote Hosts')}
          {sshRequiresProSwitch ? (
            <DropdownMenuShortcut aria-hidden="true">{proBadgeLabel}</DropdownMenuShortcut>
          ) : null}
        </DropdownMenuCheckboxItem>
        <DropdownMenuCheckboxItem
          checked={statusBarItems.includes('resource-usage')}
          onCheckedChange={() => toggleProStatusBarItem('resource-usage', 'resource-manager')}
        >
          <Activity className="size-3.5" />
          {t('auto.components.status.bar.StatusBar.d1e1a7a6bf', 'Resource Manager')}
          {isSimpleMode ? (
            <DropdownMenuShortcut aria-hidden="true">{proBadgeLabel}</DropdownMenuShortcut>
          ) : null}
        </DropdownMenuCheckboxItem>
        <DropdownMenuCheckboxItem
          checked={statusBarItems.includes('ports')}
          onCheckedChange={() => toggleProStatusBarItem('ports', 'ports')}
        >
          <Plug className="size-3.5" />
          {t('auto.components.status.bar.StatusBar.9659e38343', 'Ports')}
          {isSimpleMode ? (
            <DropdownMenuShortcut aria-hidden="true">{proBadgeLabel}</DropdownMenuShortcut>
          ) : null}
        </DropdownMenuCheckboxItem>
        <DropdownMenuCheckboxItem
          checked={statusBarItems.includes('git-blame')}
          onCheckedChange={() => toggleProStatusBarItem('git-blame')}
        >
          <GitCommitHorizontal className="size-3.5" />
          {t('editor.gitBlame.statusBarItem', 'Git Blame')}
          {isSimpleMode ? (
            <DropdownMenuShortcut aria-hidden="true">{proBadgeLabel}</DropdownMenuShortcut>
          ) : null}
        </DropdownMenuCheckboxItem>
        {showPlugins ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={togglePluginsSettings}>
              <Blocks className="size-3.5" />
              {t('auto.components.settings.PluginsSettingsSection.title', 'Plugins')}
              {pluginsShortcut.length > 0 ? (
                <DropdownMenuShortcut>
                  <span className="inline-flex items-center gap-1">
                    {pluginsShortcut.map((combo) => (
                      <ShortcutKeyCombo
                        key={`${combo.doubleTap}:${combo.keys.join('+')}`}
                        keys={combo.keys}
                        doubleTap={combo.doubleTap}
                      />
                    ))}
                  </span>
                </DropdownMenuShortcut>
              ) : null}
            </DropdownMenuItem>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
