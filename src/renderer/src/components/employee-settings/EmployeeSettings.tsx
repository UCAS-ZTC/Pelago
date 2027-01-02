// An employee's settings: one view for the drawer and for Settings › Bots, with six tabs and the subpages over them.
import { useCallback, useState } from 'react'
import { useResetOtherBotConnectorPage } from '@/components/bots/bot-connector-page'
import { openBotAutomations } from '@/components/bots/bot-automation-open'
import { updateBotReporting } from '@/components/bots/bot-update-reporting'
import {
  SettingsControlsOffContext,
  SettingsFlatContext
} from '@/components/bots/settings-view/BotSettingsRows'
import { BotSettingsSubpage } from '@/components/bots/settings-view/BotSettingsSubpage'
import { BotSettingsLeaveGuardContext } from '@/components/bots/settings-view/bot-settings-leave-guard'
import {
  EMPLOYEE_SETTINGS_TABS,
  employeeSubpageTitle,
  type BotSettingsHost,
  type EmployeeSettingsTab
} from '@/components/bots/settings-view/bot-settings-place'
import { useBotPicturePaste } from '@/components/bots/settings-view/use-bot-picture-paste'
import { useDeleteBot } from '@/components/bots/use-delete-bot'
import { requestPelagoOrgStandingNavigation } from '@/components/pelago-org/pelago-org-rail-navigation'
import { useBotHome } from '@/components/settings/bots/use-bot-home-file'
import { usePelagoUnsavedConfirm } from '@/components/settings/bots/ztc-shared/use-pelago-unsaved-confirm'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useTranslate } from '@/i18n/use-translate'
import { useBotHostOffline } from '@/lib/bot-host-views'
import { cn } from '@/lib/class-names'
import { useAppStore } from '@/store'
import type { Bot } from '../../../../shared/bot-types'
import type { BotUpdateParams } from '../../../../shared/rpc-contract/bots-params'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import { EmployeeMemoryTab } from './EmployeeMemoryTab'
import { EmployeePermissionsTab } from './EmployeePermissionsTab'
import { EmployeeProfileTab } from './EmployeeProfileTab'
import { EmployeeRuntimeTab } from './EmployeeRuntimeTab'
import { EmployeeScheduleTab } from './EmployeeScheduleTab'
import {
  EmployeeSettingsBackBar,
  EmployeeSettingsOfflineLine,
  employeeTabTitle
} from './EmployeeSettingsChrome'
import { EmployeeSettingsHeader } from './EmployeeSettingsHeader'
import { EmployeeSettingsFooter } from './EmployeeSettingsParts'
import { EmployeeToolsTab } from './EmployeeToolsTab'
import { useEmployeeProfileForm } from './use-employee-profile-form'
import { useEmployeeRightsForm } from './use-employee-rights-form'
import { useEmployeeSettingsOrg } from './use-employee-settings-org'
import {
  type EmployeeSettingsControl,
  useEmployeeSettingsScreens
} from './use-employee-settings-screens'

