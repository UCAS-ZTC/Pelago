// "Add instructions": a small field whose words go to whoever holds the whole matter.
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { KeptSecretsNoticeBar } from '@/components/kept-secrets/KeptSecretsNoticeBar'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { useTranslate } from '@/i18n/use-translate'
import { useKeptSecretsInput } from '@/lib/kept-secrets/use-kept-secrets-input'
import {
  MAX_MATTER_INSTRUCTION_CHARS,
  type PelagoMatterInstructResult
} from '../../../../shared/ztc-bots/pelago-matter-contract'
import { instructWords } from './pelago-matter-words'

export function PelagoMatterInstructions({
  matterKey,
  name,
  isLocal,
  onSend,
  onClose
}: {
  matterKey: string
  name: string
  /** Pasted passwords are kept by this computer, for its own employees. */
  isLocal: boolean
  onSend: (text: string) => Promise<PelagoMatterInstructResult>
  onClose: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [text, setText] = useState('')
  const [isSending, setIsSending] = useState(false)
  const field = useRef<HTMLTextAreaElement>(null)
  const isMounted = useRef(true)
  const keptSecrets = useKeptSecretsInput({
    scopeKey: `matter:${matterKey}`,
    enabled: isLocal && !isWebClientLocation(),
    value: text,
    setValue: setText,
    inputRef: field,
    keepOnPaste: true
  })

  useEffect(() => {
    isMounted.current = true
    field.current?.focus()
    return () => {
      isMounted.current = false
    }
  }, [])

  const sendSafe = async (safeText: string): Promise<void> => {
    setIsSending(true)
    try {
      const { isSent, text: words } = instructWords(await onSend(safeText.trim()), t)
      if (isSent) {
        toast.success(words)
        onClose()
        return
      }
      toast.warning(words)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('ztc.org.actionFailed', 'Action failed.'))
    }
    // The words stay in the field: nothing was sent.
    if (isMounted.current) {
      setIsSending(false)
    }
  }
  const send = (): void => {
    if (!isSending && !keptSecrets.busy && text.trim()) {
      keptSecrets.guardSend((safeText) => void sendSafe(safeText))
    }
  }

  return (
    <form
      data-pelago-matter-instructions=""
      className="flex min-w-0 shrink-0 flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault()
        send()
      }}
    >
      <KeptSecretsNoticeBar notice={keptSecrets.notice} />
      <Textarea
        ref={field}
        rows={2}
        value={text}
        maxLength={MAX_MATTER_INSTRUCTION_CHARS}
        disabled={isSending}
        aria-label={t('pelago.matter.instruct.action', 'Add instructions')}
        placeholder={t('pelago.matter.instruct.placeholder', 'What else should {{name}} know?', { name })}
        onChange={(event) => setText(event.target.value)}
        onPaste={keptSecrets.handlePaste}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !event.nativeEvent.isComposing) {
            event.preventDefault()
            send()
          }
          if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
            // Closes the field, not the page behind it.
            event.preventDefault()
            event.stopPropagation()
            onClose()
          }
        }}
        className="max-h-40 min-h-14"
      />
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <span className="min-w-0 truncate text-xs text-muted-foreground">
          {t('pelago.matter.instruct.hint', 'Goes to {{name}}.', { name })}
        </span>
        <div className="flex shrink-0 gap-1.5">
          <Button type="button" size="xs" variant="ghost" disabled={isSending} onClick={onClose}>
            {t('ztc.cards.cancel', 'Cancel')}
          </Button>
          <Button type="submit" size="xs" disabled={isSending || keptSecrets.busy || !text.trim()}>
            {t('pelago.matter.instruct.send', 'Send')}
          </Button>
        </div>
      </div>
    </form>
  )
}
