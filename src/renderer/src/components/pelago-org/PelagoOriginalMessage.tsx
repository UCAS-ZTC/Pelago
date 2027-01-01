// The message a program wrote about a failure, for whoever looks into it; the sentence above it is for everyone.
import React from 'react'
import { useTranslate } from '@/i18n/use-translate'

export function PelagoOriginalMessage({ text }: { text: string | null }): React.JSX.Element | null {
  const t = useTranslate()
  return text ? (
    <details className="min-w-0 text-2xs text-muted-foreground" data-pelago-original-message="">
      <summary className="cursor-pointer select-none">{t('pelago.errors.details', 'Details')}</summary>
      <p className="mt-0.5 min-w-0 break-words whitespace-pre-wrap select-text">{text}</p>
    </details>
  ) : null
}
