// Nebula-Aura-themed Settings -> Storage & Data card showing real SQLite footprint and one-click Reclaim Space.
import { useCallback, useEffect, useState } from 'react'
import { ChevronDown, Database, HardDrive, Loader2, RefreshCw, Sparkles } from 'lucide-react'
import { toast } from 'sonner'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { Button } from '@/components/ui/button'
import { useMountedRef } from '@/hooks/useMountedRef'
import { translate } from '@/i18n/i18n'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { ownBotHost } from '@/lib/bot-hosts'
import { cn } from '@/lib/class-names'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { formatBytes } from '../../../../../shared/text/format-bytes'
import type {
  PelagoStorageDatabaseCategory,
  PelagoStorageDiagnosticsSnapshot,
  PelagoStorageReclaimResult
} from '../../../../../shared/ztc-bots/pelago-storage-reclaim-contract'

function categoryLabel(category: PelagoStorageDatabaseCategory, t: Translate): string {
  switch (category) {
    case 'company-org':
      return t('pelago.storage.categories.companyOrg', 'Organization & Governance')
    case 'pipelines':
      return t('pelago.storage.categories.pipelines', 'SOP Pipelines')
    case 'artifacts':
      return t('pelago.storage.categories.artifacts', 'Verified Artifacts')
    case 'model-routing':
      return t('pelago.storage.categories.modelRouting', 'Model Routing Center')
    case 'cards':
      return t('pelago.storage.categories.cards', 'Live Briefing Cards')
    case 'search-index':
      return t('pelago.storage.categories.searchIndex', 'AI Vault Search Index')
    case 'session-journal':
      return t('pelago.storage.categories.sessionJournal', 'Session Journal')
    case 'profile-state':
      return t('pelago.storage.categories.profileState', 'Workspace State')
    case 'orchestration':
      return t('pelago.storage.categories.orchestration', 'Orchestration')
    case 'bot-runtime':
      return t('pelago.storage.categories.botRuntime', 'Employee Runtime')
    default:
      return t('pelago.storage.categories.other', 'Other Local Data')
  }
}

