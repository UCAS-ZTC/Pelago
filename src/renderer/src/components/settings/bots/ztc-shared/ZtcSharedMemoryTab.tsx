// Shared Memory tab (quick-add, debounced search & source filter, paginated facts, topics, undoable history).
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Brain } from 'lucide-react'
import { PelagoEvidenceDrawer } from '@/components/pelago-evidence/PelagoEvidenceDrawer'
import { Badge } from '@/components/ui/badge'
import { useTranslate } from '@/i18n/use-translate'
import { memorySourceWords } from '@/lib/pelago-memory-source'
import { useEncryptedDraft } from '@/lib/drafts/use-encrypted-draft'
import { parseBotMemoryFacts } from '../../../../../../shared/bot-memory-lines'
import type { Bot } from '../../../../../../shared/bot-types'
import type { ExecutionHostId } from '../../../../../../shared/execution-host/execution-host'
import { getDiskBaselineSignature } from '../../../../../../shared/file-write/disk-baseline-signature'
import type {
  PelagoMemoryProvenanceRecord,
  ZtcEvidenceRef
} from '../../../../../../shared/ztc-bots/pelago-verified-artifact-contract'
import { PelagoMemorySuggestionsBar } from './PelagoMemorySuggestionsBar'
import { draftKey } from './shared-hub-drafts'
import { useDebouncedValue } from './use-pelago-unsaved-confirm'
import { useZtcSharedMemoryActions } from './use-ztc-shared-memory-actions'
import { ZtcSharedMemoryAddBar } from './ZtcSharedMemoryAddBar'
import { ZtcSharedMemoryFactList, ZtcSharedMemoryHistoryList } from './ZtcSharedMemoryFactList'
import {
  ZtcSharedMemoryFilterBar,
  type SharedMemoryProvenanceFilter
} from './ZtcSharedMemoryFilterBar'
import type { ZtcSharedRuntimeTarget } from './ztc-shared-bot-client'
import { ZtcSharedTopicEditor } from './ZtcSharedTopicEditor'

const EMPTY_BOTS: readonly Bot[] = []
const EMPTY_DISK_SIG = getDiskBaselineSignature('')

type ZtcSharedMemoryTabProps = {
  folder?: string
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
  const scope = draftKey(targetKey, props.folder)
  return <ZtcSharedMemoryTabInner key={scope} scopeKey={scope} targetKey={targetKey} {...props} />
}

function ZtcSharedMemoryTabInner({
  scopeKey,
  targetKey,
  folder = '',
  memory,
  topics,
  bots = EMPTY_BOTS,
  provenanceByFact,
  hostId,
  target,
  offline = false,
  inputRef,
  onReload
}: ZtcSharedMemoryTabProps & { scopeKey: string; targetKey: string }): React.JSX.Element {
  const t = useTranslate()
  const scopeParts = useMemo(() => [targetKey, folder], [folder, targetKey])
  const actions = useZtcSharedMemoryActions({
    scopeKey,
    targetKey,
    folder,
    scopeParts,
    target,
    offline,
    onReload
  })
  const addDraft = useEncryptedDraft({
    kind: 'memory-add',
    scopeParts,
    diskText: '',
    diskSignature: EMPTY_DISK_SIG,
    loaded: true,
    saving: actions.busy,
    legacyKey: scopeKey
  })

  const [query, setQuery] = useState('')
  const debouncedQuery = useDebouncedValue(query, 150)
  const [sourceFilter, setSourceFilter] = useState<string>('all')
  const [provenanceFilter, setProvenanceFilter] = useState<SharedMemoryProvenanceFilter>('all')
  const [activeEvidence, setActiveEvidence] = useState<{
    title: string
    evidence: ZtcEvidenceRef
  } | null>(null)
  const historyRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (actions.showHistory) {
      historyRef.current?.scrollIntoView({ block: 'nearest' })
    }
  }, [actions.showHistory])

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
        (fact.source ? memorySourceWords(fact.source, t).toLowerCase().includes(q) : false) ||
        (fact.date?.toLowerCase().includes(q) ?? false)
      )
    })
  }, [activeProvenance, activeSource, debouncedQuery, facts, provenanceByFact, t])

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

  const applyStarter = (text: string): void => {
    addDraft.setText(text)
    inputRef?.current?.focus()
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3.5">
      <div className="rounded-xl border border-border bg-card pelago-surface-card [&>div>form]:border-0 [&>div>form]:bg-transparent [&>div>form]:shadow-none">
        <ZtcSharedMemoryAddBar
          inputRef={inputRef}
          draft={addDraft.text}
          busy={actions.busy}
          offline={offline}
          showHistory={actions.showHistory}
          restored={addDraft.restored}
          protection={addDraft.protection}
          onDraftChange={addDraft.setText}
          onDiscardRestored={addDraft.discard}
          onSubmit={(event) => {
            event.preventDefault()
            void actions.handleAdd(addDraft.text)
          }}
          onToggleHistory={() => void actions.toggleHistory()}
        />
      </div>

      <PelagoMemorySuggestionsBar
        hostId={hostId}
        target={target}
        offline={offline}
        onApplied={onReload}
      />

      {actions.showHistory ? (
        <div ref={historyRef}>
          <ZtcSharedMemoryHistoryList
            rows={actions.historyRows}
            disabled={actions.busy || offline}
            onUndo={(id) => void actions.handleUndo(id)}
          />
        </div>
      ) : null}

      <section className="flex min-h-[18rem] flex-1 flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
          <div className="flex min-w-0 items-center gap-1.5 text-xs font-semibold text-foreground">
            <Brain className="size-3.5 shrink-0 text-primary" aria-hidden />
            <span>{t('pelago.shared.memory.factsTitle', 'Shared memories')}</span>
            <Badge variant="secondary">
              <span className="tabular-nums">{facts.length}</span>
            </Badge>
          </div>
          {groundedFactCount > 0 ? (
            <Badge variant="secondary">
              <span className="tabular-nums">{`${groundedFactCount}/${facts.length}`}</span>
            </Badge>
          ) : null}
        </div>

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
          allFacts={facts}
          filterKey={`${debouncedQuery}:${activeSource}:${activeProvenance}`}
          scopeTargetKey={targetKey}
          folder={folder}
          botById={botById}
          botByName={botByName}
          provenanceByFact={provenanceByFact}
          disabled={actions.busy || offline}
          onPickStarter={applyStarter}
          onInspectProvenance={(factText, prov) =>
            setActiveEvidence({
              title: factText,
              evidence: {
                artifactId: prov.artifactId,
                ...(prov.spanIds.length > 0 ? { spanIds: prov.spanIds } : {})
              }
            })
          }
          onEdit={actions.handleEdit}
          onAddAsNewFact={actions.handleAddAsNewFact}
          onForget={(factText) => void actions.handleForget(factText)}
          onResetFilters={() => {
            setQuery('')
            setSourceFilter('all')
            setProvenanceFilter('all')
          }}
        />
      </section>

      <PelagoEvidenceDrawer
        evidence={activeEvidence?.evidence ?? null}
        title={activeEvidence?.title}
        hostId={hostId}
        target={target}
        onClose={() => setActiveEvidence(null)}
      />

      <div className="rounded-xl border border-border bg-card p-3.5 pelago-surface-card">
        <ZtcSharedTopicEditor
          topics={topics}
          folder={folder}
          target={target}
          offline={offline}
          onSaved={onReload}
        />
      </div>
    </div>
  )
}
