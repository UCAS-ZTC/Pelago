// Undoable history list and actor label helper for ZtcSharedMemoryTab.
import { useState } from 'react'
import { RotateCcw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useIntlLocale, useTranslate, type Translate } from '@/i18n/use-translate'
import type {
  BotMemoryAuthor,
  BotMemoryHistoryRow
} from '../../../../../../shared/bots/bot-memory-history'

export function memoryHistoryActorLabel(author: BotMemoryAuthor, t: Translate): string {
  switch (author.kind) {
    case 'owner':
      return t('ztc.shared.memory.actorOwner', 'Owner')
    case 'undo':
      return t('ztc.shared.memory.actorUndo', 'Undo')
    case 'bot':
      return t('ztc.shared.memory.actorBot', 'Employee')
    case 'chat':
      return t('ztc.shared.memory.actorChat', 'Chat')
    case 'kept':
      return t('ztc.shared.memory.actorKept', 'Preserved')
    case 'tidy-up':
      return t('ztc.shared.memory.actorTidyUp', 'Tidy-up')
  }
}

const HISTORY_PAGE_SIZE = 30

export function ZtcSharedMemoryHistoryList({
  rows,
  disabled,
  onUndo
}: {
  rows: readonly BotMemoryHistoryRow[]
  disabled: boolean
  onUndo: (id: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const locale = useIntlLocale()
  const [limit, setLimit] = useState(HISTORY_PAGE_SIZE)
  const visibleRows = rows.slice(0, limit)
  const remainingRows = rows.length - visibleRows.length
  return (
    <div className="space-y-2 rounded-xl border border-border bg-card p-3.5 pelago-surface-card">
      <div className="flex items-center justify-between gap-2">
        <p className="text-2xs font-semibold tracking-wider text-muted-foreground uppercase">
          {t('ztc.shared.memory.historyTitle', 'Shared Memory History (Undoable)')}
        </p>
        {rows.length > 0 ? (
          <span className="font-mono text-3xs text-muted-foreground tabular-nums">
            {remainingRows > 0 ? `${visibleRows.length} / ${rows.length}` : rows.length}
          </span>
        ) : null}
      </div>
      {rows.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          {t('ztc.shared.memory.historyEmpty', 'No history recorded yet.')}
        </p>
      ) : (
        <>
          <ul className="space-y-1.5">
            {visibleRows.map((row) => (
              <li
                key={row.id}
                className="flex items-center justify-between gap-2 rounded-md border border-border/60 bg-background px-2.5 py-1.5 text-xs"
              >
                <div className="min-w-0 flex-1">
                  <span className="font-mono text-2xs text-muted-foreground">
                    {new Date(row.at).toLocaleString(locale)} · {memoryHistoryActorLabel(row.by, t)}
                  </span>
                  <p className="truncate text-foreground">
                    {row.change.added.length > 0 ? `+${row.change.added.length} ` : ''}
                    {row.change.removed.length > 0 ? `-${row.change.removed.length} ` : ''}
                    {row.change.added[0]?.line ?? row.change.removed[0]?.line ?? ''}
                  </p>
                </div>
                {row.undoable !== false ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    disabled={disabled}
                    onClick={() => onUndo(row.id)}
                  >
                    <RotateCcw className="size-3" aria-hidden />
                    {t('ztc.shared.memory.undo', 'Undo')}
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
          {remainingRows > 0 ? (
            <div className="flex justify-center pt-1">
              <Button
                type="button"
                size="xs"
                variant="outline"
                onClick={() => setLimit((prev) => prev + HISTORY_PAGE_SIZE)}
              >
                {t('ztc.shared.memory.showMoreHistory', 'Show more ({{remaining}} remaining)', {
                  remaining: remainingRows
                })}
              </Button>
            </div>
          ) : null}
        </>
      )}
    </div>
  )
}
