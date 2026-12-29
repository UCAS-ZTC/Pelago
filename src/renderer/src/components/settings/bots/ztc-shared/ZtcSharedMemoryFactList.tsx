// Editorial knowledge fact cards with encrypted inline edit manifest recovery and unfiltered disk checks.
import { useEffect, useMemo, useRef, useState } from 'react'
import { Brain, Pencil, Plus, Trash2, User } from 'lucide-react'
import { BotAvatar } from '@/components/bots/BotAvatar'
import { PelagoVerificationBadge } from '@/components/pelago-evidence/PelagoEvidenceDrawer'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { memorySourceWords } from '@/lib/pelago-memory-source'
import {
  draftScopeKey,
  factEditScopedDrafts,
  sha256Base64UrlSync
} from '@/lib/drafts/encrypted-scoped-drafts'
import type { BotMemoryFact } from '../../../../../../shared/bot-memory-lines'
import type { Bot } from '../../../../../../shared/bot-types'
import type { PelagoMemoryProvenanceRecord } from '../../../../../../shared/ztc-bots/pelago-verified-artifact-contract'
import { restoreFactEditManifest, unregisterActiveFactEdit } from './fact-edit-manifest'
import { ZtcSharedMemoryFactEditRow, type FactEditOutcome } from './ZtcSharedMemoryFactEditRow'

export { memoryHistoryActorLabel, ZtcSharedMemoryHistoryList } from './ZtcSharedMemoryHistoryList'

const FACTS_PAGE_SIZE = 50

