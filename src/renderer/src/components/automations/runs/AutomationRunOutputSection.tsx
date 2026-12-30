// Rendered output panel for AutomationRunDetailsPage.
import React from 'react'
import { Button } from '@/components/ui/button'
import CommentMarkdown from '@/components/comment-markdown/CommentMarkdown'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import { AUTOMATION_EDITOR_SECTION_LABEL_CLASS } from '../automation-page-parts'

export function AutomationRunOutputSection({
  content,
  failedToLoadFullOutput,
  onRetryFullOutput
}: {
  content: string
  failedToLoadFullOutput: boolean
  onRetryFullOutput: () => void
}): React.JSX.Element {
  const t = useTranslate()

  return (
    <section className="min-w-0 rounded-lg border border-border/60">
      <h3
        className={cn(
          'border-b border-border/60 px-4 py-2.5 text-muted-foreground',
          AUTOMATION_EDITOR_SECTION_LABEL_CLASS
        )}
      >
        {t('auto.components.automations.runIdentity.output', 'Output')}
      </h3>
      <div className="px-4 py-3">
        {failedToLoadFullOutput ? (
          <div
            role="alert"
            className="mb-3 flex items-center gap-2 text-sm text-muted-foreground"
          >
            {t(
              'auto.components.automations.AutomationsPage.fullOutputUnavailable',
              "Couldn't load the full output."
            )}
            <Button type="button" variant="outline" size="xs" onClick={onRetryFullOutput}>
              {t('auto.components.automations.AutomationsPage.retryFullOutput', 'Retry')}
            </Button>
          </div>
        ) : null}
        <CommentMarkdown
          variant="document"
          content={content}
          singleTildeStrikethrough={false}
          className="text-sm leading-relaxed text-foreground"
        />
      </div>
    </section>
  )
}
