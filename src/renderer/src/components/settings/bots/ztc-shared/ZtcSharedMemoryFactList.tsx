// Editorial knowledge fact cards & undoable history list for ZtcSharedMemoryTab.
import { useState } from 'react'
import { Brain, Check, Pencil, Plus, RotateCcw, Trash2, User, X } from 'lucide-react'
import { BotAvatar } from '@/components/bots/BotAvatar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useIntlLocale, useTranslate, type Translate } from '@/i18n/use-translate'
import type { BotMemoryFact } from '../../../../../../shared/bot-memory-lines'
import type { Bot } from '../../../../../../shared/bot-types'
import type {
  BotMemoryAuthor,
  BotMemoryHistoryRow
} from '../../../../../../shared/bots/bot-memory-history'
import type { PelagoMemoryProvenanceRecord } from '../../../../../../shared/ztc-bots/pelago-verified-artifact-contract'
import { PelagoVerificationBadge } from '@/components/pelago-evidence/PelagoEvidenceDrawer'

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

const FACTS_PAGE_SIZE = 50
const HISTORY_PAGE_SIZE = 30

export function ZtcSharedMemoryFactList({
  totalCount,
  facts,
  filterKey = '',
  botById,
  botByName,
  provenanceByFact,
  disabled,
  onInspectProvenance,
  onPickStarter,
  onEdit,
  onForget,
  onResetFilters
}: {
  totalCount: number
  facts: readonly BotMemoryFact[]
  filterKey?: string
  botById: ReadonlyMap<string, Bot>
  botByName: ReadonlyMap<string, Bot>
  provenanceByFact?: Readonly<Record<string, PelagoMemoryProvenanceRecord>>
  disabled: boolean
  onInspectProvenance?: (factText: string, prov: PelagoMemoryProvenanceRecord) => void
  onPickStarter?: (text: string) => void
  onEdit?: (factText: string, nextText: string) => Promise<boolean> | void
  onForget: (factText: string) => void
  onResetFilters: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [editingLine, setEditingLine] = useState<number | null>(null)
  const [editDraft, setEditDraft] = useState('')
  const [savingEdit, setSavingEdit] = useState(false)
  const [pageState, setPageState] = useState<{ key: string; limit: number }>({
    key: filterKey,
    limit: FACTS_PAGE_SIZE
  })
  const visibleLimit = pageState.key === filterKey ? pageState.limit : FACTS_PAGE_SIZE

  const startEdit = (fact: BotMemoryFact): void => {
    setEditingLine(fact.line)
    setEditDraft(fact.text)
  }

  const cancelEdit = (): void => {
    setEditingLine(null)
    setEditDraft('')
  }

  const commitEdit = async (fact: BotMemoryFact): Promise<void> => {
    const trimmed = editDraft.trim()
    if (!trimmed || !onEdit || savingEdit) {
      return
    }
    if (trimmed === fact.text) {
      cancelEdit()
      return
    }
    setSavingEdit(true)
    try {
      const ok = await onEdit(fact.text, trimmed)
      if (ok !== false) {
        cancelEdit()
      }
    } finally {
      setSavingEdit(false)
    }
  }
  if (totalCount === 0) {
    const starters = [
      t(
        'pelago.shared.memory.starter1',
        'Always include source links and verify claims before reporting.'
      ),
      t('pelago.shared.memory.starter2', 'Reply concisely with clear action items and owners.'),
      t(
        'pelago.shared.memory.starter3',
        'Run typecheck and tests before summarizing code changes.'
      )
    ]
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-5 rounded-xl border border-border/80 bg-card px-6 py-10 text-center pelago-surface-card pelago-empty-stage">
        <div className="flex flex-col items-center gap-3">
          <div className="flex size-11 items-center justify-center rounded-2xl bg-primary/10 text-primary ring-1 ring-primary/15">
            <Brain className="size-5" aria-hidden />
          </div>
          <p className="max-w-[48ch] text-xs leading-relaxed text-muted-foreground">
            {t(
              'ztc.shared.memory.empty',
              'No shared facts yet. Facts added here or by any bot hot-reload into all active bot sessions on their next turn.'
            )}
          </p>
        </div>
        {onPickStarter ? (
          <div className="flex w-full max-w-2xl flex-col items-center gap-2.5">
            <span className="text-3xs font-medium tracking-wide text-muted-foreground">
              {t('pelago.shared.memory.starterHint', 'Try a quick starter rule:')}
            </span>
            <div className="grid w-full grid-cols-1 gap-2 @[44rem]/team-pane:grid-cols-3">
              {starters.map((text) => (
                <button
                  key={text}
                  type="button"
                  disabled={disabled}
                  onClick={() => onPickStarter(text)}
                  className="group flex min-w-0 cursor-pointer items-start gap-2 rounded-xl border border-border/80 bg-background/75 px-3 py-2.5 text-left text-2xs leading-relaxed text-foreground/90 transition-colors hover:border-primary/40 hover:bg-accent/60 hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Plus
                    className="mt-0.5 size-3.5 shrink-0 text-primary/80 transition-transform group-hover:scale-110"
                    aria-hidden
                  />
                  <span className="min-w-0 flex-1 break-words">{text}</span>
                </button>
              ))}
            </div>
          </div>
        ) : null}
      </div>
    )
  }
  if (facts.length === 0) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-2.5 rounded-xl border border-border/80 bg-card px-5 py-10 text-center text-xs text-muted-foreground pelago-surface-card pelago-empty-stage">
        <p className="max-w-[48ch] leading-relaxed">
          {t('pelago.shared.memory.noMatches', 'No shared facts match your filter.')}
        </p>
        <Button type="button" size="xs" variant="outline" onClick={onResetFilters}>
          {t('pelago.briefing.filterReset', 'Reset')}
        </Button>
      </div>
    )
  }
  const visibleFacts = facts.slice(0, visibleLimit)
  const remainingFacts = facts.length - visibleFacts.length
  return (
    <div className="flex flex-1 flex-col justify-between gap-3">
      <ul className="grid grid-cols-1 gap-2.5 @[68rem]/team-pane:grid-cols-2">
        {visibleFacts.map((fact) => {
        const key = fact.source?.toLowerCase()
        const matchedBot = key ? (botById.get(key) ?? botByName.get(key)) : undefined
        const prov = provenanceByFact?.[fact.text]
        const isEditing = editingLine === fact.line
        return (
          <li
            key={fact.line}
            className="flex items-start justify-between gap-3 rounded-xl border border-border bg-card p-3.5 pelago-surface-card transition-colors hover:border-foreground/15"
          >
            <div className="min-w-0 flex-1 space-y-2">
              {isEditing ? (
                <div className="flex items-center gap-1.5">
                  <Input
                    density="compact"
                    value={editDraft}
                    disabled={disabled || savingEdit}
                    aria-label={t('ztc.shared.memory.editInputAria', 'Edit shared memory fact')}
                    onChange={(event) => setEditDraft(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        event.preventDefault()
                        void commitEdit(fact)
                      } else if (event.key === 'Escape') {
                        cancelEdit()
                      }
                    }}
                    className="min-w-0 flex-1"
                    autoFocus
                  />
                  <Button
                    type="button"
                    variant="secondary"
                    size="icon-xs"
                    aria-label={t('ztc.shared.memory.saveEditAria', 'Save fact')}
                    disabled={disabled || savingEdit || !editDraft.trim()}
                    onClick={() => void commitEdit(fact)}
                  >
                    <Check className="size-3.5" aria-hidden />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    aria-label={t('pelago.common.cancel', 'Cancel')}
                    disabled={savingEdit}
                    onClick={cancelEdit}
                  >
                    <X className="size-3.5" aria-hidden />
                  </Button>
                </div>
              ) : (
                <p className="text-xs leading-relaxed break-words text-foreground">{fact.text}</p>
              )}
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
            {!isEditing ? (
              <div className="flex shrink-0 items-center gap-0.5">
                {onEdit ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    aria-label={t('ztc.shared.memory.editAria', 'Edit shared fact')}
                    disabled={disabled}
                    onClick={() => startEdit(fact)}
                  >
                    <Pencil className="size-3.5 text-muted-foreground" aria-hidden />
                  </Button>
                ) : null}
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
              </div>
            ) : null}
          </li>
        )
        })}
      </ul>
      {remainingFacts > 0 ? (
        <div className="flex justify-center pt-1">
          <Button
            type="button"
            size="xs"
            variant="outline"
            onClick={() =>
              setPageState({ key: filterKey, limit: visibleLimit + FACTS_PAGE_SIZE })
            }
          >
            {t('ztc.shared.memory.showMoreFacts', 'Show more ({{remaining}} remaining)', {
              remaining: remainingFacts
            })}
          </Button>
        </div>
      ) : null}
    </div>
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
