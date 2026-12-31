// Pelago standalone Verified Artifacts browser backed by local `pelago.artifacts.*` RPCs (zero cloud login).
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { AlertCircle, FilePlus2, Search } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { RailPage, RailPageScroll } from '@/components/rail-page/RailPage'
import { RailPageHeader, RailPageRefreshButton } from '@/components/rail-page/RailPageHeader'
import { RailPageSearch } from '@/components/rail-page/RailPageSearch'
import { RailPageToolbar, RailPageViews } from '@/components/rail-page/RailPageToolbar'
import { PelagoEvidenceDrawer } from '@/components/pelago-evidence/PelagoEvidenceDrawer'
import { listPelagoVerifiedArtifacts } from '@/components/pelago-evidence/pelago-artifacts-client'
import { translate } from '@/i18n/i18n'
import { useTranslate } from '@/i18n/use-translate'
import { useMountedRef } from '@/hooks/useMountedRef'
import { useBots } from '@/lib/bot-catalog'
import { onBotsChanged } from '@/lib/bots-changed-window-event'
import { hasVisibleOverlay } from '@/lib/overlay-interaction/visible-overlay'
import { isImeOwnedKeyboardEvent } from '@/lib/text-input/ime/ime-composition-keyboard-event'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { useAppStore } from '@/store'
import type {
  PelagoVerificationVerdict,
  PelagoVerifiedArtifactSummary
} from '../../../../shared/ztc-bots/pelago-verified-artifact-contract'
import { ArtifactsPageSkeleton } from './ArtifactsPageSkeleton'
import { useSelectedArtifactsHost } from './pelago-local-artifact-create-helpers'
import {
  PelagoLocalArtifactDeleteDialog,
  PelagoLocalArtifactRow,
  PelagoLocalArtifactsEmpty,
  PelagoLocalArtifactsNoMatches
} from './PelagoLocalArtifactRow'
import { PelagoLocalArtifactCreateDialog } from './PelagoLocalArtifactCreateDialog'

type VerdictFilter = 'all' | PelagoVerificationVerdict
const LOCAL_ARTIFACTS_LIMIT = 200
const SEARCH_DEBOUNCE_MS = 150

