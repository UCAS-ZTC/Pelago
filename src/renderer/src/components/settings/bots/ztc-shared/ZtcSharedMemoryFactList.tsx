// Editorial knowledge fact cards & undoable history list for ZtcSharedMemoryTab.
import { RotateCcw, Trash2, User } from 'lucide-react'
import { BotAvatar } from '@/components/bots/BotAvatar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import type { BotMemoryFact } from '../../../../../../shared/bot-memory-lines'
import type { Bot } from '../../../../../../shared/bot-types'
import type { BotMemoryHistoryRow } from '../../../../../../shared/bots/bot-memory-history'
import type { PelagoMemoryProvenanceRecord } from '../../../../../../shared/ztc-bots/pelago-verified-artifact-contract'
import { PelagoVerificationBadge } from '@/components/pelago-evidence/PelagoEvidenceDrawer'

export function ZtcSharedMemoryFactList({
  totalCount,
  facts,
  botById,
  botByName,
  provenanceByFact,
  disabled,
  onInspectProvenance,
  onForget,
  onResetFilters
}: {
  totalCount: number
  facts: readonly BotMemoryFact[]
  botById: ReadonlyMap<string, Bot>
  botByName: ReadonlyMap<string, Bot>
  provenanceByFact?: Readonly<Record<string, PelagoMemoryProvenanceRecord>>
  disabled: boolean
  onInspectProvenance?: (factText: string, prov: PelagoMemoryProvenanceRecord) => void
  onForget: (factText: string) => void
  onResetFilters: () => void
}): React.JSX.Element {
  const t = useTranslate()
  if (totalCount === 0) {
    return (
      <p className="rounded-xl border border-dashed border-border bg-card/50 px-4 py-8 text-center text-xs text-muted-foreground">
        {t(
          'ztc.shared.memory.empty',
          'No shared facts yet. Facts added here or by any bot hot-reload into all active bot sessions on their next turn.'
        )}
      </p>
    )
  }
  if (facts.length === 0) {
    return (
      <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-border bg-card/50 px-4 py-6 text-center text-xs text-muted-foreground">
        <p>{t('pelago.shared.memory.noMatches', 'No shared facts match your filter.')}</p>
        <Button type="button" size="xs" variant="outline" onClick={onResetFilters}>
          {t('pelago.briefing.filterReset', 'Reset')}
        </Button>
      </div>
    )
  }
  return (
    <ul className="flex flex-col gap-2.5">
      {facts.map((fact) => {
        const key = fact.source?.toLowerCase()
        const matchedBot = key ? (botById.get(key) ?? botByName.get(key)) : undefined
        const prov = provenanceByFact?.[fact.text]
        return (
          <li
            key={fact.line}
            className="flex items-start justify-between gap-3 rounded-xl border border-border bg-card p-3.5 shadow-2xs transition-colors hover:border-border/90"
          >
            <div className="min-w-0 flex-1 space-y-2">
              <p className="text-xs leading-relaxed break-words text-foreground">{fact.text}</p>
              <div className="flex min-w-0 flex-wrap items-center gap-2 text-3xs text-muted-foreground">
                {matchedBot ? (
                  <span
                    title={matchedBot.name}
                    className="inline-flex min-w-0 max-w-full items-center gap-1.5 font-medium text-foreground/85"
                  >
                    <BotAvatar bot={matchedBot} className="size-4 shrink-0 rounded text-3xs" />
                    <span className="truncate">{matchedBot.name}</span>
                  </span>
                ) : fact.source ? (
                  <span
                    title={fact.source}
                    className="inline-flex min-w-0 max-w-full items-center gap-1"
                  >
                    <User className="size-3 shrink-0" aria-hidden />
                    <Badge variant="secondary" className="max-w-full shrink">
                      <span className="truncate">{fact.source}</span>
                    </Badge>
                  </span>
                ) : null}
                {fact.date ? <span className="font-mono tabular-nums">{fact.date}</span> : null}
                {prov ? (
                  <PelagoVerificationBadge
                    verdict={prov.verdict}
                    groundedCount={prov.groundedCount}
                    totalClaims={prov.totalClaims}
                    onClick={() => onInspectProvenance?.(fact.text, prov)}
                  />
                ) : null}
              </div>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label={t('ztc.shared.memory.removeAria', 'Remove shared fact')}
              disabled={disabled}
              onClick={() => onForget(fact.text)}
            >
              <Trash2 className="size-3.5 text-muted-foreground" aria-hidden />
            </Button>
          </li>
        )
      })}
    </ul>
  )
}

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
  return (
    <div className="space-y-2 rounded-lg border border-border bg-muted/20 p-3">
      <p className="text-2xs font-semibold tracking-wider text-muted-foreground uppercase">
        {t('ztc.shared.memory.historyTitle', 'Shared Memory History (Undoable)')}
      </p>
      {rows.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          {t('ztc.shared.memory.historyEmpty', 'No history recorded yet.')}
        </p>
      ) : (
        <ul className="space-y-1.5">
          {rows.map((row) => (
            <li
              key={row.id}
              className="flex items-center justify-between gap-2 rounded-md border border-border/60 bg-background px-2.5 py-1.5 text-xs"
            >
              <div className="min-w-0 flex-1">
                <span className="font-mono text-2xs text-muted-foreground">
                  {new Date(row.at).toLocaleString(locale)} · {row.by.kind}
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
      )}
    </div>
  )
}
