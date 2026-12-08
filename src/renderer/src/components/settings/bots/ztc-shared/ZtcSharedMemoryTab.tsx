// Shared Memory tab (quick-add, search & source filter, editorial fact cards, topics, undoable history).
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { History, Plus, Search, X } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { runWithFinally } from '@/lib/run-with-finally'
import { parseBotMemoryFacts } from '../../../../../../shared/bot-memory-lines'
import type { Bot } from '../../../../../../shared/bot-types'
import type { BotMemoryHistoryRow } from '../../../../../../shared/bots/bot-memory-history'
import { ZtcSharedMemoryFactList, ZtcSharedMemoryHistoryList } from './ZtcSharedMemoryFactList'
import {
  addZtcSharedMemory,
  forgetZtcSharedMemory,
  readZtcSharedMemoryHistory,
  undoZtcSharedMemory,
  type ZtcSharedRuntimeTarget
} from './ztc-shared-bot-client'
import { ZtcSharedTopicEditor } from './ZtcSharedTopicEditor'

const EMPTY_BOTS: readonly Bot[] = []

export function ZtcSharedMemoryTab({
  memory,
  topics,
  bots = EMPTY_BOTS,
  target,
  offline = false,
  inputRef,
  onReload
}: {
  memory: string
  topics: readonly string[]
  bots?: readonly Bot[]
  target?: ZtcSharedRuntimeTarget
  offline?: boolean
  inputRef?: React.RefObject<HTMLInputElement | null>
  onReload: () => Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
  const [draft, setDraft] = useState('')
  const [query, setQuery] = useState('')
  const [sourceFilter, setSourceFilter] = useState<string>('all')
  const [busyToken, setBusyToken] = useState<string | null>(null)
  const [showHistory, setShowHistory] = useState(false)
  const [historyRows, setHistoryRows] = useState<BotMemoryHistoryRow[]>([])
  const searchInputRef = useRef<HTMLInputElement>(null)
  const mountedRef = useRef(true)
  const targetKey =
    target && target.kind === 'environment' ? `env:${target.environmentId}` : 'local'
  const targetKeyRef = useRef(targetKey)
  useEffect(() => {
    targetKeyRef.current = targetKey
  }, [targetKey])
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])
  const [prevTargetKey, setPrevTargetKey] = useState(targetKey)
  if (prevTargetKey !== targetKey) {
    setPrevTargetKey(targetKey)
    setQuery('')
    setSourceFilter('all')
    setShowHistory(false)
    setHistoryRows([])
  }

  const busy = busyToken === targetKey
  const facts = useMemo(() => parseBotMemoryFacts(memory), [memory])
  const sources = useMemo(
    () =>
      [...new Set(facts.map((f) => f.source).filter((s): s is string => Boolean(s)))].toSorted(
        (a, b) => a.localeCompare(b)
      ),
    [facts]
  )
  const activeSource =
    sourceFilter === 'all' || sources.includes(sourceFilter) ? sourceFilter : 'all'
  const filteredFacts = useMemo(() => {
    const q = query.trim().toLowerCase()
    return facts.filter((fact) => {
      if (activeSource !== 'all' && fact.source !== activeSource) {
        return false
      }
      if (!q) {
        return true
      }
      return (
        fact.text.toLowerCase().includes(q) ||
        (fact.source?.toLowerCase().includes(q) ?? false) ||
        (fact.date?.toLowerCase().includes(q) ?? false)
      )
    })
  }, [activeSource, facts, query])

  const { botById, botByName } = useMemo(() => {
    const byId = new Map<string, Bot>()
    const byName = new Map<string, Bot>()
    for (const bot of bots) {
      byId.set(bot.id.toLowerCase(), bot)
      const lowerName = bot.name.toLowerCase()
      if (!byName.has(lowerName)) {
        byName.set(lowerName, bot)
      }
    }
    return { botById: byId, botByName: byName }
  }, [bots])

  const isCurrent = (callTarget: string) =>
    mountedRef.current && targetKeyRef.current === callTarget

  const refreshHistoryIfOpen = async (callTarget: string): Promise<void> => {
    if (!showHistory) {
      return
    }
    try {
      const { rows } = await readZtcSharedMemoryHistory(target)
      if (isCurrent(callTarget)) {
        setHistoryRows(rows.slice(0, 30))
      }
    } catch {
      // Non-fatal; existing rows stay visible until next toggle.
    }
  }

  const runAction = async (fn: (callTarget: string) => Promise<void>) => {
    if (offline) {
      return
    }
    const callTarget = targetKey
    setBusyToken(callTarget)
    await runWithFinally(
      () => fn(callTarget),
      () => {
        if (mountedRef.current) {
          setBusyToken((cur) => (cur === callTarget ? null : cur))
        }
      }
    )
  }

  const handleAdd = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault()
    const trimmed = draft.trim()
    if (!trimmed || offline) {
      return
    }
    await runAction(async (callTarget) => {
      try {
        const res = await addZtcSharedMemory(trimmed, target)
        if (!isCurrent(callTarget)) {
          return
        }
        setDraft('')
        toast.success(
          res.alreadyInMemory
            ? t('ztc.shared.memory.alreadyExists', 'Already in shared memory')
            : t('ztc.shared.memory.added', 'Added to shared memory')
        )
        await Promise.all([onReload(), refreshHistoryIfOpen(callTarget)])
      } catch (error: unknown) {
        if (isCurrent(callTarget)) {
          toast.error(
            error instanceof Error
              ? error.message
              : t('ztc.shared.memory.addFailed', 'Could not add shared memory')
          )
        }
      }
    })
  }

  const handleForget = async (factText: string): Promise<void> => {
    await runAction(async (callTarget) => {
      try {
        const res = await forgetZtcSharedMemory(factText, target)
        if (!isCurrent(callTarget)) {
          return
        }
        toast.success(
          res.forgot
            ? t('ztc.shared.memory.removed', 'Removed from shared memory')
            : t('ztc.shared.memory.alreadyRemoved', 'Fact was already removed; refreshed list')
        )
        await Promise.all([onReload(), refreshHistoryIfOpen(callTarget)])
      } catch (error: unknown) {
        if (isCurrent(callTarget)) {
          toast.error(
            error instanceof Error
              ? error.message
              : t('ztc.shared.memory.removeFailed', 'Could not remove shared memory')
          )
        }
      }
    })
  }

  const toggleHistory = async (): Promise<void> => {
    if (showHistory) {
      setShowHistory(false)
      return
    }
    await runAction(async (callTarget) => {
      try {
        const { rows } = await readZtcSharedMemoryHistory(target)
        if (isCurrent(callTarget)) {
          setHistoryRows(rows.slice(0, 30))
          setShowHistory(true)
        }
      } catch (error: unknown) {
        if (isCurrent(callTarget)) {
          toast.error(
            error instanceof Error
              ? error.message
              : t('ztc.shared.memory.historyLoadFailed', 'Could not load shared memory history')
          )
        }
      }
    })
  }

  const handleUndo = async (id: string): Promise<void> => {
    await runAction(async (callTarget) => {
      try {
        const { undone } = await undoZtcSharedMemory(id, target)
        if (!isCurrent(callTarget)) {
          return
        }
        toast.success(
          undone
            ? t('ztc.shared.memory.undone', 'Change undone')
            : t('ztc.shared.memory.nothingToUndo', 'Nothing left to undo for that row')
        )
        const { rows } = await readZtcSharedMemoryHistory(target)
        if (isCurrent(callTarget)) {
          setHistoryRows(rows.slice(0, 30))
          await onReload()
        }
      } catch (error: unknown) {
        if (isCurrent(callTarget)) {
          toast.error(
            error instanceof Error
              ? error.message
              : t('ztc.shared.memory.undoFailed', 'Could not undo change')
          )
        }
      }
    })
  }

  return (
    <div className="space-y-4">
      <form
        onSubmit={(event) => void handleAdd(event)}
        className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-card p-2.5 shadow-2xs"
      >
        <Input
          ref={inputRef}
          density="compact"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          aria-label={t('ztc.shared.memory.inputAria', 'Add shared memory fact')}
          placeholder={t(
            'ztc.shared.memory.placeholder',
            'Add a shared fact remembered by all bots (e.g. Always run pnpm check:changed)'
          )}
          disabled={busy || offline}
          className="min-w-48 flex-1"
        />
        <Button type="submit" size="toolbar" disabled={busy || offline || !draft.trim()}>
          <Plus className="size-3.5" aria-hidden />
          {t('ztc.shared.memory.add', 'Add')}
        </Button>
        <Button
          type="button"
          variant="outline"
          size="toolbar"
          disabled={busy || (!showHistory && offline)}
          onClick={() => void toggleHistory()}
        >
          <History className="size-3.5" aria-hidden />
          {showHistory
            ? t('ztc.shared.memory.hideHistory', 'Hide history')
            : t('ztc.shared.memory.history', 'History')}
        </Button>
      </form>

      {facts.length > 0 ? (
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex h-7 min-w-44 flex-1 items-center rounded-md border border-border bg-card px-2.5 focus-within:ring-2 focus-within:ring-ring sm:max-w-xs">
            <Search
              className="pointer-events-none mr-1.5 size-3.5 shrink-0 text-muted-foreground"
              aria-hidden
            />
            <input
              ref={searchInputRef}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Escape' && query.length > 0) {
                  event.stopPropagation()
                  setQuery('')
                }
              }}
              placeholder={t('pelago.shared.memory.searchPlaceholder', 'Search memory…')}
              aria-label={t('pelago.shared.memory.searchAria', 'Search shared memory')}
              className="min-w-0 flex-1 bg-transparent text-xs text-foreground placeholder:text-muted-foreground focus:outline-none"
            />
            {query.length > 0 ? (
              <button
                type="button"
                aria-label={t('pelago.briefing.filterClearSearch', 'Clear search')}
                onClick={() => {
                  setQuery('')
                  searchInputRef.current?.focus()
                }}
                className="ml-1 rounded p-0.5 text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              >
                <X className="size-3" aria-hidden />
              </button>
            ) : null}
          </div>
          {sources.length > 0 ? (
            <div
              role="group"
              aria-label={t('pelago.shared.memory.sourceFilterAria', 'Filter by source')}
              className="flex flex-wrap items-center gap-1"
            >
              <button
                type="button"
                aria-pressed={activeSource === 'all'}
                onClick={() => setSourceFilter('all')}
                className={cn(
                  'rounded-full border px-2.5 py-1 text-3xs font-medium transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                  activeSource === 'all'
                    ? 'border-primary/60 bg-accent text-accent-foreground'
                    : 'border-border bg-card text-muted-foreground hover:text-foreground'
                )}
              >
                {t('ztc.commandCenter.filterAll', 'All')} ({facts.length})
              </button>
              {sources.map((src) => (
                <button
                  key={src}
                  type="button"
                  title={src}
                  aria-pressed={activeSource === src}
                  onClick={() => setSourceFilter(src)}
                  className={cn(
                    'max-w-36 truncate rounded-full border px-2.5 py-1 text-3xs font-medium transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                    activeSource === src
                      ? 'border-primary/60 bg-accent text-accent-foreground'
                      : 'border-border bg-card text-muted-foreground hover:text-foreground'
                  )}
                >
                  {src}
                </button>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}

      <ZtcSharedMemoryFactList
        totalCount={facts.length}
        facts={filteredFacts}
        botById={botById}
        botByName={botByName}
        disabled={busy || offline}
        onForget={(factText) => void handleForget(factText)}
        onResetFilters={() => {
          setQuery('')
          setSourceFilter('all')
        }}
      />

      <ZtcSharedTopicEditor topics={topics} target={target} onSaved={onReload} />

      {showHistory ? (
        <ZtcSharedMemoryHistoryList
          rows={historyRows}
          disabled={busy || offline}
          onUndo={(id) => void handleUndo(id)}
        />
      ) : null}
    </div>
  )
}
