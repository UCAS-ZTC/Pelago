// "Tools used": which ones a step or a whole run called, how often, and which calls failed and why.
import { AlertTriangle } from 'lucide-react'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import type { MustUseTool } from './pelago-workflow-own-tools'
import { toolUseLines, type CountedTool } from './pelago-workflow-tool-use'

const NONE: readonly MustUseTool[] = []

export function PelagoWorkflowToolUses({
  uses,
  notUsed = NONE
}: {
  uses: readonly CountedTool[]
  /** Tools the step had to use and did not. */
  notUsed?: readonly MustUseTool[]
}): React.JSX.Element | null {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const lines = toolUseLines(uses, t)
  if (lines.length === 0 && notUsed.length === 0) {
    return null
  }
  const title = t('pelago.workflows.used.title', 'Tools used')
  return (
    <section aria-label={title} data-workflow-tool-uses="" className="min-w-0 space-y-1 text-2xs">
      {lines.length > 0 ? (
        <>
          <h5 className="font-medium text-muted-foreground">{title}</h5>
          <ul className="space-y-0.5 text-foreground">
            {lines.map((line) => (
              <li key={line.key} className="[overflow-wrap:anywhere]">
                <span className={line.own ? 'font-medium' : undefined}>{line.name}</span>{' '}
                <span className="tabular-nums">
                  {t('pelago.workflows.used.times', '{{count}} times', { count: line.calls })}
                </span>
                {line.operations.length > 0 ? (
                  <span className="text-muted-foreground">
                    {' '}
                    (
                    {new Intl.ListFormat(intlLocale, { type: 'unit', style: 'narrow' }).format(
                      line.operations.map((entry) => `${entry.name} \u00d7 ${entry.calls}`)
                    )}
                    )
                  </span>
                ) : null}
                {line.failed > 0 ? (
                  <span className="block text-destructive">
                    {line.lastError
                      ? t(
                          'pelago.workflows.used.failedWhy',
                          '{{count}} of them failed: {{reason}}',
                          { count: line.failed, reason: line.lastError }
                        )
                      : t('pelago.workflows.used.failed', '{{count}} of them failed', {
                          count: line.failed
                        })}
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {notUsed.map((tool) => (
        <p
          key={`${tool.kind}:${tool.name}`}
          role="alert"
          data-workflow-tool-missing={tool.name}
          className="flex items-start gap-1.5 rounded-md border border-status-warning-border bg-status-warning-background px-2 py-1.5 text-foreground"
        >
          <AlertTriangle className="mt-px size-3 shrink-0 text-status-warning-text" aria-hidden />
          <span className="min-w-0 [overflow-wrap:anywhere]">
            {t(
              'pelago.workflows.used.missing',
              '“{{name}}” had to be used in this step, but it never was. Do not rely on this result.',
              { name: tool.name }
            )}
          </span>
        </p>
      ))}
    </section>
  )
}
