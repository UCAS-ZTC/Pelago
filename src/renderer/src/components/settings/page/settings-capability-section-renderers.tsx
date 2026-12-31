import { runtimeTargetEnvironmentId } from '@/runtime/rpc/targets/runtime-client-target'
import { ArrowUpRight, Link2, ListChecks, SlidersHorizontal } from 'lucide-react'
import { navigateFromRail } from '@/components/app-rail/app-rail-navigation'
import { Button } from '@/components/ui/button'
import { useAppStore } from '@/store/index'
import { AccountsPane } from '../accounts/AccountsPane'
import { getProviderAccountsOwnerKey } from '@/runtime/provider-accounts/observations/runtime-provider-accounts-client'
import { AgentsPane } from '../agents/AgentsPane'
import { ModelsSettingsPane } from '../models/ModelsSettingsPane'
import { AgentDefaultSurfaceSection } from '../agents/surfaces/AgentDefaultSurfaceSection'
import { ComputerUsePane } from '../computer-use/ComputerUsePane'
import { LINEAR_INTEGRATION_SECTION_ID } from '../../integrations/task-trackers/task-provider-integration-section-ids'
import { LinearAgentSkillPane } from '../skills/linear/LinearAgentSkillPane'
import { OrchestrationPane } from '../orchestration/OrchestrationPane'
import { VoicePane } from '../voice/VoicePane'
import { SettingsSection } from '../section-layout/SettingsSection'
import { McpServersSettings } from '../mcp-servers/McpServersSettings'
import { SettingsHostScopeUnavailableNotice } from '../host-scope/SettingsHostScopePicker'
import { LOCAL_SETTINGS_HOST_SCOPE } from '../host-scope/settings-host-scope'
import { wslHostDistroForTarget } from '@/runtime/provider-accounts/ownership/wsl-host-account-owner'
import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'
import { getSettingsHostServerName, type SettingsRenderContext } from './settings-render-context'

export function renderModelsSettingsSection(
  context: SettingsRenderContext,
  t: Translate = translate
): React.JSX.Element {
  const { model, navigation, view } = context
  return (
    <SettingsSection
      id="models"
      title={t('pelago.settings.models.title', 'Model Routing Center')}
      description={t(
        'pelago.settings.models.description',
        'Manage your own API keys, local compatible / Ollama gateways, cross-provider route groups, and default model.'
      )}
      searchEntries={navigation.getSectionSearchEntries('models')}
    >
      {view.isSectionMounted('models') ? (
        <ModelsSettingsPane settings={model.settings} hostScope={model.settingsHostScope} />
      ) : null}
    </SettingsSection>
  )
}

export function renderAgentsSettingsSection(
  context: SettingsRenderContext,
  t: Translate = translate
): React.JSX.Element {
  const { model, navigation, terminal, view } = context
  return (
    <SettingsSection
      id="agents"
      title={t('auto.components.settings.Settings.8afa676615', 'Agents')}
      description={t(
        'auto.components.settings.Settings.ec1ba547f7',
        'Manage AI agents, set a default, and customize commands.'
      )}
      searchEntries={navigation.getSectionSearchEntries('agents')}
    >
      {view.isSectionMounted('agents') ? (
        <div className="space-y-8">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-card px-4 py-3">
            <div className="flex min-w-0 items-start gap-2.5">
              <SlidersHorizontal className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
              <div className="min-w-0 space-y-0.5">
                <p className="text-xs font-medium text-foreground">
                  {t('ztc.modelRegistry.agentsShortcutTitle', 'Model Tiers & Multi-Model Routing')}
                </p>
                <p className="text-2xs text-muted-foreground">
                  {t(
                    'ztc.modelRegistry.agentsShortcutDesc',
                    'Configure Economy / Balanced / Frontier models, specialty tags, wildcard rules (e.g. opencode::ollama/*), and cross-provider failover chains.'
                  )}
                </p>
              </div>
            </div>
            <Button
              type="button"
              size="xs"
              variant="outline"
              onClick={() =>
                navigateFromRail(() => {
                  const s = useAppStore.getState()
                  if (s.activeView === 'settings') {
                    s.closeSettingsPage()
                  }
                  useAppStore.getState().openZtcDashboardPage('shared', { sharedTab: 'models' })
                })
              }
            >
              <span>{t('ztc.modelRegistry.agentsShortcutBtn', 'Configure')}</span>
              <ArrowUpRight className="size-3" aria-hidden="true" />
            </Button>
          </div>
          {/* A web page's server is set from a desktop; its caption names "this computer". */}
          {model.showDesktopOnlySettings || model.settingsHostScope.target.kind === 'local' ? (
            <AgentDefaultSurfaceSection
              key={runtimeTargetEnvironmentId(model.settingsHostScope.target) ?? 'local'}
              settings={model.settings}
              hostScope={model.settingsHostScope}
            />
          ) : null}
          <AgentsPane
            settings={model.settings}
            updateSettings={model.updateSettings}
            hostScope={model.settingsHostScope}
            showDeleteAgentHistory
            wslSupportedPlatform={terminal.localWslSupportedPlatform}
            wslAvailable={terminal.localWindowsRuntimeCapabilities.wslAvailable}
            wslDistros={terminal.localWindowsRuntimeCapabilities.wslDistros}
            wslCapabilitiesLoading={terminal.localWindowsRuntimeCapabilities.isLoading}
          />
        </div>
      ) : null}
    </SettingsSection>
  )
}

