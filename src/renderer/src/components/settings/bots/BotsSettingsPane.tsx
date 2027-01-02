import type { ReactNode } from 'react'
import { ArrowUpRight, Layers } from 'lucide-react'
import type { GlobalSettings } from '../../../../../shared/settings/global-settings-types'
import { ORCA_CLOUD_TEAM_POLICY_FLAGS } from '../../../../../shared/orca-profiles/orca-cloud-team-policy'
import { navigateFromRail } from '@/components/app-rail/app-rail-navigation'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { useOrcaTeamFeatureBlocked } from '@/lib/orca-team-policy'
import { runtimeTargetEnvironmentId } from '@/runtime/rpc/targets/runtime-client-target'
import { useAppStore } from '@/store/index'
import { useAppStateValue } from '@/store/retained-views/app-state-view'
import { showPelagoPlace } from '@/pelago-shell/pelago-page-places'
import { SettingsSwitchRow } from '../form-controls/SettingsFormControls'
import type { SettingsHostScope } from '../host-scope/settings-host-scope'
import { matchesSettingsSearch } from '../search/settings-search'
import { SettingsGroupHeader } from '../section-layout/SettingsGroup'
import { WorkspaceCleanupSettingsPane } from '../workspace-cleanup/WorkspaceCleanupSettingsPane'
import { getWorkspaceCleanupSettingsSearchParts } from '../workspace-cleanup/workspace-cleanup-settings-search'
import { useBotSettingsAccounts, useBotSettingsComputers } from './bot-settings-computers'
import { BotAccountGroup, BotComputerGroup } from './BotSettingsGroups'

/** The bots switch and this computer's bot settings, then each Orca account and each computer with bots. */
export function BotsSettingsPane({
  settings,
  updateSettings,
  updateCleanupSettings,
  cleanupHostScope,
  cleanupHostPicker
}: {
  settings: GlobalSettings
  updateSettings: (updates: Partial<GlobalSettings>) => void
  updateCleanupSettings: (updates: Partial<GlobalSettings>) => Promise<void> | void
  cleanupHostScope: SettingsHostScope
  cleanupHostPicker?: ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  const computers = useBotSettingsComputers()
  const accounts = useBotSettingsAccounts(computers)
  const blocked = useOrcaTeamFeatureBlocked(ORCA_CLOUD_TEAM_POLICY_FLAGS.bots)
  const enabled = !blocked && settings.botsEnabled !== false
  const query = useAppStateValue((state) => state.settingsSearchQuery)
  const showCleanup = matchesSettingsSearch(query, [
    getWorkspaceCleanupSettingsSearchParts().botWorkspaces
  ])
  const enableRow = (
    <SettingsSwitchRow
      label={t('settings.bots.enable', 'Enable bots')}
      description={
        blocked
          ? t('settings.bots.teamDisabled', 'Bots are turned off by your team.')
          : t(
              'settings.bots.enableDescription',
              'Shows bots on this computer, including bots on your servers, and lets this computer’s bots take messages and run automations. Turning this off hides them; their folders, memory and chats stay where they are.'
            )
      }
      checked={enabled}
      disabled={blocked}
      onChange={() => updateSettings({ botsEnabled: !enabled })}
    />
  )
  return (
    <div className="space-y-8">
      <div>
        {enableRow}
        {enabled ? (
          <SettingsSwitchRow
            label={t('settings.bots.askNewHomeChat', 'Ask before a new Home Chat')}
            description={t(
              'settings.bots.askNewHomeChatDescription',
              'Confirm before New Home Chat replaces the conversation a bot carries.'
            )}
            checked={!settings.skipNewHomeChatConfirm}
            onChange={() =>
              updateSettings({ skipNewHomeChatConfirm: !settings.skipNewHomeChatConfirm })
            }
          />
        ) : null}
      </div>
      {showCleanup ? (
        <div className="space-y-3">
          <SettingsGroupHeader
            title={t('components.settings.workspaceCleanup.automatic.title', 'Automatic cleanup')}
            action={cleanupHostPicker}
            wrapAction
          />
          <WorkspaceCleanupSettingsPane
            key={runtimeTargetEnvironmentId(cleanupHostScope.target) ?? 'local'}
            hostScope={cleanupHostScope}
            settings={settings}
            updateSettings={updateCleanupSettings}
            botRuleOnly
          />
        </div>
      ) : null}
      {enabled ? (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card/50 px-4 py-3">
            <div className="flex min-w-0 items-center gap-2.5">
              <Layers className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              <div className="min-w-0">
                <div className="text-sm font-medium text-foreground">
                  {t('ztc.settings.sharedBrainLinkTitle', 'Policies, knowledge and organization')}
                </div>
                <p className="text-xs text-muted-foreground">
                  {t(
                    'ztc.settings.sharedBrainLinkDesc',
                    'Company policies, shared memory and the defaults for new employees are in Policies & Knowledge; departments and reporting lines are in Organization.'
                  )}
                </p>
              </div>
            </div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() =>
                navigateFromRail(() => {
                  const s = useAppStore.getState()
                  if (s.activeView === 'settings') {
                    s.closeSettingsPage()
                  }
                  showPelagoPlace('policies')
                })
              }
            >
              <span>{t('ztc.settings.openTeamShared', 'Open')}</span>
              <ArrowUpRight className="size-3.5" />
            </Button>
          </div>
          {settings.pelagoCloudCompatEnabled === true
            ? accounts.map((account) => (
                <BotAccountGroup key={account.email ?? ''} account={account} />
              ))
            : null}
          {computers.map((computer) => (
            <BotComputerGroup key={computer.hostId} computer={computer} />
          ))}
        </div>
      ) : null}
    </div>
  )
}
