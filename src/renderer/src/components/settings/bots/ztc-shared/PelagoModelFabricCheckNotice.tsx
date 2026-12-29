// What the last connection check found, in plain words, with the endpoint's own answer behind "Show details".
import React from 'react'
import { CheckCircle2 } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { ModelFabricCheck } from './pelago-model-fabric-check'
import { DESTRUCTIVE_TEXT_CLASS } from './pelago-model-fabric-labels'

export function PelagoModelFabricCheckNotice({
  check
}: {
  check: ModelFabricCheck | null
}): React.JSX.Element | null {
  const t = useTranslate()
  if (!check) {
    return null
  }
  if (check.issue === null) {
    return (
      <p
        role="status"
        className="flex items-center gap-1.5 rounded-md border border-status-success-border bg-status-success-background px-2.5 py-2 text-2xs text-foreground"
      >
        <CheckCircle2 className="size-3.5 shrink-0 text-status-success" aria-hidden />
        <span>{check.text}</span>
      </p>
    )
  }
  return (
    <div
      role="alert"
      className={cn(
        'space-y-1 rounded-md border border-destructive/30 bg-destructive/5 px-2.5 py-2 text-2xs',
        DESTRUCTIVE_TEXT_CLASS
      )}
    >
      <p>{check.text}</p>
      {check.detail ? (
        <details className="text-3xs text-muted-foreground">
          <summary className="w-fit cursor-pointer rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring">
            {t('pelago.uxGuards.errorShowDetails', 'Show details')}
          </summary>
          <p className="pt-1 font-mono break-words whitespace-pre-wrap">{check.detail}</p>
        </details>
      ) : null}
    </div>
  )
}