export function renderMcpServersSettingsSection(
  context: SettingsRenderContext,
  t: Translate = translate
): React.JSX.Element {
  const { model, navigation, view } = context
  return (
    <SettingsSection
      id="mcp-servers"
      title={t('settings.mcpServers.title', 'Connected tools (MCP)')}
      description={t(
        'settings.mcpServers.description',
        'External tools (MCP) your employees and AI apps can use. Changes apply to new chats.'
      )}
      searchEntries={navigation.getSectionSearchEntries('mcp-servers')}
      // A server's page draws its own header: its logo, name and address.
      hideHeader={model.mcpServerSubPage !== null}
    >
      {!view.isSectionMounted('mcp-servers') ? null : !model.settingsHostScope.available ? (
        <SettingsHostScopeUnavailableNotice />
      ) : (
        <McpServersSettings
          key={runtimeTargetEnvironmentId(model.settingsHostScope.target) ?? 'local'}
          target={model.settingsHostScope.target}
          subPage={model.mcpServerSubPage}
          onSubPage={model.setMcpServerSubPage}
        />
      )}
    </SettingsSection>
  )
}

export function renderAccountsSettingsSection(
  context: SettingsRenderContext,
  t: Translate = translate
): React.JSX.Element {
  const { model, navigation, terminal, view } = context
  const wslHostDistro = wslHostDistroForTarget(
    model.settingsHostScope.target,
    model.runtimeEnvironments
  )
  return (
    <SettingsSection
      id="accounts"
      title={t('auto.components.settings.Settings.4198aae333', 'AI provider accounts')}
      description={t(
        'auto.components.settings.Settings.21f09426ea',
        'Optional. Orca works with your existing provider logins; add accounts only if you want Orca to help switch between them.'
      )}
      searchEntries={navigation.getSectionSearchEntries('accounts')}
    >
      {!view.isSectionMounted('accounts') ? null : !model.settingsHostScope.available ? (
        <SettingsHostScopeUnavailableNotice />
      ) : wslHostDistro ? (
        // A WSL host's orcad has no account services; this desktop owns its distro's accounts.
        <AccountsPane
          key={wslHostDistro ?? getProviderAccountsOwnerKey(model.settingsHostScope.target)}
          nativeAccounts={model.nativeAccounts}
          onAccountLocationChange={model.releaseNativeAccounts}
          settings={model.settings}
          updateSettings={model.updateSettings}
          updateSettingsOrThrow={model.updateSettingsOrThrow}
          hostScope={LOCAL_SETTINGS_HOST_SCOPE}
          wslHostDistro={wslHostDistro}
          wslSupportedPlatform={terminal.localWslSupportedPlatform}
          wslAvailable={terminal.localWindowsRuntimeCapabilities.wslAvailable}
          wslDistros={terminal.localWindowsRuntimeCapabilities.wslDistros}
          wslCapabilitiesLoading={terminal.localWindowsRuntimeCapabilities.isLoading}
        />
      ) : (
        <AccountsPane
          key={wslHostDistro ?? getProviderAccountsOwnerKey(model.settingsHostScope.target)}
          nativeAccounts={model.nativeAccounts}
          onAccountLocationChange={model.releaseNativeAccounts}
          settings={model.settings}
          updateSettings={model.updateSettings}
          updateSettingsOrThrow={model.updateSettingsOrThrow}
          hostScope={model.settingsHostScope}
          wslSupportedPlatform={terminal.runtimeWslSupportedPlatform}
          wslAvailable={terminal.windowsTerminalCapabilities.wslAvailable}
          wslDistros={terminal.windowsTerminalCapabilities.wslDistros}
          wslCapabilitiesLoading={terminal.windowsTerminalCapabilities.isLoading}
          accountOwnerPlatform={terminal.windowsTerminalCapabilities.hostPlatform}
        />
      )}
    </SettingsSection>
  )
}

