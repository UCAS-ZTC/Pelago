// Collapsible secret-scrubbed Rendered Prompt inspector block for PelagoRunStepTimeline.
import { useState } from 'react'
import { ChevronDown, ChevronUp, Copy, FileCode2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { quotedFactsWords } from './pelago-quoted-facts-words'

export function PelagoRunStepPromptBlock({
  renderedPrompt,
  isGate = false,
  exitCode
}: {
  renderedPrompt: string | null | undefined
  isGate?: boolean
  exitCode?: number | null
}): React.JSX.Element | null {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  // What a check asks its owner is read by a person; what an employee was asked stays word for word.
  const text = renderedPrompt?.trim() ?? ''
  const trimmed = isGate ? quotedFactsWords(text, t) : text
  const hasExitCode = typeof exitCode === 'number'
  if (!trimmed && !hasExitCode) {
    return null
  }

  return (
    <div className="min-w-0 space-y-1">
      <div className="flex flex-wrap items-center gap-1">
        <Button
          type="button"
          size="xs"
          variant="ghost"
          className="h-auto max-w-full whitespace-normal text-left"
          aria-expanded={open}
          onClick={() => setOpen((prev) => !prev)}
        >
          <FileCode2 className="size-3 shrink-0 text-muted-foreground" aria-hidden />
          <span className="min-w-0 break-words">
            {isGate
              ? open
                ? t('pelago.pipelines.hideGatePrompt', 'Hide check details')
                : t('pelago.pipelines.showGatePrompt', 'Check details')
              : open
                ? t('pelago.pipelines.hideRenderedPrompt', 'Hide Rendered Prompt')
                : t('pelago.pipelines.showRenderedPrompt', 'What the employee was asked')}
          </span>
          {open ? (
            <ChevronUp className="size-3 shrink-0" aria-hidden />
          ) : (
            <ChevronDown className="size-3 shrink-0" aria-hidden />
          )}
        </Button>
        {open && trimmed ? (
          <Button
            type="button"
            size="xs"
            variant="ghost"
            onClick={() => {
              const write = async () => {
                if (window.api?.ui?.writeClipboardText) {
                  await window.api.ui.writeClipboardText(trimmed)
                } else if (navigator.clipboard?.writeText) {
                  await navigator.clipboard.writeText(trimmed)
                } else {
                  throw new Error('Clipboard unavailable')
                }
              }
              void write().then(
                () => toast.success(t('pelago.pipelines.promptCopied', 'Prompt copied.')),
                () => toast.error(t('pelago.pipelines.copyFailed', 'Could not copy output.'))
              )
            }}
          >
            <Copy className="size-3" aria-hidden />
            {t('pelago.pipelines.copyPrompt', 'Copy Prompt')}
          </Button>
        ) : null}
      </div>
      {open ? (
        <div className="space-y-1">
          {trimmed ? (
            <pre className="scrollbar-sleek max-h-64 min-w-0 max-w-full overflow-x-hidden overflow-y-auto whitespace-pre-wrap break-words [overflow-wrap:anywhere] rounded-md border border-border/70 bg-muted/30 px-2.5 py-2 font-mono text-3xs leading-relaxed text-foreground">
              {trimmed}
            </pre>
          ) : null}
          {hasExitCode ? (
            <div className="font-mono text-3xs text-muted-foreground">
              {t('pelago.pipelines.gateExitCodeDetail', 'Exit code: {{code}}', { code: exitCode })}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
