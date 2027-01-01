// The quiet hint above a result that does not fit what Pelago saw. The owner can accept it all the same.
import { Info } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { claimsMarkWords, type PelagoClaimsMark } from '../../../../shared/ztc-bots/pelago-claims-mark'

export function PelagoClaimsMarkNote({ mark }: { mark: PelagoClaimsMark | null }): React.JSX.Element | null {
  const t = useTranslate()
  if (!mark) {
    return null
  }
  return (
    <div
      data-pelago-claims-mark=""
      className="flex min-w-0 items-start gap-1.5 rounded-md border border-[var(--status-warning-border)] bg-[var(--status-warning-background)] px-2 py-1.5 text-xs text-foreground"
    >
      <Info className="mt-0.5 size-3.5 shrink-0 text-[var(--status-warning-foreground)]" aria-hidden />
      <div className="min-w-0">
        {claimsMarkWords(t, mark).map((words) => (
          <p key={words} className="break-words [overflow-wrap:anywhere]">
            {words}
          </p>
        ))}
      </div>
    </div>
  )
}