export function EmployeeSettings({
  bot,
  host,
  onExit,
  onDeleted,
  controlRef
}: {
  bot: Bot
  host: BotSettingsHost
  /** Closes the drawer, or returns Settings to the Bots list; unsaved changes were asked about. */
  onExit: () => void
  onDeleted: () => void
  controlRef?: React.MutableRefObject<EmployeeSettingsControl | null>
}): React.JSX.Element {
  useResetOtherBotConnectorPage(bot)
  const t = useTranslate()
  const page = host === 'page'
  const home = useBotHome(bot)
  const offline = useBotHostOffline(bot.hostId)
  const cloudCompatEnabled = useAppStore(
    (state) => state.settings?.pelagoCloudCompatEnabled === true
  )
  const onPaste = useBotPicturePaste(bot)
  const deleteBot = useDeleteBot()
  const confirmDiscard = usePelagoUnsavedConfirm()
  const update = useCallback(
    (updates: BotUpdateParams['updates']) => updateBotReporting(bot, updates),
    [bot]
  )
  const org = useEmployeeSettingsOrg(bot)
  const profile = useEmployeeProfileForm(bot, org)
  const rights = useEmployeeRightsForm(bot, org)
  const saving = profile.saving || rights.saving
  const dirty = profile.dirty || rights.dirty
  const askDrafts = async (): Promise<boolean> => {
    if (saving) {
      return false
    }
    const discarded = !dirty || (await confirmDiscard())
    if (dirty && discarded) {
      profile.discard()
      rights.discard()
    }
    return discarded
  }
  const {
    rootRef,
    guards,
    tab,
    subpage,
    memoryTab,
    open,
    selectTab,
    askLeave,
    back,
    exit
  } = useEmployeeSettingsScreens({
    botId: bot.id,
    host,
    dirty,
    askDrafts,
    onExit,
    controlRef
  })
  // A tab once shown stays, so what was typed in it does too.
  const [shown, setShown] = useState<readonly EmployeeSettingsTab[]>([tab])
  if (!shown.includes(tab)) {
    setShown([...shown, tab])
  }

  // In Settings another page simply takes this one's place; the drawer has to close.
  const leave = (): void => {
    if (!page) {
      onExit()
    }
  }
  const leaveThen = async (go: () => void): Promise<void> => {
    if (await askLeave()) {
      leave()
      go()
    }
  }
  const openGranted = (): void => {
    requestPelagoOrgStandingNavigation({ botId: bot.id })
    useAppStore.getState().openZtcDashboardPage('shared', { sharedTab: 'approvals' })
  }
  const openAutomations = (): void =>
    openBotAutomations({
      workspaceId: folderWorkspaceKey(bot.folderWorkspaceId),
      name: bot.name,
      hostId: bot.hostId
    })
  const removeEmployee = async (): Promise<void> => {
    if (await deleteBot(bot)) {
      profile.discard()
      rights.discard()
      onDeleted()
    }
  }

  const unsaved: Partial<Record<EmployeeSettingsTab, boolean>> = {
    profile: profile.dirty,
    permissions: rights.dirty
  }
  const form = tab === 'profile' ? profile : tab === 'permissions' ? rights : null
  const tabBody = (shownTab: EmployeeSettingsTab): React.JSX.Element => {
    switch (shownTab) {
      case 'profile':
        return <EmployeeProfileTab bot={bot} org={org} form={profile} update={update} />
      case 'permissions':
        return (
          <EmployeePermissionsTab
            bot={bot}
            org={org}
            form={rights}
            cloudCompatEnabled={cloudCompatEnabled}
            update={update}
            open={open}
            onOpenGranted={() => void leaveThen(openGranted)}
          />
        )
      case 'runtime':
        return (
          <EmployeeRuntimeTab
            bot={bot}
            folderPath={home?.folderPath ?? null}
            update={update}
            onPolicySaved={org.refresh}
          />
        )
      case 'tools':
        return (
          <EmployeeToolsTab
            bot={bot}
            cloudCompatEnabled={cloudCompatEnabled}
            update={update}
            open={open}
          />
        )
      case 'memory':
        return <EmployeeMemoryTab bot={bot} home={home} update={update} open={open} />
      case 'schedule':
        return (
          <EmployeeScheduleTab
            bot={bot}
            update={update}
            open={open}
            onOpenAutomations={() => void leaveThen(openAutomations)}
          />
        )
    }
  }

  const column = page ? null : 'min-h-0 flex-1'
  const gutter = page ? null : 'px-8 @max-[420px]/settings-view:px-4'
  return (
    <BotSettingsLeaveGuardContext.Provider value={guards}>
      {/* Its server is down: the last read shows dimmed. Rows still open their pages; controls are off. */}
      <SettingsControlsOffContext.Provider value={offline}>
        <div
          ref={rootRef}
          data-employee-settings={bot.id}
          onPaste={onPaste}
          className={cn(
            '@container/settings-view flex min-w-0 flex-col',
            page ? 'mx-auto w-full' : 'min-h-0 flex-1',
            page ? (subpage ? 'max-w-[min(64rem,100%)]' : 'max-w-[min(48rem,100%)]') : null
          )}
        >
          {subpage ? (
            <div className={cn('flex min-w-0 flex-col', column)}>
              <EmployeeSettingsBackBar
                label={t('pelago.employeeSettings.back', 'Back to {{tab}}', {
                  tab: employeeTabTitle(tab, t)
                })}
                name={bot.name}
                title={employeeSubpageTitle(subpage)}
                page={page}
                onBack={() => void back()}
                onClose={page ? undefined : () => void exit()}
              />
              <div
                data-employee-settings-screen="subpage"
                role="region"
                tabIndex={-1}
                aria-label={employeeSubpageTitle(subpage)}
                className={cn(
                  'flex min-w-0 flex-col gap-[18px] pt-4 pb-6 outline-none',
                  column,
                  gutter,
                  page ? null : 'scrollbar-sleek overflow-x-hidden overflow-y-auto'
                )}
              >
                <EmployeeSettingsOfflineLine bot={bot} />
                <fieldset
                  disabled={offline}
                  className={cn(
                    'flex min-w-0 flex-col gap-[18px]',
                    subpage === 'soul' ? column : null,
                    offline ? 'opacity-60' : null
                  )}
                >
                  <BotSettingsSubpage
                    bot={bot}
                    home={home}
                    page={subpage}
                    memoryTab={memoryTab}
                    update={update}
                  />
                </fieldset>
              </div>
            </div>
          ) : null}
          <div hidden={subpage !== null} className={cn('flex min-w-0 flex-col', column)}>
            {page ? (
              <EmployeeSettingsBackBar
                label={t('bots.settingsView.backToBots', 'Back to Bots')}
                name={bot.name}
                page
                onBack={() => void exit()}
              />
            ) : null}
            <div className={cn('shrink-0', gutter, page ? 'pt-2' : 'pt-7')}>
              <EmployeeSettingsHeader
                bot={bot}
                org={org}
                cloudCompatEnabled={cloudCompatEnabled}
                saving={saving}
                update={update}
                askLeave={askLeave}
                onLeave={leave}
                onClose={page ? undefined : () => void exit()}
              />
            </div>
            <Tabs
              value={tab}
              onValueChange={(next) => {
                const chosen = EMPLOYEE_SETTINGS_TABS.find((entry) => entry === next)
                if (chosen) {
                  selectTab(chosen)
                }
              }}
              className={cn('mt-3', column)}
            >
              <div className={cn('shrink-0', gutter)}>
                <TabsList
                  variant="line"
                  size="settings"
                  aria-label={t('pelago.employeeSettings.tabsAria', 'Parts of the settings')}
                >
                  {EMPLOYEE_SETTINGS_TABS.map((entry) => (
                    <TabsTrigger key={entry} value={entry}>
                      {employeeTabTitle(entry, t)}
                      {unsaved[entry] ? (
                        <span
                          data-employee-settings-unsaved={entry}
                          className="size-1.5 shrink-0 rounded-full bg-primary"
                        >
                          <span className="sr-only">
                            {t('pelago.employeeSettings.unsaved', 'Unsaved changes')}
                          </span>
                        </span>
                      ) : null}
                    </TabsTrigger>
                  ))}
                </TabsList>
              </div>
              <div
                data-employee-settings-screen="tabs"
                className={cn(
                  'min-w-0 pt-4 pb-6',
                  column,
                  gutter,
                  page ? null : 'scrollbar-sleek overflow-x-hidden overflow-y-auto'
                )}
              >
                <EmployeeSettingsOfflineLine bot={bot} />
                {EMPLOYEE_SETTINGS_TABS.filter((entry) => shown.includes(entry)).map((entry) => (
                  <TabsContent key={entry} value={entry} forceMount hidden={entry !== tab}>
                    <div
                      className={cn('flex min-w-0 flex-col gap-6', offline ? 'opacity-60' : null)}
                    >
                      <SettingsFlatContext.Provider value={true}>
                        {tabBody(entry)}
                      </SettingsFlatContext.Provider>
                    </div>
                  </TabsContent>
                ))}
              </div>
            </Tabs>
            {form ? (
              <EmployeeSettingsFooter
                form={form}
                page={page}
                deleteDisabled={saving}
                onDelete={() => void removeEmployee()}
              />
            ) : null}
          </div>
        </div>
      </SettingsControlsOffContext.Provider>
    </BotSettingsLeaveGuardContext.Provider>
  )
}
