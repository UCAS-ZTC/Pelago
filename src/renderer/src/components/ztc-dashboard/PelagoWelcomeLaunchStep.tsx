// Step 4 of Pelago's unified 4-step onboarding wizard: Chief setup, visual density, and launch summary.
import type { PelagoExperienceMode } from '@/app-shell/appearance/pelago-experience-mode-store'
import { useTranslate } from '@/i18n/use-translate'
import { getAgentLabel } from '@/lib/agent-catalog/agent-catalog'
import type { Bot as BotRecord, BotAgent } from '../../../../shared/bot-types'
import type { PelagoPrimaryFocus } from './pelago-onboarding-preferences'
import { PelagoWelcomeChiefStep, PelagoWelcomeReadyStep } from './PelagoWelcomeSetupSteps'

export function PelagoWelcomeLaunchStep({
  focus,
  mode,
  onSelectMode,
  themeLabel,
  blueprintLabel,
  terminologyLabel,
  chiefLabel,
  bots,
  chiefBot,
  repoCount,
  defaultBotAgent,
  chiefName,
  onChiefNameChange,
  busy,
  error,
  onCreateChief,
  onPromoteChief,
  onBrowseTemplates,
  onAddProject
}: {
  focus: PelagoPrimaryFocus
  mode: PelagoExperienceMode
  onSelectMode: (next: 'simple' | 'pro') => void
  themeLabel: string
  blueprintLabel: string
  terminologyLabel: string
  chiefLabel?: string
  bots: readonly BotRecord[]
  chiefBot: BotRecord | null
  repoCount: number
  defaultBotAgent: BotAgent | undefined
  chiefName: string
  onChiefNameChange: (value: string) => void
  busy: boolean
  error: string | null
  onCreateChief: () => void
  onPromoteChief: (botId: string) => void
  onBrowseTemplates: () => void
  onAddProject: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const summaryTiles = [
    {
      id: 'theme',
      label: t('ztc.onboarding.steps.theme', 'Theme'),
      value: themeLabel
    },
    {
      id: 'engine',
      label: t('ztc.onboarding.launch.summaryEngine', 'Primary engine'),
      value: defaultBotAgent
        ? getAgentLabel(defaultBotAgent)
        : t('ztc.onboarding.launch.engineAuto', 'Auto-select')
    },
    {
      id: 'blueprint',
      label: t('ztc.onboarding.steps.blueprint', 'Blueprint'),
      value: blueprintLabel
    },
    {
      id: 'terms',
      label: t('ztc.onboarding.blueprint.terminologyLabel', 'Org terminology'),
      value: terminologyLabel
    }
  ]

  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {summaryTiles.map((tile) => (
          <div
            key={tile.id}
            className="min-w-0 rounded-lg border border-border bg-muted/20 px-2.5 py-2"
          >
            <div className="truncate text-3xs text-muted-foreground">{tile.label}</div>
            <div className="mt-0.5 truncate text-xs font-semibold text-foreground">
              {tile.value}
            </div>
          </div>
        ))}
      </div>

      <PelagoWelcomeChiefStep
        focus={focus}
        chiefLabel={chiefLabel}
        bots={bots}
        chiefBot={chiefBot}
        repoCount={repoCount}
        defaultBotAgent={defaultBotAgent}
        chiefName={chiefName}
        onChiefNameChange={onChiefNameChange}
        busy={busy}
        error={error}
        onCreateChief={onCreateChief}
        onPromoteChief={onPromoteChief}
        onBrowseTemplates={onBrowseTemplates}
        onAddProject={onAddProject}
      />

      <PelagoWelcomeReadyStep
        focus={focus}
        mode={mode}
        onSelectMode={onSelectMode}
        chiefName={chiefBot?.name ?? null}
        chiefLabel={chiefLabel}
        repoCount={repoCount}
        hideSummaryTiles
      />
    </div>
  )
}
