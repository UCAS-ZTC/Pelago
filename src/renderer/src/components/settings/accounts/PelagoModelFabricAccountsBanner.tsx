// Model Fabric primary card and Plan A external-CLI notice for Settings -> Accounts.
import { ArrowRight, KeyRound, SlidersHorizontal } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'

export function PelagoModelFabricAccountsBanner({
  hasExternalAgents
}: {
  hasExternalAgents: boolean
}): React.JSX.Element {
  const t = useTranslate()

  const handleOpenModelFabric = (): void => {
    const store = useAppStore.getState()
    store.closeSettingsPage()
    store.openZtcDashboardPage('shared', { sharedTab: 'models' })
  }

  const handleOpenAgentsSettings = (): void => {
    useAppStore.getState().openSettingsTarget({ pane: 'agents', repoId: null })
  }

  return (
    <div className="space-y-4">
      <section
        data-pelago-accounts-model-fabric=""
        className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-border bg-card p-4 shadow-xs"
      >
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <div className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-border bg-muted/50">
            <KeyRound className="size-4 text-foreground" aria-hidden />
          </div>
          <div className="min-w-0 space-y-1">
            <h3 className="text-sm font-semibold text-foreground">
              {t('pelago.accounts.modelFabricTitle', 'Pelago Model Routing Center & API Keys')}
            </h3>
            <p className="text-xs leading-relaxed text-muted-foreground">
              {t(
                'pelago.accounts.modelFabricDesc',
                'Configure API keys, custom endpoints, local Ollama models, and fallback route groups for DeepSeek, OpenAI, Anthropic, Gemini, MiniMax, and Qwen inside Shared Brain → Model Routing Center.'
              )}
            </p>
          </div>
        </div>
        <Button type="button" size="sm" onClick={handleOpenModelFabric} className="shrink-0">
          <span>{t('pelago.accounts.openModelFabric', 'Open Model Routing Center')}</span>
          <ArrowRight className="size-3.5" aria-hidden />
        </Button>
      </section>

      {!hasExternalAgents ? (
        <section
          data-pelago-accounts-no-external=""
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed border-border/80 bg-muted/25 px-4 py-3.5"
        >
          <div className="flex min-w-0 flex-1 items-start gap-2.5">
            <SlidersHorizontal
              className="mt-0.5 size-4 shrink-0 text-muted-foreground"
              aria-hidden
            />
            <div className="min-w-0 space-y-0.5">
              <p className="text-xs font-medium text-foreground">
                {t(
                  'pelago.accounts.externalHiddenTitle',
                  'External CLI & IDE accounts are hidden'
                )}
              </p>
              <p className="text-2xs leading-relaxed text-muted-foreground">
                {t(
                  'pelago.accounts.externalHiddenDesc',
                  'Pelago Direct runs directly through Model Routing Center without third-party CLI logins. If you opt in to external harnesses (Claude Code, Codex, Cursor, Copilot, OpenCode, etc.), their account panels appear here automatically.'
                )}
              </p>
            </div>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleOpenAgentsSettings}
            className="shrink-0"
          >
            <span>{t('pelago.accounts.openAgentsSettings', 'Settings → Agents')}</span>
            <ArrowRight className="size-3.5" aria-hidden />
          </Button>
        </section>
      ) : null}
    </div>
  )
}
