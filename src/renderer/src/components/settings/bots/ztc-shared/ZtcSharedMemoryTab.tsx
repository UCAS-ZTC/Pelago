// Settings -> Bots -> Shared Bot Hub -> Shared Memory tab (quick-add, provenance, topics, history & undo).
import React, { useState } from 'react'
import { History, Plus, RotateCcw, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { runWithFinally } from '@/lib/run-with-finally'
import { parseBotMemoryFacts } from '../../../../../../shared/bot-memory-lines'
import type { BotMemoryHistoryRow } from '../../../../../../shared/bots/bot-memory-history'
import {
  addZtcSharedMemory,
  forgetZtcSharedMemory,
  readZtcSharedMemoryHistory,
  undoZtcSharedMemory,
  type ZtcSharedRuntimeTarget
} from './ztc-shared-bot-client'
import { ZtcSharedTopicEditor } from './ZtcSharedTopicEditor'

export function ZtcSharedMemoryTab({
  memory,
  topics,
  target,
  onReload
}: {
  memory: string
  topics: readonly string[]
  target?: ZtcSharedRuntimeTarget
  onReload: () => Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [showHistory, setShowHistory] = useState(false)
  const [historyRows, setHistoryRows] = useState<BotMemoryHistoryRow[]>([])
  const locale = useIntlLocale()
  const facts = parseBotMemoryFacts(memory)

  const refreshHistoryIfOpen = async (): Promise<void> => {
    if (!showHistory) {
      return
    }
    try {
      const { rows } = await readZtcSharedMemoryHistory(target)
      setHistoryRows(rows.slice(0, 30))
    } catch {
      // Non-fatal; existing rows stay visible until next toggle.
    }
  }

  const handleAdd = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault()
    const trimmed = draft.trim()
    if (!trimmed) {
      return
    }
    setBusy(true)
    await runWithFinally(
      async () => {
        try {
          const res = await addZtcSharedMemory(trimmed, target)
          setDraft('')
          toast.success(
            res.alreadyInMemory
              ? t('ztc.shared.memory.alreadyExists', 'Already in shared memory')
              : t('ztc.shared.memory.added', 'Added to shared memory')
          )
          await Promise.all([onReload(), refreshHistoryIfOpen()])
        } catch (error: unknown) {
          toast.error(
            error instanceof Error
              ? error.message
              : t('ztc.shared.memory.addFailed', 'Could not add shared memory')
          )
        }
      },
      () => setBusy(false)
    )
  }

  const handleForget = async (factText: string): Promise<void> => {
    setBusy(true)
    await runWithFinally(
      async () => {
        try {
          const res = await forgetZtcSharedMemory(factText, target)
          toast.success(
            res.forgot
              ? t('ztc.shared.memory.removed', 'Removed from shared memory')
              : t('ztc.shared.memory.alreadyRemoved', 'Fact was already removed; refreshed list')
          )
          await Promise.all([onReload(), refreshHistoryIfOpen()])
        } catch (error: unknown) {
          toast.error(
            error instanceof Error
              ? error.message
              : t('ztc.shared.memory.removeFailed', 'Could not remove shared memory')
          )
        }
      },
      () => setBusy(false)
    )
  }

  const toggleHistory = async (): Promise<void> => {
    if (showHistory) {
      setShowHistory(false)
      return
    }
    setBusy(true)
    await runWithFinally(
      async () => {
        try {
          const { rows } = await readZtcSharedMemoryHistory(target)
          setHistoryRows(rows.slice(0, 30))
          setShowHistory(true)
        } catch (error: unknown) {
          toast.error(
            error instanceof Error
              ? error.message
              : t('ztc.shared.memory.historyLoadFailed', 'Could not load shared memory history')
          )
        }
      },
      () => setBusy(false)
    )
  }

  const handleUndo = async (id: string): Promise<void> => {
    setBusy(true)
    await runWithFinally(
      async () => {
        try {
          const { undone } = await undoZtcSharedMemory(id, target)
          toast.success(
            undone
              ? t('ztc.shared.memory.undone', 'Change undone')
              : t('ztc.shared.memory.nothingToUndo', 'Nothing left to undo for that row')
          )
          const { rows } = await readZtcSharedMemoryHistory(target)
          setHistoryRows(rows.slice(0, 30))
          await onReload()
        } catch (error: unknown) {
          toast.error(
            error instanceof Error
              ? error.message
              : t('ztc.shared.memory.undoFailed', 'Could not undo change')
          )
        }
      },
      () => setBusy(false)
    )
  }

  return (
    <div className="space-y-4">
      <form onSubmit={(event) => void handleAdd(event)} className="flex items-center gap-2">
        <Input
          density="compact"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          aria-label={t('ztc.shared.memory.inputAria', 'Add shared memory fact')}
          placeholder={t(
            'ztc.shared.memory.placeholder',
            'Add a shared fact remembered by all bots (e.g. Always run pnpm check:changed)'
          )}
          disabled={busy}
        />
        <Button type="submit" size="sm" disabled={busy || !draft.trim()}>
          <Plus className="size-3.5" />
          {t('ztc.shared.memory.add', 'Add')}
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={busy}
          onClick={() => void toggleHistory()}
        >
          <History className="size-3.5" />
          {showHistory
            ? t('ztc.shared.memory.hideHistory', 'Hide history')
            : t('ztc.shared.memory.history', 'History')}
        </Button>
      </form>

      {facts.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border px-3 py-4 text-center text-xs text-muted-foreground">
          {t(
            'ztc.shared.memory.empty',
            'No shared facts yet. Facts added here or by any bot hot-reload into all active bot sessions on their next turn.'
          )}
        </p>
      ) : (
        <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-background">
          {facts.map((fact) => (
            <li key={fact.line} className="flex items-start gap-2 px-3 py-2 text-xs">
              <div className="min-w-0 flex-1 space-y-1">
                <p className="break-words text-foreground">{fact.text}</p>
                <div className="flex flex-wrap items-center gap-1.5 text-2xs text-muted-foreground">
                  {fact.date ? <span className="font-mono tabular-nums">{fact.date}</span> : null}
                  {fact.source ? <Badge variant="secondary">{fact.source}</Badge> : null}
                </div>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label={t('ztc.shared.memory.removeAria', 'Remove shared fact')}
                disabled={busy}
                onClick={() => void handleForget(fact.text)}
              >
                <Trash2 className="size-3.5 text-muted-foreground" />
              </Button>
            </li>
          ))}
        </ul>
      )}

      <ZtcSharedTopicEditor topics={topics} target={target} onSaved={onReload} />

      {showHistory ? (
        <div className="space-y-2 rounded-lg border border-border bg-muted/20 p-3">
          <p className="text-2xs font-semibold tracking-wider text-muted-foreground uppercase">
            {t('ztc.shared.memory.historyTitle', 'Shared Memory History (Undoable)')}
          </p>
          {historyRows.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              {t('ztc.shared.memory.historyEmpty', 'No history recorded yet.')}
            </p>
          ) : (
            <ul className="space-y-1.5">
              {historyRows.map((row) => (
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
                      disabled={busy}
                      onClick={() => void handleUndo(row.id)}
                    >
                      <RotateCcw className="size-3" />
                      {t('ztc.shared.memory.undo', 'Undo')}
                    </Button>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}
    </div>
  )
}
