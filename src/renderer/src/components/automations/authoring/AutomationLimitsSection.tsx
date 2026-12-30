// Collapsible "Limits" disclosure in the Automation editor sidebar (cost caps, duration cap, overlap protection).
import React, { useId, useState } from 'react'
import { ChevronRight, Info, Shield } from 'lucide-react'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import type { Bot } from '../../../../../shared/bot-types'
import { automationCostMeasurability } from '../../../../../shared/automations/automation-limits'
import type { AutomationDraft } from './AutomationEditorDialog'
import {
  hasCustomAutomationLimits,
  validateAutomationLimitsDraft
} from './automation-limits-draft'
import { formatOwnLoginCostNotice } from '../runs/automation-usage-model'

export function AutomationLimitsSection({
  draft,
  targetBot,
  onDraftChange
}: {
  draft: AutomationDraft
  targetBot: Bot | null
  onDraftChange: (updater: (current: AutomationDraft) => AutomationDraft) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  const runCostId = useId()
  const dailyCostId = useId()
  const durationId = useId()
  const overlapId = useId()

  const measurability = automationCostMeasurability({
    agentId: draft.agentId,
    bot: targetBot
  })
  const hasCustom = hasCustomAutomationLimits(draft)
  const errors = validateAutomationLimitsDraft(draft, t)
  const hasInvalid = Boolean(
    errors.maxRunCostUsd || errors.maxDailyCostUsd || errors.maxRunDurationMinutes
  )
  const isOpen = open || hasInvalid

  return (
    <div className="mt-4 border-t border-border/50 pt-3" data-automation-limits-section="">
      <Collapsible open={isOpen} onOpenChange={setOpen}>
        <CollapsibleTrigger
          type="button"
          variant="row"
          data-automation-limits-trigger=""
        >
          <span className="inline-flex min-w-0 items-center gap-1.5 text-xs">
            <Shield className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span className="truncate">{t('automations.limits.sectionTitle', 'Limits')}</span>
            {hasInvalid ? (
              <span className="rounded-full bg-destructive/15 px-1.5 py-0.5 text-3xs font-normal text-destructive">
                {t('automations.limits.checkValue', 'Check')}
              </span>
            ) : hasCustom ? (
              <span className="rounded-full bg-muted px-1.5 py-0.5 text-3xs font-normal text-muted-foreground">
                {t('automations.limits.configured', 'Set')}
              </span>
            ) : null}
          </span>
          <ChevronRight
            className={cn(
              'size-3.5 shrink-0 text-muted-foreground transition-transform',
              isOpen && 'rotate-90'
            )}
            aria-hidden="true"
          />
        </CollapsibleTrigger>

        <CollapsibleContent>
          <div className="mt-3 flex flex-col gap-3.5">
            {measurability.measurable ? (
              <>
                <div className="flex flex-col gap-1">
                  <label htmlFor={runCostId} className="text-xs font-medium text-foreground">
                    {t('automations.limits.maxRunCostLabel', 'Per-run cost cap (USD)')}
                  </label>
                  <Input
                    id={runCostId}
                    type="number"
                    min="0"
                    step="0.01"
                    inputMode="decimal"
                    density="compact"
                    aria-invalid={Boolean(errors.maxRunCostUsd) || undefined}
                    value={draft.maxRunCostUsd ?? ''}
                    placeholder={t('automations.limits.noLimit', 'No limit')}
                    onChange={(event) =>
                      onDraftChange((current) => ({
                        ...current,
                        maxRunCostUsd: event.target.value
                      }))
                    }
                  />
                  {errors.maxRunCostUsd ? (
                    <p
                      role="alert"
                      data-automation-limit-error="maxRunCostUsd"
                      className="text-2xs text-destructive"
                    >
                      {errors.maxRunCostUsd}
                    </p>
                  ) : null}
                  <p className="text-2xs text-muted-foreground">
                    {t(
                      'automations.limits.maxRunCostHint',
                      'Stops this run right away if spending passes this amount.'
                    )}
                  </p>
                </div>

                <div className="flex flex-col gap-1">
                  <label htmlFor={dailyCostId} className="text-xs font-medium text-foreground">
                    {t('automations.limits.maxDailyCostLabel', 'Daily cost cap (USD)')}
                  </label>
                  <Input
                    id={dailyCostId}
                    type="number"
                    min="0"
                    step="0.01"
                    inputMode="decimal"
                    density="compact"
                    aria-invalid={Boolean(errors.maxDailyCostUsd) || undefined}
                    value={draft.maxDailyCostUsd ?? ''}
                    placeholder={t('automations.limits.noLimit', 'No limit')}
                    onChange={(event) =>
                      onDraftChange((current) => ({
                        ...current,
                        maxDailyCostUsd: event.target.value
                      }))
                    }
                  />
                  {errors.maxDailyCostUsd ? (
                    <p
                      role="alert"
                      data-automation-limit-error="maxDailyCostUsd"
                      className="text-2xs text-destructive"
                    >
                      {errors.maxDailyCostUsd}
                    </p>
                  ) : null}
                  <p className="text-2xs text-muted-foreground">
                    {t(
                      'automations.limits.maxDailyCostHint',
                      'Skips the rest of today\u2019s scheduled runs after reaching this total.'
                    )}
                  </p>
                </div>
              </>
            ) : (
              <div
                data-automation-limits-own-login=""
                className="flex items-start gap-2 rounded-md border border-border/60 bg-muted/30 px-2.5 py-2 text-2xs leading-relaxed text-muted-foreground"
              >
                <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                <span>{formatOwnLoginCostNotice(t)}</span>
              </div>
            )}

            <div className="flex flex-col gap-1">
              <label htmlFor={durationId} className="text-xs font-medium text-foreground">
                {t('automations.limits.maxDurationLabel', 'Max run time (minutes)')}
              </label>
              <Input
                id={durationId}
                type="number"
                min="1"
                step="1"
                inputMode="numeric"
                density="compact"
                aria-invalid={Boolean(errors.maxRunDurationMinutes) || undefined}
                value={draft.maxRunDurationMinutes ?? ''}
                placeholder={t('automations.limits.noLimit', 'No limit')}
                onChange={(event) =>
                  onDraftChange((current) => ({
                    ...current,
                    maxRunDurationMinutes: event.target.value
                  }))
                }
              />
              {errors.maxRunDurationMinutes ? (
                <p
                  role="alert"
                  data-automation-limit-error="maxRunDurationMinutes"
                  className="text-2xs text-destructive"
                >
                  {errors.maxRunDurationMinutes}
                </p>
              ) : null}
              <p className="text-2xs text-muted-foreground">
                {t(
                  'automations.limits.maxDurationHint',
                  'Optional. Leave blank for no time limit.'
                )}
              </p>
            </div>

            <div className="flex items-start justify-between gap-3 pt-1">
              <div className="min-w-0 flex-1">
                <label htmlFor={overlapId} className="block text-xs font-medium text-foreground">
                  {t('automations.limits.preventOverlap', 'Only run one at a time')}
                </label>
                <p className="mt-0.5 text-2xs text-muted-foreground">
                  {t(
                    'automations.limits.preventOverlapHint',
                    'Applies to scheduled runs only: skips the next scheduled run if the previous one is still running. Event-triggered runs still run.'
                  )}
                </p>
              </div>
              <Switch
                id={overlapId}
                size="compact"
                checked={draft.preventOverlap !== false}
                onCheckedChange={(checked) =>
                  onDraftChange((current) => ({ ...current, preventOverlap: checked }))
                }
              />
            </div>
          </div>
        </CollapsibleContent>
      </Collapsible>
    </div>
  )
}
