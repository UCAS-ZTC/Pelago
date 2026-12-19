// Shared Memory tab (quick-add, debounced search & source filter, paginated facts, topics, undoable history).
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { History, Plus } from 'lucide-react'
import { toast } from 'sonner'
import { PelagoEvidenceDrawer } from '@/components/pelago-evidence/PelagoEvidenceDrawer'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useTranslate } from '@/i18n/use-translate'
import { runWithFinally } from '@/lib/run-with-finally'
import { parseBotMemoryFacts } from '../../../../../../shared/bot-memory-lines'
import type { Bot } from '../../../../../../shared/bot-types'
import type { BotMemoryHistoryRow } from '../../../../../../shared/bots/bot-memory-history'
import type { ExecutionHostId } from '../../../../../../shared/execution-host/execution-host'
import type {
  PelagoMemoryProvenanceRecord,
  ZtcEvidenceRef
} from '../../../../../../shared/ztc-bots/pelago-verified-artifact-contract'
import { useDebouncedValue } from './use-pelago-unsaved-confirm'
import { ZtcSharedMemoryFactList, ZtcSharedMemoryHistoryList } from './ZtcSharedMemoryFactList'
import {
  ZtcSharedMemoryFilterBar,
  type SharedMemoryProvenanceFilter
} from './ZtcSharedMemoryFilterBar'
import {
  addZtcSharedMemory,
  editZtcSharedMemory,
  forgetZtcSharedMemory,
  readZtcSharedMemoryHistory,
  undoZtcSharedMemory,
  type ZtcSharedRuntimeTarget
} from './ztc-shared-bot-client'
import { ZtcSharedTopicEditor } from './ZtcSharedTopicEditor'

const EMPTY_BOTS: readonly Bot[] = []

type ZtcSharedMemoryTabProps = {
  memory: string
  topics: readonly string[]
  bots?: readonly Bot[]
  provenanceByFact?: Readonly<Record<string, PelagoMemoryProvenanceRecord>>
  hostId?: ExecutionHostId
  target?: ZtcSharedRuntimeTarget
  offline?: boolean
  inputRef?: React.RefObject<HTMLInputElement | null>
  onReload: () => Promise<void>
}

export function ZtcSharedMemoryTab(props: ZtcSharedMemoryTabProps): React.JSX.Element {
  const targetKey =
    props.target && props.target.kind === 'environment'
      ? `env:${props.target.environmentId}`
      : 'local'
  return <ZtcSharedMemoryTabInner key={targetKey} targetKey={targetKey} {...props} />
}

function ZtcSharedMemoryTabInner({
  targetKey,
  memory,
  topics,
  bots = EMPTY_BOTS,
  provenanceByFact,
  hostId,
  target,
  offline = false,
  inputRef,
  onReload
}: ZtcSharedMemoryTabProps & { targetKey: string }): React.JSX.Element {
  const t = useTranslate()
  const [draft, setDraft] = useState('')
  const [query, setQuery] = useState('')
  const debouncedQuery = useDebouncedValue(query, 150)
  const [sourceFilter, setSourceFilter] = useState<string>('all')
  const [provenanceFilter, setProvenanceFilter] = useState<SharedMemoryProvenanceFilter>('all')
  const [activeEvidence, setActiveEvidence] = useState<{
    title: string
    evidence: ZtcEvidenceRef
  } | null>(null)
  const [busyToken, setBusyToken] = useState<string | null>(null)
  const [showHistory, setShowHistory] = useState(false)
  const [historyRows, setHistoryRows] = useState<BotMemoryHistoryRow[]>([])
  const historyRef = useRef<HTMLDivElement | null>(null)
  const mountedRef = useRef(true)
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
  useEffect(() => {
    if (showHistory) {
      historyRef.current?.scrollIntoView({ block: 'nearest' })
    }
  }, [showHistory])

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
  const groundedFactCount = useMemo(
    () => (provenanceByFact ? facts.filter((f) => Boolean(provenanceByFact[f.text])).length : 0),
    [facts, provenanceByFact]
  )
  const activeProvenance = groundedFactCount > 0 ? provenanceFilter : 'all'
  const filteredFacts = useMemo(() => {
    const q = debouncedQuery.trim().toLowerCase()
    return facts.filter((fact) => {
      if (activeSource !== 'all' && fact.source !== activeSource) {
        return false
      }
      const hasProv = Boolean(provenanceByFact?.[fact.text])
      if (activeProvenance === 'grounded' && !hasProv) {
        return false
      }
      if (activeProvenance === 'manual' && hasProv) {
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
  }, [activeProvenance, activeSource, debouncedQuery, facts, provenanceByFact])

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
        setHistoryRows(rows)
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

  const handleEdit = async (factText: string, nextText: string): Promise<boolean> => {
    let saved = false
    await runAction(async (callTarget) => {
      try {
        await editZtcSharedMemory(factText, nextText, target)
        if (!isCurrent(callTarget)) {
          return
        }
        saved = true
        toast.success(t('ztc.shared.memory.edited', 'Updated shared memory fact'))
        await Promise.all([onReload(), refreshHistoryIfOpen(callTarget)])
      } catch (error: unknown) {
        if (isCurrent(callTarget)) {
          toast.error(
            error instanceof Error
              ? error.message
              : t('ztc.shared.memory.editFailed', 'Could not update shared memory fact')
          )
        }
      }
    })
    return saved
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
          setHistoryRows(rows)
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
          setHistoryRows(rows)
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
          variant={showHistory ? 'secondary' : 'outline'}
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

      {showHistory ? (
        <div ref={historyRef}>
          <ZtcSharedMemoryHistoryList
            rows={historyRows}
            disabled={busy || offline}
            onUndo={(id) => void handleUndo(id)}
          />
        </div>
      ) : null}

      {facts.length > 0 ? (
        <ZtcSharedMemoryFilterBar
          totalCount={facts.length}
          query={query}
          sources={sources}
          activeSource={activeSource}
          groundedFactCount={groundedFactCount}
          activeProvenance={activeProvenance}
          onQueryChange={setQuery}
          onSourceChange={setSourceFilter}
          onProvenanceChange={setProvenanceFilter}
        />
      ) : null}

      <ZtcSharedMemoryFactList
        totalCount={facts.length}
        facts={filteredFacts}
        filterKey={`${debouncedQuery}:${activeSource}:${activeProvenance}`}
        botById={botById}
        botByName={botByName}
        provenanceByFact={provenanceByFact}
        disabled={busy || offline}
        onInspectProvenance={(factText, prov) =>
          setActiveEvidence({
            title: factText,
            evidence: {
              artifactId: prov.artifactId,
              ...(prov.spanIds.length > 0 ? { spanIds: prov.spanIds } : {})
            }
          })
        }
        onEdit={handleEdit}
        onForget={(factText) => void handleForget(factText)}
        onResetFilters={() => {
          setQuery('')
          setSourceFilter('all')
          setProvenanceFilter('all')
        }}
      />

      <PelagoEvidenceDrawer
        evidence={activeEvidence?.evidence ?? null}
        title={activeEvidence?.title}
        hostId={hostId}
        target={target}
        onClose={() => setActiveEvidence(null)}
      />

      <ZtcSharedTopicEditor
        topics={topics}
        target={target}
        offline={offline}
        onSaved={onReload}
      />
    </div>
  )
}
