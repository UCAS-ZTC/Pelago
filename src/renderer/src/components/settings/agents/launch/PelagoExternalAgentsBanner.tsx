// Banner in Settings > Agents clarifying that external IDE/CLI harnesses are opt-in and off by default.
import { ArrowUpRight, Layers, PowerOff, ShieldCheck } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import { normalizePelagoEnabledExternalAgents } from '../../../../../../shared/agent-launch/catalog/pelago-external-agent-policy'
import type { GlobalSettings } from '../../../../../../shared/settings/global-settings-types'

export function PelagoExternalAgentsBanner({
  settings,
  onDisableAll
}: {
  settings: GlobalSettings
  onDisableAll: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const enabledCount = normalizePelagoEnabledExternalAgents(
    settings.pelagoEnabledExternalAgents
  ).length

  const handleOpenModels = (): void => {
    const store = useAppStore.getState()
    store.openSettingsTarget({ pane: 'models', repoId: null })
    store.openSettingsPage()
  }

  return (
    <div
      data-slot="pelago-external-agents-banner"
      className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-border bg-card px-4 py-3.5"
    >
      <div className="flex min-w-0 flex-1 items-start gap-2.5">
        <ShieldCheck className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-xs font-semibold text-foreground">
              {t(
                'pelago.settings.externalAgents.title',
                'External IDE / CLI Engines (Optional · Off by Default)'
              )}
            </h3>
            <Badge variant={enabledCount > 0 ? 'secondary' : 'outline'}>
              <span className="text-3xs tabular-nums">
                {enabledCount > 0
                  ? t('pelago.settings.externalAgents.enabledBadge', '{{count}} enabled', {
                      count: enabledCount
                    })
                  : t('pelago.settings.externalAgents.noneBadge', 'All off · Clean UI')}
              </span>
            </Badge>
          </div>
          <p className="text-2xs leading-relaxed text-muted-foreground">
            {t(
              'pelago.settings.externalAgents.desc',
              'Pelago uses its built-in Model Routing Center (your own API keys & route groups) by default. Turn on specific external CLIs/IDEs below only if you want them to appear in chat model pickers and launch menus.'
            )}
          </p>
        </div>
      </div>

      <div className="flex shrink-0 flex-wrap items-center gap-1.5">
        <Button type="button" size="xs" variant="secondary" onClick={handleOpenModels}>
          <Layers className="size-3.5" aria-hidden />
          <span>{t('pelago.settings.externalAgents.openModelsBtn', 'Open Model Routing Center')}</span>
          <ArrowUpRight className="size-3" aria-hidden />
        </Button>
        {enabledCount > 0 ? (
          <Button type="button" size="xs" variant="ghost" onClick={onDisableAll}>
            <PowerOff className="size-3.5" aria-hidden />
            <span>{t('pelago.settings.externalAgents.disableAllBtn', 'Disable all')}</span>
          </Button>
        ) : null}
      </div>
    </div>
  )
}
