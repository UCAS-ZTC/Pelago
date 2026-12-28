// Full-height adaptive empty state for Automation Event Rules with 4 clickable real starter rule templates.
import { ArrowRight, Play, Plus, Zap } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { eventTriggerChips, type ZtcRuleDraft } from './ZtcEventRulePresets'

export function ZtcEventRulesEmptyStage({
  presets,
  disabled,
  onCreateRule,
  onEmitTest,
  onSelectPreset
}: {
  presets: readonly { label: string; draft: ZtcRuleDraft }[]
  disabled: boolean
  onCreateRule: () => void
  onEmitTest: () => void
  onSelectPreset: (draft: ZtcRuleDraft) => void
}): React.JSX.Element {
  const t = useTranslate()

  return (
    <div
      data-pelago-events-empty=""
      className="pelago-surface-card pelago-empty-stage flex min-h-[20rem] flex-1 flex-col justify-between gap-6 rounded-2xl border border-border/85 bg-card p-6 sm:p-7"
    >
      <div className="flex flex-1 flex-col items-center justify-center gap-3.5 text-center">
        <div className="flex size-12 items-center justify-center rounded-2xl bg-primary/10 text-primary ring-1 ring-primary/15">
          <Zap className="size-5" aria-hidden />
        </div>
        <div className="space-y-1.5">
          <div className="text-base font-semibold tracking-tight text-foreground">
            {t('ztc.events.noRulesTitle', 'No rules yet')}
          </div>
          <p className="mx-auto max-w-[54ch] text-xs leading-relaxed text-muted-foreground">
            {t(
              'ztc.events.noRulesDesc',
              'Create a rule: choose what starts it and what happens next. Pelago then does it for you every time. Rules that only update a card use no model credit.'
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
          <Button type="button" size="sm" disabled={disabled} onClick={onCreateRule}>
            <Plus className="size-3.5" aria-hidden />
            <span>{t('ztc.events.createFirstRule', 'Create First Rule')}</span>
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={disabled}
            onClick={onEmitTest}
          >
            <Play className="size-3.5" aria-hidden />
            <span>{t('ztc.events.emitTest', 'Send test event')}</span>
          </Button>
        </div>
      </div>

      <div className="space-y-2.5 border-t border-border/65 pt-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-xs font-semibold tracking-tight text-foreground">
            {t('ztc.events.starterPresetsTitle', 'Rule templates')}
          </h3>
          <span className="text-3xs text-muted-foreground">
            {t('ztc.events.starterPresetsHint', 'Click a template, adjust it, then save')}
          </span>
        </div>
        <div className="grid grid-cols-1 gap-2.5 @[36rem]:grid-cols-2">
          {presets.map((preset) => (
            <button
              key={preset.label}
              type="button"
              disabled={disabled}
              onClick={() => onSelectPreset(preset.draft)}
              className="pelago-surface-card group flex cursor-pointer flex-col justify-between gap-2 rounded-xl border border-border/80 bg-card/95 p-3.5 text-left transition-colors hover:border-primary/40 hover:bg-accent/35 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50"
            >
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-xs font-semibold text-foreground">
                    {preset.label}
                  </span>
                  <ArrowRight
                    className="size-3.5 shrink-0 text-muted-foreground/70 transition-transform group-hover:translate-x-0.5 group-hover:text-primary"
                    aria-hidden
                  />
                </div>
                <p className="line-clamp-2 text-2xs leading-relaxed text-muted-foreground">
                  {preset.draft.description}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1 pt-0.5">
                {eventTriggerChips(t, preset.draft.eventTypes)
                  .slice(0, 2)
                  .map((chip) => (
                    <span
                      key={chip.label}
                      title={chip.eventTypes}
                      className="rounded-md border border-border/70 bg-muted/50 px-1.5 py-0.5 text-3xs text-muted-foreground"
                    >
                      {chip.label}
                    </span>
                  ))}
              </div>
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}
