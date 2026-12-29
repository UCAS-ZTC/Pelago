// What came of "Save and try once", one line for each tool: it works, or what to look at.
import { useEffect, useRef } from 'react'
import { AlertCircle, CheckCircle2, Loader2, Play } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { PelagoCompanyToolSaved } from '../../../../../../../shared/ztc-bots/pelago-company-tool'
import { triedWords } from '@/lib/company-tool/company-tool-tried-words'
import type { CompanyToolSaving } from './use-company-tool-saving'

export function CompanyToolTried({
  tried
}: {
  tried: PelagoCompanyToolSaved['tried']
}): React.JSX.Element {
  const t = useTranslate()
  const Icon = tried.ok ? CheckCircle2 : AlertCircle
  return (
    <p
      role="status"
      className="flex min-w-0 items-start gap-1.5 text-xs text-foreground"
      data-company-tool-tried={tried.ok ? 'ok' : 'failed'}
    >
      <Icon
        className={
          tried.ok
            ? 'mt-0.5 size-3.5 shrink-0 text-status-success'
            : 'mt-0.5 size-3.5 shrink-0 text-destructive'
        }
        aria-hidden
      />
      <span className="min-w-0 whitespace-pre-wrap break-words">{triedWords(tried, t)}</span>
    </p>
  )
}

export function CompanyToolResult({ saving }: { saving: CompanyToolSaving }): React.JSX.Element {
  const t = useTranslate()
  const heading = useRef<HTMLParagraphElement>(null)
  useEffect(() => heading.current?.focus(), [])
  const rows = [...saving.saved]
  const allWork = rows.every(([, { tried }]) => tried.ok)
  return (
    <div className="flex flex-col gap-3">
      <p ref={heading} tabIndex={-1} className="text-sm font-semibold text-foreground outline-none">
        {allWork
          ? t('pelago.companyTool.done', 'Saved, and it works. Employees can use it from now on.')
          : t('pelago.companyTool.doneButFailed', 'Saved, but the try did not work.')}
      </p>
      <ul className="flex flex-col gap-2">
        {rows.map(([index, tool]) => (
          <li
            key={tool.id}
            className="flex min-w-0 flex-col gap-1.5 rounded-lg border border-border bg-card p-3"
          >
            <span className="break-words text-xs font-semibold text-foreground">{tool.name}</span>
            <CompanyToolTried tried={tool.tried} />
            <div>
              <Button
                type="button"
                size="xs"
                variant="outline"
                disabled={saving.trying !== null}
                aria-label={t('pelago.companyTool.tryAgainNamed', 'Try again: {{name}}', {
                  name: tool.name
                })}
                onClick={() => void saving.tryAgain(index)}
              >
                {saving.trying === index ? (
                  <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden />
                ) : (
                  <Play aria-hidden />
                )}
                {t('pelago.companyTool.tryAgain', 'Try again')}
              </Button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  )
}
