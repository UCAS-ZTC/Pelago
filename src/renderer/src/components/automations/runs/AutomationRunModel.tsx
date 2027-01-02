// The model that did a run: after an account ran out of quota it is not the employee's own.
import React from 'react'
import { useTranslate } from '@/i18n/use-translate'
import type { AutomationRun } from '../../../../../shared/automations/history/automation-run'

export function AutomationRunModel({ usage }: Pick<AutomationRun, 'usage'>): React.JSX.Element | null {
  const t = useTranslate()
  const model = usage?.status === 'known' ? usage.model : null
  return model ? (
    <span className="wrap-anywhere" data-automation-run-model="">
      <span aria-hidden="true">{'\u00a0· '}</span>
      {t('automations.runModel', 'Model: {{model}}', { model })}
    </span>
  ) : null
}
