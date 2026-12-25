// Dedicated Settings > Models & Keys pane embedding Pelago Model Fabric (API keys, presets, local Magpie & route groups).
import { ArrowUpRight, BarChart3, Bot, Layers, SlidersHorizontal } from 'lucide-react'
import { navigateFromRail } from '@/components/app-rail/app-rail-navigation'
import { PelagoModelFabricSection } from '@/components/settings/bots/ztc-shared/PelagoModelFabricSection'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import { normalizePelagoEnabledExternalAgents } from '../../../../../shared/agent-launch/catalog/pelago-external-agent-policy'
import type { GlobalSettings } from '../../../../../shared/settings/global-settings-types'
import { SettingsHostScopeUnavailableNotice } from '../host-scope/SettingsHostScopePicker'
import type { SettingsHostScope } from '../host-scope/settings-host-scope'

export function ModelsSettingsPane({
  settings,
  hostScope
}: {
  settings: GlobalSettings
  hostScope: SettingsHostScope
}): React.JSX.Element {
  const t = useTranslate()
  const isLocalHost = hostScope.target.kind === 'local'
  const enabledExternalCount = normalizePelagoEnabledExternalAgents(
    settings.pelagoEnabledExternalAgents
  ).length

  if (!hostScope.available) {
    return <SettingsHostScopeUnavailableNotice />
  }

  const openFullModelHub = (): void => {
    navigateFromRail(() => {
      const s = useAppStore.getState()
      if (s.activeView === 'settings') {
        s.closeSettingsPage()
      }
      useAppStore.getState().openZtcDashboardPage('shared', { sharedTab: 'models' })
    })
  }

  const openStatsPane = (): void => {
    const store = useAppStore.getState()
    store.openSettingsTarget({ pane: 'stats', repoId: null, hostScope: hostScope.target })
    store.openSettingsPage()
  }

  const openExternalAgentsPane = (): void => {
    const store = useAppStore.getState()
    store.openSettingsTarget({ pane: 'agents', repoId: null })
    store.openSettingsPage()
  }

  return (
    <div className="@container space-y-6" data-slot="pelago-models-settings-pane">
      <PelagoModelFabricSection target={hostScope.target} offline={!hostScope.available} />

      <div className="grid grid-cols-1 gap-3 @2xl:grid-cols-2">
        <div className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-border bg-card px-4 py-3">
          <div className="flex min-w-0 items-start gap-2.5">
            <SlidersHorizontal
              className="mt-0.5 size-4 shrink-0 text-muted-foreground"
              aria-hidden
            />
            <div className="min-w-0 space-y-0.5">
              <p className="text-xs font-medium text-foreground">
                {t('ztc.modelRegistry.agentsShortcutTitle', 'Model Tiers & Multi-Model Routing')}
              </p>
              <p className="text-2xs text-muted-foreground">
                {t(
                  'pelago.settings.models.tiersDesc',
                  'Configure Economy / Balanced / Frontier tiers, budgets, and per-employee cost analytics.'
                )}
              </p>
            </div>
          </div>
          <div className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
            <Button type="button" size="xs" variant="outline" onClick={openFullModelHub}>
              <span>
                {t('pelago.settings.models.openHubBtn', 'Open Full Routing & FinOps Hub')}
              </span>
              <ArrowUpRight className="size-3" aria-hidden />
            </Button>
            <Button type="button" size="xs" variant="ghost" onClick={openStatsPane}>
              <BarChart3 className="size-3" aria-hidden />
              <span>{t('pelago.settings.models.openStatsBtn', 'Stats & Usage')}</span>
            </Button>
          </div>
        </div>

        {isLocalHost ? (
          <div className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-border bg-card px-4 py-3">
            <div className="flex min-w-0 items-start gap-2.5">
              <Bot className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
              <div className="min-w-0 space-y-0.5">
                <p className="text-xs font-medium text-foreground">
                  {t('pelago.settings.models.externalEnginesTitle', 'External IDE / CLI Engines')}
                </p>
                <p className="text-2xs text-muted-foreground">
                  {enabledExternalCount > 0
                    ? t(
                        'pelago.settings.models.externalEnginesCount',
                        '{{count}} optional external IDE/CLI engine(s) currently enabled in pickers.',
                        { count: enabledExternalCount }
                      )
                    : t(
                        'pelago.settings.models.externalEnginesNone',
                        'All external IDEs are off by default. Turn on Claude Code, Codex, Cursor, etc. only if needed.'
                      )}
                </p>
              </div>
            </div>
            <Button type="button" size="xs" variant="outline" onClick={openExternalAgentsPane}>
              <Layers className="size-3" aria-hidden />
              <span>{t('pelago.settings.models.manageExternalBtn', 'Manage')}</span>
            </Button>
          </div>
        ) : null}
      </div>
    </div>
  )
}
