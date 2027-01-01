// On a report that was handed in while parts below it still go on.
import { Info } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import type { PelagoDelegationRecord } from '../../../../shared/ztc-bots/pelago-delegation-contract'
import { openPartsOf } from '../../../../shared/ztc-bots/pelago-matter-stop-contract'
import { shortLines, stopItemLine } from './pelago-matter-stop-words'

export function PelagoOpenPartsNote({ item }: { item: PelagoDelegationRecord }): React.JSX.Element | null {
  const t = useTranslate()
  const parts = item.status === 'submitted' || item.status === 'accepted' ? openPartsOf(item.resultJson) : []
  if (parts.length === 0) {
    return null
  }
  return (
    <div
      className="flex min-w-0 items-start gap-1.5 rounded-md border border-[var(--status-warning-border)] bg-[var(--status-warning-background)] px-2 py-1.5 text-xs text-foreground"
      data-pelago-open-parts-note={parts.length}
    >
      <Info className="mt-0.5 size-3.5 shrink-0 text-[var(--status-warning-foreground)]" aria-hidden />
      <span className="min-w-0 break-words">
        {t('pelago.org.openParts.note', 'Parts still open ({{count}}): {{names}}', {
          count: parts.length,
          names: shortLines(parts.map((part) => stopItemLine(part, t)), t).join('; ')
        })}
      </span>
    </div>
  )
}
