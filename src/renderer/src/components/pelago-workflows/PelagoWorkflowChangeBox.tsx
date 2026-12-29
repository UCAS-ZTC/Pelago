// "What should be different?": a small text box whose words go to the employee.
import { useEffect, useRef, useState } from 'react'
import { Loader2, Send } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { useTranslate } from '@/i18n/use-translate'

export function PelagoWorkflowChangeBox({
  employeeName,
  busy,
  onSend,
  onClose
}: {
  employeeName: string
  busy: boolean
  /** True once the employee has the words; the box keeps them otherwise. */
  onSend: (words: string) => Promise<boolean>
  onClose: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [words, setWords] = useState('')
  const box = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    box.current?.focus()
  }, [])
  const send = async (): Promise<void> => {
    if (words.trim() && !busy && (await onSend(words))) {
      onClose()
    }
  }
  return (
    <div className="flex w-full min-w-0 flex-col gap-2 rounded-lg border border-border bg-muted/30 p-2.5">
      <label className="flex min-w-0 flex-col gap-1.5 text-xs font-medium text-foreground">
        {t('pelago.workflows.change.question', 'What should be different?')}
        <Textarea
          ref={box}
          rows={3}
          value={words}
          disabled={busy}
          onChange={(event) => setWords(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
              event.preventDefault()
              void send()
            } else if (event.key === 'Escape') {
              // Closes the box, not the dialog around it.
              event.stopPropagation()
              event.preventDefault()
              onClose()
            }
          }}
          placeholder={t(
            'pelago.workflows.change.placeholder',
            'For example: at 8 instead of 9, and only the 3 most important items'
          )}
        />
      </label>
      <div className="flex flex-wrap items-center justify-end gap-1.5">
        <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={onClose}>
          {t('pelago.common.cancel', 'Cancel')}
        </Button>
        <Button
          type="button"
          size="sm"
          disabled={busy || !words.trim()}
          onClick={() => void send()}
        >
          {busy ? (
            <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden />
          ) : (
            <Send className="size-3.5" aria-hidden />
          )}
          <span>{t('pelago.workflows.sendTo', 'Send to {{name}}', { name: employeeName })}</span>
        </Button>
      </div>
    </div>
  )
}