export function PelagoStorageDiagnosticsCard(): React.JSX.Element {
  const t = useTranslate()
  const mountedRef = useMountedRef()
  const isWebClient = isWebClientLocation()
  const [snapshot, setSnapshot] = useState<PelagoStorageDiagnosticsSnapshot | null>(null)
  const [loading, setLoading] = useState(!isWebClient)
  const [reclaiming, setReclaiming] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [lastReclaim, setLastReclaim] = useState<PelagoStorageReclaimResult | null>(null)
  const [showBreakdown, setShowBreakdown] = useState(false)

  const loadDiagnostics = useCallback(async () => {
    if (isWebClient) {
      setLoading(false)
      return
    }
    setLoading(true)
    setError(null)
    try {
      const next = await callRuntimeRpc<PelagoStorageDiagnosticsSnapshot>(
        ownBotHost().target,
        'pelago.storage.diagnostics',
        {}
      )
      if (mountedRef.current) {
        setSnapshot(next)
      }
    } catch (err) {
      if (mountedRef.current) {
        setError(
          err instanceof Error
            ? err.message
            : translate('pelago.storage.loadError', 'Could not read local storage diagnostics.')
        )
      }
    } finally {
      if (mountedRef.current) {
        setLoading(false)
      }
    }
  }, [isWebClient, mountedRef])

  useEffect(() => {
    void loadDiagnostics()
  }, [loadDiagnostics])

  const handleReclaimSpace = async (): Promise<void> => {
    if (reclaiming || isWebClient) {
      return
    }
    setReclaiming(true)
    setError(null)
    try {
      const result = await callRuntimeRpc<PelagoStorageReclaimResult>(
        ownBotHost().target,
        'pelago.storage.reclaim',
        {}
      )
      if (!mountedRef.current) {
        return
      }
      setLastReclaim(result)
      const message =
        result.reclaimedBytes > 0
          ? t(
              'pelago.storage.reclaimedBanner',
              'Reclaimed {{reclaimed}} ({{before}} → {{after}}) across {{count}} databases.',
              {
                reclaimed: formatBytes(result.reclaimedBytes),
                before: formatBytes(result.beforeBytes),
                after: formatBytes(result.afterBytes),
                count: result.databaseCount
              }
            )
          : t(
              'pelago.storage.alreadyCompactBanner',
              'Checked {{count}} databases ({{after}}) — storage is already compact.',
              {
                count: result.databaseCount,
                after: formatBytes(result.afterBytes)
              }
            )
      toast.success(message)
      await loadDiagnostics()
    } catch (err) {
      if (mountedRef.current) {
        const msg =
          err instanceof Error
            ? err.message
            : t(
                'pelago.storage.reclaimError',
                'Could not reclaim disk space. Try again when active tasks finish.'
              )
        setError(msg)
        toast.error(msg)
      }
    } finally {
      if (mountedRef.current) {
        setReclaiming(false)
      }
    }
  }

  if (isWebClient) {
    return (
      <div
        data-pelago-storage-card=""
        className="rounded-lg border border-border/60 bg-muted/20 px-4 py-3 text-xs text-muted-foreground"
      >
        {t(
          'pelago.storage.webUnsupported',
          'Disk space reclamation is available in the Pelago desktop app.'
        )}
      </div>
    )
  }

  return (
    <div
      data-pelago-storage-card=""
      className="space-y-3 rounded-lg border border-border/60 bg-card/60 p-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-2.5">
          <div className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-md border border-border/60 bg-primary/10 text-primary">
            <HardDrive className="size-4" aria-hidden />
          </div>
          <div className="min-w-0 space-y-0.5">
            <div className="text-sm font-medium text-foreground">
              {t('pelago.storage.cardTitle', 'Local Database Storage')}
            </div>
            <p className="text-xs leading-relaxed text-muted-foreground">
              {t(
                'pelago.storage.cardDesc',
                'Runs WAL truncation and incremental vacuum across local Pelago databases without deleting conversations or settings.'
              )}
            </p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            onClick={() => void loadDiagnostics()}
            disabled={loading || reclaiming}
            aria-label={t('pelago.storage.refreshAria', 'Refresh storage usage')}
          >
            <RefreshCw
              className={cn('size-3.5', loading && 'animate-spin motion-reduce:animate-none')}
              aria-hidden
            />
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            data-pelago-reclaim-space-btn=""
            onClick={() => void handleReclaimSpace()}
            disabled={reclaiming || loading}
          >
            {reclaiming ? (
              <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden />
            ) : (
              <Sparkles className="size-3.5 text-primary" aria-hidden />
            )}
            <span>
              {reclaiming
                ? t('pelago.storage.reclaimingBtn', 'Reclaiming…')
                : t('pelago.storage.reclaimBtn', 'Reclaim Space')}
            </span>
          </Button>
        </div>
      </div>

      {loading && !snapshot ? (
        <div className="flex items-center gap-2 rounded-md border border-border/50 bg-muted/20 px-3 py-2.5 text-xs text-muted-foreground">
          <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden />
          <span>{t('pelago.storage.loading', 'Calculating local database usage…')}</span>
        </div>
      ) : null}

      {snapshot ? (
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          <div className="rounded-md border border-border/50 bg-muted/25 px-3 py-2">
            <div className="text-[11px] text-muted-foreground">
              {t('pelago.storage.metricTotal', 'Total Footprint')}
            </div>
            <div
              data-pelago-storage-total=""
              className="mt-0.5 text-sm font-semibold tabular-nums text-foreground"
            >
              {formatBytes(snapshot.totalBytes)}
            </div>
          </div>
          <div className="rounded-md border border-border/50 bg-muted/25 px-3 py-2">
            <div className="text-[11px] text-muted-foreground">
              {t('pelago.storage.metricDatabases', 'Databases')}
            </div>
            <div
              data-pelago-storage-db-count=""
              className="mt-0.5 text-sm font-semibold tabular-nums text-foreground"
            >
              {snapshot.databaseCount}
            </div>
          </div>
          <div className="rounded-md border border-border/50 bg-muted/25 px-3 py-2">
            <div className="text-[11px] text-muted-foreground">
              {t('pelago.storage.metricWal', 'WAL Logs')}
            </div>
            <div className="mt-0.5 text-sm font-semibold tabular-nums text-foreground">
              {formatBytes(snapshot.walBytes)}
            </div>
          </div>
          <div className="rounded-md border border-border/50 bg-muted/25 px-3 py-2">
            <div className="text-[11px] text-muted-foreground">
              {t('pelago.storage.metricReclaimable', 'Reclaimable')}
            </div>
            <div className="mt-0.5 text-sm font-semibold tabular-nums text-primary">
              {formatBytes(snapshot.reclaimableBytes)}
            </div>
          </div>
        </div>
      ) : null}

      {lastReclaim ? (
        <div
          role="status"
          data-pelago-storage-reclaim-feedback=""
          className="rounded-md border border-primary/30 bg-primary/10 px-3 py-2 text-xs text-foreground"
        >
          {lastReclaim.reclaimedBytes > 0
            ? t(
                'pelago.storage.reclaimedBanner',
                'Reclaimed {{reclaimed}} ({{before}} → {{after}}) across {{count}} databases.',
                {
                  reclaimed: formatBytes(lastReclaim.reclaimedBytes),
                  before: formatBytes(lastReclaim.beforeBytes),
                  after: formatBytes(lastReclaim.afterBytes),
                  count: lastReclaim.databaseCount
                }
              )
            : t(
                'pelago.storage.alreadyCompactBanner',
                'Checked {{count}} databases ({{after}}) — storage is already compact.',
                {
                  count: lastReclaim.databaseCount,
                  after: formatBytes(lastReclaim.afterBytes)
                }
              )}
        </div>
      ) : null}

      {error ? (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : null}

      {snapshot && snapshot.databases.length > 0 ? (
        <div className="border-t border-border/50 pt-2">
          <button
            type="button"
            onClick={() => setShowBreakdown((open) => !open)}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
          >
            <ChevronDown
              className={cn('size-3.5 transition-transform', showBreakdown && 'rotate-180')}
              aria-hidden
            />
            <span>
              {showBreakdown
                ? t('pelago.storage.toggleDetailsHide', 'Hide database breakdown')
                : t('pelago.storage.toggleDetailsShow', 'Show database breakdown ({{count}})', {
                    count: snapshot.databases.length
                  })}
            </span>
          </button>
          {showBreakdown ? (
            <div className="mt-2 divide-y divide-border/40 rounded-md border border-border/50 bg-muted/15">
              {snapshot.databases.map((db) => (
                <div
                  key={db.name}
                  className="flex items-center justify-between gap-3 px-3 py-1.5 text-xs"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <Database className="size-3 shrink-0 text-muted-foreground" aria-hidden />
                    <span className="truncate font-medium text-foreground">
                      {categoryLabel(db.category, t)}
                    </span>
                    <span className="truncate font-mono text-[11px] text-muted-foreground">
                      {db.name}
                    </span>
                  </div>
                  <span className="shrink-0 tabular-nums text-muted-foreground">
                    {formatBytes(db.bytes)}
                  </span>
                </div>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
