// Step 4 of Pelago's unified 4-step onboarding wizard: Chief setup, visual density, and launch summary.
import { CalendarClock, FolderGit2, Play } from 'lucide-react'
import type { PelagoExperienceMode } from '@/app-shell/appearance/pelago-experience-mode-store'
import { Badge } from '@/components/ui/badge'
import { Switch } from '@/components/ui/switch'
import { useTranslate } from '@/i18n/use-translate'
import { getAgentLabel } from '@/lib/agent-catalog/agent-catalog'
import type { Bot as BotRecord, BotAgent } from '../../../../shared/bot-types'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import {
  isWorkspaceAwareBlueprint,
  usePrimaryBlueprintWorkspace
} from './pelago-blueprint-context'
import type { PelagoCompanyBlueprintId } from './pelago-company-blueprints'
import type { PelagoPrimaryFocus } from './pelago-onboarding-preferences'
import {
  setPelagoWelcomeEnableDailyBriefing,
  setPelagoWelcomeRunFirstStarter,
  usePelagoBlueprintStarterPipelines,
  usePelagoWelcomeEnableDailyBriefing,
  usePelagoWelcomeRunFirstStarter
} from './pelago-welcome-starter-options'
import { PelagoWelcomeChiefStep, PelagoWelcomeReadyStep } from './PelagoWelcomeSetupSteps'

export function PelagoWelcomeLaunchStep({
  focus,
  mode,
  onSelectMode,
  themeLabel,
  blueprintLabel,
  selectedBlueprintId = null,
  hasReadyFabric = true,
  hostId,
  terminologyLabel,
  chiefLabel,
  bots,
  chiefBot,
  repoCount,
  defaultBotAgent,
  modelServiceLabel,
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
  selectedBlueprintId?: PelagoCompanyBlueprintId | null
  hasReadyFabric?: boolean
  hostId?: ExecutionHostId
  terminologyLabel: string
  chiefLabel?: string
  bots: readonly BotRecord[]
  chiefBot: BotRecord | null
  repoCount: number
  defaultBotAgent: BotAgent | undefined
  /** The AI service connected for Pelago's own engine, if any. */
  modelServiceLabel?: string | null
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
  const starterPipelinesEnabled = usePelagoBlueprintStarterPipelines()
  const enableDailyBriefing = usePelagoWelcomeEnableDailyBriefing()
  const runFirstStarter = usePelagoWelcomeRunFirstStarter()
  const detectedWorkspace = usePrimaryBlueprintWorkspace(hostId)
  const primaryWorkspace = isWorkspaceAwareBlueprint(selectedBlueprintId) ? detectedWorkspace : null
  const hasSelectedBlueprint = selectedBlueprintId !== null
  // Pelago's own engine runs on the service just connected, so that is the name to show.
  const engineName =
    defaultBotAgent === 'pelago-direct'
      ? (modelServiceLabel ??
        t('ztc.onboarding.launch.engineNotConnected', 'No AI model connected yet'))
      : defaultBotAgent
        ? getAgentLabel(defaultBotAgent)
        : null
  const summaryTiles = [
    {
      id: 'theme',
      label: t('ztc.onboarding.steps.theme', 'Theme'),
      value: themeLabel
    },
    {
      id: 'engine',
      label: t('ztc.onboarding.launch.summaryEngine', 'Runs on'),
      value: engineName ?? t('ztc.onboarding.launch.engineAuto', 'Auto-select')
    },
    {
      id: 'blueprint',
      label: t('ztc.onboarding.steps.blueprint', 'Team'),
      value: blueprintLabel
    },
    {
      id: 'terms',
      label: t('ztc.onboarding.blueprint.terminologyLabel', 'What to call people'),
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
        engineName={engineName}
        chiefName={chiefName}
        onChiefNameChange={onChiefNameChange}
        busy={busy}
        error={error}
        onCreateChief={onCreateChief}
        onPromoteChief={onPromoteChief}
        onBrowseTemplates={onBrowseTemplates}
        onAddProject={onAddProject}
      />

      {hasSelectedBlueprint ? (
        <div
          data-pelago-welcome-activation-card=""
          className="flex flex-col gap-2 rounded-lg border border-border bg-muted/20 p-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold text-foreground">
            <span>{t('pelago.onboarding.launch.activationTitle', 'Right after the start')}</span>
            {primaryWorkspace ? (
              <Badge variant="outline" className="max-w-full">
                <FolderGit2 className="size-3 shrink-0 text-primary" aria-hidden />
                <span className="truncate">
                  {t('pelago.blueprints.activated.boundRepoPill', 'Linked: {{name}}', {
                    name: primaryWorkspace.name
                  })}
                </span>
              </Badge>
            ) : null}
          </div>
          <label className="flex items-center justify-between gap-3 text-2xs text-foreground">
            <span className="inline-flex items-center gap-1.5">
              <CalendarClock className="size-3.5 shrink-0 text-primary" aria-hidden />
              <span>
                {t(
                  'pelago.onboarding.launch.enableDailyBriefing',
                  'Write me a morning report every day at 09:00'
                )}
              </span>
            </span>
            <Switch
              data-pelago-welcome-daily-briefing=""
              checked={enableDailyBriefing}
              disabled={busy}
              onCheckedChange={(checked) => setPelagoWelcomeEnableDailyBriefing(Boolean(checked))}
            />
          </label>
          {starterPipelinesEnabled ? (
            <label className="flex items-center justify-between gap-3 border-t border-border/60 pt-2 text-2xs text-foreground">
              <span className="min-w-0 space-y-0.5">
                <span className="inline-flex items-center gap-1.5">
                  <Play className="size-3.5 shrink-0 text-primary" aria-hidden />
                  <span>
                    {t(
                      'pelago.onboarding.launch.runFirstStarter',
                      'Try the first workflow at once'
                    )}
                  </span>
                </span>
                {!hasReadyFabric ? (
                  <span className="block text-3xs text-muted-foreground">
                    {t(
                      'pelago.onboarding.launch.runFirstStarterNoModel',
                      'Connect a model in step 2 first to try it.'
                    )}
                  </span>
                ) : null}
              </span>
              <Switch
                data-pelago-welcome-run-starter=""
                checked={hasReadyFabric && runFirstStarter}
                disabled={busy || !hasReadyFabric}
                onCheckedChange={(checked) => setPelagoWelcomeRunFirstStarter(Boolean(checked))}
              />
            </label>
          ) : null}
        </div>
      ) : null}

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