export function PelagoLocalArtifactsView(): React.JSX.Element {
  const t = useTranslate()
  const closePage = useAppStore((state) => state.closeArtifactsPage)
  const bots = useBots()
  const { hostId, hostTarget } = useSelectedArtifactsHost()
  const botNameById = useMemo(
    () =>
      new Map(
        bots
          .filter((bot) => !bot.hostId || bot.hostId === hostId)
          .map((bot) => [bot.id, bot.name])
      ),
    [bots, hostId]
  )
  const pageId = useId()
  const searchInputRef = useRef<HTMLInputElement>(null)
  const seqRef = useRef(0)
  const mountedRef = useMountedRef()
  const prevHostIdRef = useRef(hostId)

  const [artifacts, setArtifacts] = useState<PelagoVerifiedArtifactSummary[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [verdictFilter, setVerdictFilter] = useState<VerdictFilter>('all')
  const [query, setQuery] = useState('')
  const [debouncedQuery, setDebouncedQuery] = useState('')
  const [selected, setSelected] = useState<PelagoVerifiedArtifactSummary | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<PelagoVerifiedArtifactSummary | null>(null)
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const [createOpen, setCreateOpen] = useState(false)

  const loadArtifacts = useCallback(async (): Promise<void> => {
    const seq = ++seqRef.current
    setLoading(true)
    setError(null)
    try {
      const result = await listPelagoVerifiedArtifacts({ limit: LOCAL_ARTIFACTS_LIMIT }, hostTarget)
      if (!mountedRef.current || seqRef.current !== seq) {
        return
      }
      setArtifacts(result.artifacts ?? [])
    } catch (err) {
      if (!mountedRef.current || seqRef.current !== seq) {
        return
      }
      setError(
        err instanceof Error
          ? err.message
          : translate('pelago.artifacts.loadFailed', 'Could not load local verified artifacts.')
      )
    } finally {
      if (mountedRef.current && seqRef.current === seq) {
        setLoading(false)
      }
    }
  }, [hostTarget, mountedRef])

  useEffect(() => {
    if (prevHostIdRef.current !== hostId) {
      prevHostIdRef.current = hostId
      seqRef.current += 1
      setArtifacts([])
      setSelected(null)
      setConfirmDelete(null)
      setCreateOpen(false)
      setError(null)
      setDeletingId(null)
    }
    void loadArtifacts()
  }, [hostId, loadArtifacts])

  useEffect(() => {
    return onBotsChanged(() => void loadArtifacts(), hostId, { kinds: ['artifacts'] })
  }, [hostId, loadArtifacts])

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedQuery(query), SEARCH_DEBOUNCE_MS)
    return () => window.clearTimeout(timer)
  }, [query])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (
        event.key !== 'Escape' ||
        event.defaultPrevented ||
        isImeOwnedKeyboardEvent(event) ||
        hasVisibleOverlay() ||
        confirmDelete ||
        createOpen
      ) {
        return
      }
      const target = event.target
      if (
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        (target instanceof HTMLElement && target.isContentEditable)
      ) {
        event.preventDefault()
        target.blur()
        return
      }
      if (selected) {
        event.preventDefault()
        setSelected(null)
        return
      }
      event.preventDefault()
      closePage()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [closePage, confirmDelete, createOpen, selected])

  const counts = useMemo(() => {
    const tally: Record<PelagoVerificationVerdict, number> = {
      verified: 0,
      partial: 0,
      ungrounded: 0,
      unverified: 0
    }
    for (const item of artifacts) {
      tally[item.verification.verdict] += 1
    }
    return tally
  }, [artifacts])

  const effectiveQuery = query === '' ? '' : debouncedQuery
  const visibleArtifacts = useMemo(() => {
    const q = effectiveQuery.trim().toLowerCase()
    return artifacts.filter((item) => {
      if (verdictFilter !== 'all' && item.verification.verdict !== verdictFilter) {
        return false
      }
      if (!q) {
        return true
      }
      const botName = item.producerBotId ? (botNameById.get(item.producerBotId) ?? '') : ''
      return (
        item.title.toLowerCase().includes(q) ||
        (item.description ?? '').toLowerCase().includes(q) ||
        item.artifactId.toLowerCase().includes(q) ||
        botName.toLowerCase().includes(q) ||
        item.sourceLabels.some((label) => label.toLowerCase().includes(q))
      )
    })
  }, [artifacts, botNameById, effectiveQuery, verdictFilter])

  const handleDelete = async (item: PelagoVerifiedArtifactSummary): Promise<void> => {
    if (deletingId !== null) {
      return
    }
    const targetHostId = hostId
    seqRef.current += 1
    setDeletingId(item.artifactId)
    try {
      const res = await callRuntimeRpc<{ removed: boolean }>(
        hostTarget,
        'pelago.artifacts.remove',
        { artifactId: item.artifactId }
      )
      if (!mountedRef.current || prevHostIdRef.current !== targetHostId) {
        return
      }
      if (!res?.removed) {
        toast.error(t('pelago.artifacts.deleteFailed', 'Could not remove verified artifact.'))
        return
      }
      setArtifacts((current) => current.filter((entry) => entry.artifactId !== item.artifactId))
      if (selected?.artifactId === item.artifactId) {
        setSelected(null)
      }
      setConfirmDelete(null)
      toast.success(t('pelago.artifacts.deletedToast', 'Verified artifact removed'))
    } catch (err) {
      if (!mountedRef.current || prevHostIdRef.current !== targetHostId) {
        return
      }
      toast.error(
        err instanceof Error
          ? err.message
          : t('pelago.artifacts.deleteFailed', 'Could not remove verified artifact.')
      )
    } finally {
      if (mountedRef.current && prevHostIdRef.current === targetHostId) {
        setDeletingId(null)
      }
    }
  }

  const searchLabel = t('pelago.artifacts.searchPlaceholder', 'Search verified artifacts')
  const count = !loading && !error ? artifacts.length : null

  return (
    <RailPage as="main" id={pageId} tabIndex={-1} className="outline-none">
      <RailPageHeader
        title={t('pelago.artifacts.localTitle', 'Verified Artifacts')}
        count={count}
        close={{
          label: t('pelago.artifacts.close', 'Close verified artifacts'),
          tooltip: t('pelago.artifacts.closeTooltip', 'Close · Esc'),
          onClose: closePage
        }}
        actions={
          <div className="flex items-center gap-1.5">
            <Button type="button" size="xs" onClick={() => setCreateOpen(true)}>
              <FilePlus2 className="size-3.5" aria-hidden />
              <span>{t('pelago.artifacts.verifyExtractAction', 'Verify / Extract File')}</span>
            </Button>
            <RailPageRefreshButton
              label={t('auto.components.artifacts.ArtifactsPage.refresh', 'Refresh')}
              busy={loading}
              onRefresh={() => void loadArtifacts()}
            />
          </div>
        }
      />

      <RailPageToolbar
        fadeOverflow
        start={
          <RailPageViews<VerdictFilter>
            label={t('pelago.artifacts.filterVerdict', 'Filter by verdict')}
            hideCountsWhenNarrow
            value={verdictFilter}
            onValueChange={setVerdictFilter}
            items={[
              { value: 'all', label: t('pelago.artifacts.filterAll', 'All'), count },
              {
                value: 'verified',
                label: t('pelago.artifacts.filterVerified', 'Verified'),
                count: count === null ? null : counts.verified
              },
              {
                value: 'partial',
                label: t('pelago.artifacts.filterPartial', 'Partial'),
                count: count === null ? null : counts.partial
              },
              {
                value: 'ungrounded',
                label: t('pelago.artifacts.filterUngrounded', 'Not in the source'),
                count: count === null ? null : counts.ungrounded
              },
              {
                value: 'unverified',
                label: t('pelago.artifacts.filterUnverified', 'Unverified'),
                count: count === null ? null : counts.unverified
              }
            ]}
          />
        }
        end={
          <RailPageSearch inputRef={searchInputRef} hasValue={query !== ''}>
            <div className="relative w-full">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                ref={searchInputRef}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={searchLabel}
                aria-label={searchLabel}
                density="compact"
                surface="background"
                inset="leadingIcon"
                adornment={query === '' ? 'shortcut' : 'none'}
              />
            </div>
          </RailPageSearch>
        }
      />

      {error ? (
        <div className="border-b border-destructive/30 bg-destructive/10 px-(--rail-page-gutter) py-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-destructive">
            <span className="flex items-center gap-1.5" role="alert">
              <AlertCircle className="size-3.5 shrink-0" aria-hidden />
              <span>{error}</span>
            </span>
            <Button
              type="button"
              variant="outline"
              size="xs"
              disabled={loading}
              onClick={() => void loadArtifacts()}
            >
              {t('auto.components.artifacts.ArtifactsPage.retry', 'Retry')}
            </Button>
          </div>
        </div>
      ) : null}

      <RailPageScroll as="section" className="scrollbar-sleek min-h-0 flex-1 overflow-y-auto">
        <div className="py-2" data-pelago-local-artifacts-list="true">
          {loading && artifacts.length === 0 ? (
            <ArtifactsPageSkeleton />
          ) : visibleArtifacts.length > 0 ? (
            <>
              <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,24rem),1fr))] gap-2.5 px-(--rail-page-gutter)">
                {visibleArtifacts.map((item) => (
                  <PelagoLocalArtifactRow
                    key={item.artifactId}
                    item={item}
                    producerBotName={
                      item.producerBotId ? (botNameById.get(item.producerBotId) ?? null) : null
                    }
                    deleting={deletingId === item.artifactId}
                    onInspect={() => setSelected(item)}
                    onDelete={() => setConfirmDelete(item)}
                  />
                ))}
              </ul>
              {artifacts.length >= LOCAL_ARTIFACTS_LIMIT ? (
                <p className="px-(--rail-page-gutter) pt-3 text-center text-2xs text-muted-foreground">
                  {t('pelago.artifacts.showingFirstLimit', 'Showing first {{limit}} artifacts', {
                    limit: LOCAL_ARTIFACTS_LIMIT
                  })}
                </p>
              ) : null}
            </>
          ) : artifacts.length > 0 ? (
            <PelagoLocalArtifactsNoMatches
              onClear={() => {
                setQuery('')
                setVerdictFilter('all')
              }}
            />
          ) : !error ? (
            <div className="flex flex-col items-center gap-3 pb-8">
              <PelagoLocalArtifactsEmpty onRefresh={() => void loadArtifacts()} />
              <Button type="button" size="sm" onClick={() => setCreateOpen(true)}>
                <FilePlus2 className="size-3.5" aria-hidden />
                <span>{t('pelago.artifacts.verifyExtractAction', 'Verify / Extract File')}</span>
              </Button>
            </div>
          ) : null}
        </div>
      </RailPageScroll>

      <PelagoEvidenceDrawer
        evidence={
          selected
            ? { artifactId: selected.artifactId, verdict: selected.verification.verdict }
            : null
        }
        title={selected?.title}
        hostId={hostId}
        target={hostTarget}
        onClose={() => setSelected(null)}
      />

      <PelagoLocalArtifactDeleteDialog
        target={confirmDelete}
        busy={deletingId !== null}
        onClose={() => setConfirmDelete(null)}
        onConfirm={(item) => void handleDelete(item)}
      />

      <PelagoLocalArtifactCreateDialog
        key={hostId}
        open={createOpen}
        hostId={hostId}
        hostTarget={hostTarget}
        onOpenChange={setCreateOpen}
        onCreated={(summary) => {
          setArtifacts((current) => [
            summary,
            ...current.filter((entry) => entry.artifactId !== summary.artifactId)
          ])
          setSelected(summary)
          void loadArtifacts()
        }}
      />
    </RailPage>
  )
}