export function renderOrchestrationSettingsSection(
  context: SettingsRenderContext,
  t: Translate = translate
): React.JSX.Element {
  const { model, navigation, view } = context
  return (
    <SettingsSection
      id="orchestration"
      title={t('auto.components.settings.Settings.00c3a7950d', 'Orchestration')}
      description={t(
        'auto.components.settings.Settings.475980f53d',
        'Coordinate multiple coding agents through Orca.'
      )}
      searchEntries={navigation.getSectionSearchEntries('orchestration')}
    >
      {view.isSectionMounted('orchestration') ? (
        <OrchestrationPane settings={model.settings} updateSettings={model.updateSettings} />
      ) : null}
    </SettingsSection>
  )
}

function LinearSetupGuidanceCard({ t }: { t: Translate }): React.JSX.Element {
  const openPane = (pane: 'integrations' | 'tasks', sectionId?: string) => {
    const state = useAppStore.getState()
    state.openSettingsTarget({ pane, repoId: null, ...(sectionId ? { sectionId } : {}) })
    state.openSettingsPage()
  }
  return (
    <div
      data-pelago-linear-setup-card=""
      className="flex flex-col gap-3 rounded-xl border border-border bg-card p-5"
    >
      <div className="space-y-1">
        <p className="text-sm font-medium text-foreground">
          {t(
            'pelago.settings.linear.notConnectedTitle',
            'Connect Linear to enable the Linear skill'
          )}
        </p>
        <p className="text-xs leading-relaxed text-muted-foreground">
          {t(
            'pelago.settings.linear.notConnectedDesc',
            'Add a Linear API key in Integrations or configure Task Sources first. Once connected, you can install the Linear agent skill, browse issues, and link workspaces.'
          )}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          size="xs"
          onClick={() => openPane('integrations', LINEAR_INTEGRATION_SECTION_ID)}
        >
          <Link2 className="size-3.5" aria-hidden="true" />
          <span>{t('pelago.settings.linear.connectBtn', 'Connect Linear')}</span>
        </Button>
        <Button type="button" size="xs" variant="outline" onClick={() => openPane('tasks')}>
          <ListChecks className="size-3.5" aria-hidden="true" />
          <span>{t('pelago.settings.linear.openTasksBtn', 'Task sources')}</span>
        </Button>
      </div>
    </div>
  )
}

export function renderLinearSettingsSection(
  context: SettingsRenderContext,
  t: Translate = translate
): React.JSX.Element {
  const { model, navigation, view } = context
  return (
    <SettingsSection
      id="linear"
      title={t('auto.components.settings.Settings.linearTitle', 'Linear')}
      description={t(
        'pelago.settings.linear.description',
        'How Linear works in Pelago, setup checklist, agent skill, and example prompts.'
      )}
      searchEntries={navigation.getSectionSearchEntries('linear')}
    >
      {view.isSectionMounted('linear') ? (
        model.linearConnected ? (
          <LinearAgentSkillPane />
        ) : (
          <LinearSetupGuidanceCard t={t} />
        )
      ) : null}
    </SettingsSection>
  )
}

export function renderDesktopCapabilitySettingsSections(
  context: SettingsRenderContext,
  t: Translate = translate
): React.JSX.Element | null {
  const { model, navigation, view } = context
  const serverName = getSettingsHostServerName(model, t)
  return model.showDesktopOnlySettings ? (
    <>
      <SettingsSection
        id="computer-use"
        title={t('auto.components.settings.Settings.3f3e11cb5d', 'Computer use')}
        description={t(
          'auto.components.settings.Settings.7118953f14',
          'Enable agents to control any app on your computer.'
        )}
        searchEntries={navigation.getSectionSearchEntries('computer-use')}
      >
        {view.isSectionMounted('computer-use') ? <ComputerUsePane /> : null}
      </SettingsSection>

      <SettingsSection
        id="voice"
        title={t('auto.components.settings.Settings.5063bb47a5', 'Voice')}
        description={
          serverName === null
            ? t('components.settings.voice.pageDescription', 'Talk instead of typing in any pane.')
            : t(
                'components.settings.voice.localOnlyNotice',
                'Talk instead of typing in any pane. These settings apply to this computer only; {{host}} keeps its own.',
                { host: serverName }
              )
        }
        searchEntries={navigation.getSectionSearchEntries('voice')}
      >
        {view.isSectionMounted('voice') ? (
          <VoicePane
            settings={model.settings}
            updateSettings={model.updateSettings}
            writeSourceControlAiSettings={context.interactions.writeSourceControlAiSettingsOrThrow}
          />
        ) : null}
      </SettingsSection>
    </>
  ) : null
}