export function ZtcSharedMemoryFactList({
  totalCount,
  facts,
  allFacts,
  filterKey = '',
  scopeTargetKey = 'local',
  folder = '',
  botById,
  botByName,
  provenanceByFact,
  disabled,
  onInspectProvenance,
  onPickStarter,
  onEdit,
  onAddAsNewFact,
  onForget,
  onResetFilters
}: {
  totalCount: number
  facts: readonly BotMemoryFact[]
  allFacts?: readonly BotMemoryFact[]
  filterKey?: string
  scopeTargetKey?: string
  folder?: string
  botById: ReadonlyMap<string, Bot>
  botByName: ReadonlyMap<string, Bot>
  provenanceByFact?: Readonly<Record<string, PelagoMemoryProvenanceRecord>>
  disabled: boolean
  onInspectProvenance?: (factText: string, prov: PelagoMemoryProvenanceRecord) => void
  onPickStarter?: (text: string) => void
  onEdit?: (factText: string, nextText: string) => Promise<FactEditOutcome> | FactEditOutcome
  onAddAsNewFact?: (nextText: string) => Promise<boolean>
  onForget: (factText: string) => void
  onResetFilters: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const authoritativeFacts = allFacts ?? facts
  const [editingFactText, setEditingFactText] = useState<string | null>(null)
  const [serverConflictFact, setServerConflictFact] = useState<string | null>(null)
  const dismissedFactsRef = useRef<Set<string>>(new Set())
  const [pageState, setPageState] = useState<{ key: string; limit: number }>({
    key: filterKey,
    limit: FACTS_PAGE_SIZE
  })
  const visibleLimit = pageState.key === filterKey ? pageState.limit : FACTS_PAGE_SIZE
  const visibleFacts = useMemo(() => facts.slice(0, visibleLimit), [facts, visibleLimit])
  const remainingFacts = facts.length - visibleFacts.length

  // Restore active inline edit from encrypted manifest (covering deleted facts and facts past page 1) + visible facts.
  useEffect(() => {
    if (!onEdit || editingFactText !== null) {
      return
    }
    let live = true
    void (async () => {
      const manifestOriginals = await restoreFactEditManifest(scopeTargetKey, folder)
      if (!live) {
        return
      }
      for (const originalText of manifestOriginals) {
        if (dismissedFactsRef.current.has(originalText)) {
          continue
        }
        const parts = [scopeTargetKey, folder, sha256Base64UrlSync(originalText)]
        const restored = await factEditScopedDrafts.restore(draftScopeKey(parts), { scopeParts: parts })
        if (!live) {
          return
        }
        const existsOnDisk = authoritativeFacts.some((fact) => fact.text === originalText)
        if (restored && (restored.text !== originalText || !existsOnDisk)) {
          const idx = facts.findIndex((fact) => fact.text === originalText)
          if (idx >= visibleLimit) {
            setPageState({ key: filterKey, limit: idx + 1 })
          }
          setEditingFactText(originalText)
          return
        }
        if (!restored) {
          unregisterActiveFactEdit(scopeTargetKey, folder, originalText)
        }
      }
      const candidates = visibleFacts.filter((fact) => !dismissedFactsRef.current.has(fact.text))
      if (candidates.length === 0) {
        return
      }
      const hits = await Promise.all(
        candidates.map(async (fact) => {
          const parts = [scopeTargetKey, folder, sha256Base64UrlSync(fact.text)]
          const restored = await factEditScopedDrafts.restore(draftScopeKey(parts), { scopeParts: parts })
          return restored && restored.text !== fact.text ? fact.text : null
        })
      )
      if (!live) {
        return
      }
      const match = hits.find((item): item is string => item !== null)
      if (match) {
        setEditingFactText(match)
      }
    })()
    return () => {
      live = false
    }
  }, [authoritativeFacts, editingFactText, facts, filterKey, folder, onEdit, scopeTargetKey, visibleFacts, visibleLimit])

  const startEdit = (fact: BotMemoryFact): void => {
    dismissedFactsRef.current.delete(fact.text)
    setServerConflictFact(null)
    setEditingFactText(fact.text)
  }

  const closeEdit = (): void => {
    if (editingFactText !== null) {
      dismissedFactsRef.current.add(editingFactText)
    }
    setServerConflictFact(null)
    setEditingFactText(null)
  }

  const editingFactMissingOnDisk =
    editingFactText !== null && !authoritativeFacts.some((fact) => fact.text === editingFactText)
  const editingFactShownInList =
    editingFactText !== null && visibleFacts.some((fact) => fact.text === editingFactText)
  const pinnedEditCard =
    editingFactText !== null && !editingFactShownInList ? (
      <div className="rounded-xl border border-border bg-card p-3.5 pelago-surface-card">
        <ZtcSharedMemoryFactEditRow
          originalFactText={editingFactText}
          scopeTargetKey={scopeTargetKey}
          folder={folder}
          disabled={disabled}
          missingOnDisk={editingFactMissingOnDisk || serverConflictFact === editingFactText}
          onCommit={onEdit}
          onSaveAsNew={onAddAsNewFact}
          onConflictDetected={() => setServerConflictFact(editingFactText)}
          onClose={closeEdit}
        />
      </div>
    ) : null

  if (totalCount === 0) {
    const starters = [
      t('pelago.shared.memory.starter1', 'Always include source links and verify claims before reporting.'),
      t('pelago.shared.memory.starter2', 'Reply concisely with clear action items and owners.'),
      t('pelago.shared.memory.starter3', 'Run typecheck and tests before summarizing code changes.')
    ]
    return (
      <div className="flex flex-1 flex-col gap-3">
        {pinnedEditCard}
        <div className="flex flex-1 flex-col items-center justify-center gap-5 rounded-xl border border-border/80 bg-card px-6 py-10 text-center pelago-surface-card pelago-empty-stage">
          <div className="flex flex-col items-center gap-3">
            <div className="flex size-11 items-center justify-center rounded-2xl bg-primary/10 text-primary ring-1 ring-primary/15">
              <Brain className="size-5" aria-hidden />
            </div>
            <p className="max-w-[48ch] text-xs leading-relaxed text-muted-foreground">
              {t('ztc.shared.memory.empty', 'No shared memory yet. Add something here or ask an employee to remember a rule. Every employee uses it from the next reply on.')}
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
                    <Plus className="mt-0.5 size-3.5 shrink-0 text-primary/80 transition-transform group-hover:scale-110" aria-hidden />
                    <span className="min-w-0 flex-1 break-words">{text}</span>
                  </button>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      </div>
    )
  }

  if (facts.length === 0) {
    return (
      <div className="flex flex-1 flex-col gap-3">
        {pinnedEditCard}
        <div className="flex flex-1 flex-col items-center justify-center gap-2.5 rounded-xl border border-border/80 bg-card px-5 py-10 text-center text-xs text-muted-foreground pelago-surface-card pelago-empty-stage">
          <p className="max-w-[48ch] leading-relaxed">
            {t('pelago.shared.memory.noMatches', 'No shared memories match your filter.')}
          </p>
          <Button type="button" size="xs" variant="outline" onClick={onResetFilters}>
            {t('pelago.briefing.filterReset', 'Reset')}
          </Button>
        </div>
      </div>
    )
  }

  return (
    <div className="flex flex-1 flex-col justify-between gap-3">
      {pinnedEditCard}
      <ul className="grid grid-cols-1 gap-2.5 @[68rem]/team-pane:grid-cols-2">
        {visibleFacts.map((fact) => {
          const key = fact.source?.toLowerCase()
          const matchedBot = key ? (botById.get(key) ?? botByName.get(key)) : undefined
          const prov = provenanceByFact?.[fact.text]
          const isEditing = editingFactText === fact.text
          return (
            <li
              key={fact.line}
              className="flex items-start justify-between gap-3 rounded-xl border border-border bg-card p-3.5 pelago-surface-card transition-colors hover:border-foreground/15"
            >
              <div className="min-w-0 flex-1 space-y-2">
                {isEditing ? (
                  <ZtcSharedMemoryFactEditRow
                    originalFactText={fact.text}
                    scopeTargetKey={scopeTargetKey}
                    folder={folder}
                    disabled={disabled}
                    missingOnDisk={serverConflictFact === fact.text}
                    onCommit={onEdit}
                    onSaveAsNew={onAddAsNewFact}
                    onConflictDetected={() => setServerConflictFact(fact.text)}
                    onClose={closeEdit}
                  />
                ) : (
                  <p className="text-xs leading-relaxed break-words text-foreground">{fact.text}</p>
                )}
                <div className="flex min-w-0 flex-wrap items-center gap-2 text-3xs text-muted-foreground">
                  {matchedBot ? (
                    <span title={matchedBot.name} className="inline-flex min-w-0 max-w-full items-center gap-1.5 font-medium text-foreground/85">
                      <BotAvatar bot={matchedBot} className="size-4 shrink-0 rounded text-3xs" />
                      <span className="truncate">{matchedBot.name}</span>
                    </span>
                  ) : fact.source ? (
                    <span title={memorySourceWords(fact.source, t)} className="inline-flex min-w-0 max-w-full items-center gap-1">
                      <User className="size-3 shrink-0" aria-hidden />
                      <Badge variant="secondary" className="max-w-full shrink">
                        <span className="truncate">{memorySourceWords(fact.source, t)}</span>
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
            onClick={() => setPageState({ key: filterKey, limit: visibleLimit + FACTS_PAGE_SIZE })}
          >
            {t('ztc.shared.memory.showMoreFacts', 'Show more ({{remaining}} remaining)', { remaining: remainingFacts })}
          </Button>
        </div>
      ) : null}
    </div>
  )
}
