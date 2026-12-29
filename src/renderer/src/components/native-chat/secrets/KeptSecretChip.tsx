// A password or key that was taken out of a message: the word, and in what is copied also its code.
import { KeyRound } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { splitKeptSecretMarks } from '@/lib/kept-secrets/kept-secret-mark'

export function KeptSecretChip({ mark }: { mark: string }): React.JSX.Element {
  const t = useTranslate()
  const [piece] = splitKeptSecretMarks(mark)
  if (!piece || typeof piece === 'string') {
    return <>{mark}</>
  }
  const [before = '', after = ''] = mark.split(piece.word)
  return (
    <span
      data-pelago-kept-secret={piece.ref}
      title={t('pelago.keptSecret.kept', 'The password is stored safely. The employee only sees a code.')}
      className="inline-flex items-center gap-1 rounded-sm bg-accent px-1 align-baseline text-xs font-medium text-foreground"
    >
      <KeyRound className="size-3 shrink-0 text-muted-foreground" aria-hidden />
      <span>
        <span className="sr-only">{before}</span>
        {piece.word}
        <span className="sr-only">{after}</span>
      </span>
    </span>
  )
}
