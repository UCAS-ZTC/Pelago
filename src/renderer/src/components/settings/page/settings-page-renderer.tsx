import { SettingsHeader } from '../navigation/SettingsHeader'
import { getGeneralSubPageTitle } from '../general/general-sub-pages'
import { ActiveSettingsSectionProvider } from '../section-layout/SettingsSection'
import { SettingsContentScrollElementProvider } from './settings-content-scroll-element'
import { SettingsSidebar } from '../navigation/SettingsSidebar'
import { cn } from '@/lib/class-names'
import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'
import type { SettingsInteractionController } from './use-settings-interaction-controller'
import type { SettingsRenderContext } from './settings-render-context'
import { ActiveSettingsSectionContent } from './settings-lazy-section-groups'
import { isWideSettingsSectionId } from './settings-view-model'
import { botIdFromSettingsSectionId, isBotsSettingsSection } from '../bots/bot-settings-section-ids'
import {
  SettingsHostScopePicker,
  shouldShowSettingsHostScopePicker
} from '../host-scope/SettingsHostScopePicker'

export function renderSettingsLoading(
  interactions: SettingsInteractionController,
  t: Translate = translate
): React.JSX.Element {
  return (
    <div
      ref={interactions.setSettingsRootNode}
      className="settings-view-shell flex min-h-0 flex-1 overflow-clip bg-background"
    >
      <div className="flex flex-1 items-center justify-center text-muted-foreground">
        {t('auto.components.settings.Settings.c7ad095d96', 'Loading settings...')}
      </div>
    </div>
  )
}

export function renderSettingsPage(
  context: SettingsRenderContext,
  t: Translate = translate
): React.JSX.Element {
  const { model, interactions, navigation, actions, view } = context
  return (
    <div
      ref={interactions.setSettingsRootNode}
      className="settings-view-shell flex min-h-0 flex-1 overflow-clip bg-background"
    >
      <SettingsSidebar
        settings={model.settings}
        activeSectionId={model.activeSectionId}
        generalGroups={view.generalNavGroups}
        repoSections={view.repoNavSections}
        searchCandidates={navigation.searchCandidates}
        searchInputRef={interactions.searchInputRef}
        // Deep-linked panes/modals own focus; plain entry focuses search.
        searchAutoFocus={model.settingsNavigationTarget == null}
        onBack={interactions.closeSettingsPageWithPromptGuard}
        onSelectSection={actions.scrollToSection}
        onOpenSearchResult={(result) => void actions.openSettingsSearchResult(result)}
      />

      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-clip">
        <SettingsHeader
          title={
            // A bot's page is under Bots; its view draws its own crumb below.
            (botIdFromSettingsSectionId(model.activeSectionId) !== null
              ? t('settings.bots.title', 'Bots')
              : navigation.navSections.find((section) => section.id === model.activeSectionId)
                  ?.title) ?? t('settings.breadcrumb.settings', 'Settings')
          }
          subPageTitle={
            model.settingsSearchQuery.trim()
              ? undefined
              : model.activeSectionId === 'general' && model.generalSubPage
                ? getGeneralSubPageTitle(model.generalSubPage, t)
                : model.activeSectionId === 'mcp-servers' && model.mcpServerSubPage
                  ? model.mcpServerSubPage.title
                  : undefined
          }
          onParent={() =>
            model.activeSectionId === 'mcp-servers'
              ? model.setMcpServerSubPage(null)
              : void actions.scrollToSection('general')
          }
          onClose={interactions.closeSettingsPageWithPromptGuard}
          hostPicker={
            !model.isWebClient &&
            !isBotsSettingsSection(model.activeSectionId) &&
            shouldShowSettingsHostScopePicker(
              model.settingsHostScope,
              model.runtimeEnvironments
            ) ? (
              <SettingsHostScopePicker
                scope={model.settingsHostScope}
                environments={model.runtimeEnvironments}
                onChoose={model.setSettingsHostChoice}
              />
            ) : null
          }
        />
        <div
          ref={interactions.setContentScrollNode}
          className={cn(
            'min-h-0 flex-1',
            // Why a stable gutter: pages that start or stop scrolling must not shift sideways.
            view.isFocusedShortcutsPane
              ? 'overflow-clip'
              : 'overflow-y-auto scrollbar-sleek [scrollbar-gutter:stable]'
          )}
        >
          <div
            className={cn(
              'mx-auto flex w-full min-w-0 flex-col gap-6 px-4 pt-6 sm:px-6 lg:px-8',
              view.isFocusedShortcutsPane ? 'h-full pb-6' : 'pb-24',
              view.isFocusedSetupGuidePane ||
                view.isWidePluginsPane ||
                isWideSettingsSectionId(model.activeSectionId)
                ? 'max-w-[min(88rem,100%)]'
                : 'max-w-[min(64rem,100%)]'
            )}
          >
            {navigation.visibleNavSections.length === 0 ? (
              <div className="flex min-h-[24rem] items-center justify-center rounded-2xl border border-dashed border-border/60 bg-card/30 text-sm text-muted-foreground">
                {t(
                  'auto.components.settings.Settings.noSettingsFoundForQuery',
                  'No settings found for "{{value0}}"',
                  { value0: model.settingsSearchQuery.trim() }
                )}
              </div>
            ) : (
              <SettingsContentScrollElementProvider value={interactions.contentScrollElement}>
                <ActiveSettingsSectionProvider value={model.activeSectionId}>
                  <ActiveSettingsSectionContent context={context} t={t} />
                </ActiveSettingsSectionProvider>
              </SettingsContentScrollElementProvider>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
