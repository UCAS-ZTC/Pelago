// Pelago Shared Brain Local Encrypted Credential Vault tab (non-payment accounts, metadata-only bot ACL).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { History, KeyRound, Loader2, Plus, Search, ShieldCheck } from 'lucide-react'
import { toast } from 'sonner'
import { fetchPelagoOrgState } from '@/components/pelago-org/pelago-org-client'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useTranslate } from '@/i18n/use-translate'
import { ownBotHost } from '@/lib/bot-hosts'
import { onBotsChanged } from '@/lib/bots-changed-window-event'
import { cn } from '@/lib/class-names'
import { runWithFinally } from '@/lib/run-with-finally'
import { getRuntimeTargetHostId } from '@/runtime/rpc/targets/runtime-client-target'
import type { Bot } from '../../../../../../shared/bot-types'
import {
  PELAGO_VAULT_CATEGORIES,
  type PelagoVaultCategory
} from '../../../../../../shared/ztc-bots/pelago-credential-vault-guard'
import type {
  PelagoCredentialVaultAuditEntry,
  PelagoCredentialVaultSummary
} from '../../../../../../shared/ztc-bots/pelago-credential-vault-schema'
import type { PelagoDepartmentRecord } from '../../../../../../shared/ztc-bots/pelago-department-schema'
import {
  deletePelagoVaultEntry,
  listPelagoVaultAudit,
  listPelagoVaultEntries,
  vaultCategoryLabel,
  type PelagoVaultListResponse
} from './pelago-credential-vault-client'
import { formatPelagoVaultError } from './pelago-credential-vault-errors'
import { PelagoCredentialVaultAlerts } from './PelagoCredentialVaultAlerts'
import { PelagoCredentialVaultAuditCard } from './PelagoCredentialVaultAuditCard'
import { PelagoCredentialVaultDialog } from './PelagoCredentialVaultDialog'
import { PelagoCredentialVaultEntryCard } from './PelagoCredentialVaultEntryCard'
import type { ZtcSharedRuntimeTarget } from './ztc-shared-bot-client'

const EMPTY_BOTS: readonly Bot[] = []

export function PelagoCredentialVaultTab({
  bots = EMPTY_BOTS,
  target,
  offline = false,
  refreshSignal = 0
}: {
  bots?: readonly Bot[]
  target?: ZtcSharedRuntimeTarget
  offline?: boolean
  refreshSignal?: number
}): React.JSX.Element {
  const t = useTranslate()
  const isRemoteHost = target !== undefined && target.kind !== 'local'
  const [vaultState, setVaultState] = useState<PelagoVaultListResponse | null>(null)
  const [departments, setDepartments] = useState<PelagoDepartmentRecord[]>([])
  const [orgError, setOrgError] = useState<string | null>(null)
  const [audits, setAudits] = useState<PelagoCredentialVaultAuditEntry[]>([])
  const [auditLoading, setAuditLoading] = useState(false)
  const [auditError, setAuditError] = useState<string | null>(null)
  const [showAudit, setShowAudit] = useState(false)
  const [loading, setLoading] = useState(!isRemoteHost && !offline)
  const [error, setError] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [categoryFilter, setCategoryFilter] = useState<PelagoVaultCategory | 'all'>('all')
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editingEntry, setEditingEntry] = useState<PelagoCredentialVaultSummary | null>(null)
  const loadSeqRef = useRef(0)
  const auditSeqRef = useRef(0)

  const load = useCallback(
    async (silent = false) => {
      const seq = ++loadSeqRef.current
      if (offline || isRemoteHost) {
        setLoading(false)
        setVaultState(null)
        setDepartments([])
        setOrgError(null)
        setAudits([])
        setAuditError(null)
        setError(null)
        setDialogOpen(false)
        return
      }
      if (!silent) {
        setLoading(true)
        setError(null)
      }
      await runWithFinally(
        async () => {
          try {
            const [listedResult, orgResult] = await Promise.allSettled([
              listPelagoVaultEntries(target),
              fetchPelagoOrgState(target)
            ])
            if (seq !== loadSeqRef.current) {
              return
            }
            if (listedResult.status === 'rejected') {
              if (!silent) {
                const fallback = t('pelago.vault.loadFailed', 'Failed to load credential vault.')
                setError(formatPelagoVaultError(listedResult.reason, t, fallback))
              }
              return
            }
            setError(null)
            setVaultState(listedResult.value)
            if (orgResult.status === 'fulfilled') {
              setDepartments(orgResult.value.departments ?? [])
              setOrgError(null)
            } else if (!silent) {
              setOrgError(
                orgResult.reason instanceof Error
                  ? orgResult.reason.message
                  : t(
                      'pelago.vault.orgLoadFailed',
                      'Could not load department names; showing department IDs.'
                    )
              )
            }
          } catch (err) {
            if (seq === loadSeqRef.current && !silent) {
              const fallback = t('pelago.vault.loadFailed', 'Failed to load credential vault.')
              setError(formatPelagoVaultError(err, t, fallback))
            }
          }
        },
        () => {
          if (seq === loadSeqRef.current) {
            setLoading(false)
          }
        }
      )
    },
    [offline, isRemoteHost, target, t]
  )

  useEffect(() => {
    void load()
  }, [load, refreshSignal])

  const effectiveHostId = getRuntimeTargetHostId(target ?? ownBotHost().target)
  useEffect(() => {
    if (offline || isRemoteHost) {
      return
    }
    return onBotsChanged(() => void load(true), effectiveHostId, { kinds: ['settings', 'org'] })
  }, [effectiveHostId, isRemoteHost, load, offline])

  const loadAudit = useCallback(async () => {
    const seq = ++auditSeqRef.current
    if (offline || isRemoteHost) {
      setAudits([])
      setAuditError(null)
      setAuditLoading(false)
      return
    }
    setAuditLoading(true)
    setAuditError(null)
    await runWithFinally(
      async () => {
        try {
          const res = await listPelagoVaultAudit(40, target)
          if (seq === auditSeqRef.current) {
            setAudits(res.audits)
            setAuditError(null)
          }
        } catch (err) {
          if (seq === auditSeqRef.current) {
            const fallback = t('pelago.vault.auditLoadFailed', 'Could not load vault audit log.')
            setAuditError(formatPelagoVaultError(err, t, fallback))
          }
        }
      },
      () => {
        if (seq === auditSeqRef.current) {
          setAuditLoading(false)
        }
      }
    )
  }, [offline, isRemoteHost, target, t])

  useEffect(() => {
    if (showAudit && vaultState?.available) {
      void loadAudit()
    }
  }, [showAudit, loadAudit, vaultState])

  const deptNameById = useMemo(
    () => new Map(departments.map((d) => [d.deptId, d.name])),
    [departments]
  )
  const botNameById = useMemo(() => new Map(bots.map((b) => [b.id, b.name])), [bots])
  const isStronglyEncrypted = Boolean(
    vaultState?.available && vaultState.protection?.kind === 'os-keychain'
  )

  const filteredEntries = useMemo(() => {
    const entries = vaultState?.entries ?? []
    const q = query.trim().toLowerCase()
    return entries.filter((entry) => {
      if (categoryFilter !== 'all' && entry.category !== categoryFilter) {
        return false
      }
      if (!q) {
        return true
      }
      return [
        entry.label,
        entry.serviceName,
        entry.loginIdentifier,
        entry.url ?? '',
        entry.notesNonSecret ?? ''
      ]
        .join(' ')
        .toLowerCase()
        .includes(q)
    })
  }, [vaultState, query, categoryFilter])

  const handleDelete = async (entry: PelagoCredentialVaultSummary) => {
    try {
      await deletePelagoVaultEntry(entry.id, target)
      toast.success(t('pelago.vault.deletedToast', 'Deleted “{{name}}”.', { name: entry.label }))
      await load()
    } catch (err) {
      toast.error(formatPelagoVaultError(err, t, t('pelago.vault.deleteFailed', 'Delete failed.')))
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-2 rounded-xl border border-border bg-card p-3.5 shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <ShieldCheck className="size-4 shrink-0 text-status-success" aria-hidden />
            <h3 className="text-sm font-semibold text-foreground">
              {t('pelago.vault.title', 'Account & Credential Archive')}
            </h3>
            {isStronglyEncrypted ? (
              <Badge variant="secondary">
                {t('pelago.vault.encryptedBadge', 'OS Keychain / DPAPI Encrypted')}
              </Badge>
            ) : null}
          </div>
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            <Button
              type="button"
              size="xs"
              variant={showAudit ? 'secondary' : 'outline'}
              disabled={offline || isRemoteHost || !isStronglyEncrypted}
              onClick={() => setShowAudit((v) => !v)}
            >
              <History className="size-3" aria-hidden />
              <span>{t('pelago.vault.auditBtn', 'Audit Log')}</span>
            </Button>
            <Button
              type="button"
              size="xs"
              variant="default"
              disabled={offline || isRemoteHost || !isStronglyEncrypted}
              onClick={() => {
                setEditingEntry(null)
                setDialogOpen(true)
              }}
            >
              <Plus className="size-3" aria-hidden />
              <span>{t('pelago.vault.addBtn', 'Add Credential')}</span>
            </Button>
          </div>
        </div>
        <p className="text-2xs text-muted-foreground">
          {t(
            'pelago.vault.securitySummary',
            'Store non-payment logins (Google, Email, Social Media, Dev Services) sealed locally outside bot folders. Never exported in snapshots, never disclosed in plaintext to AI tools; authorized employees see only account name & login ID metadata. Bank cards, payment PINs, and crypto seed phrases are blocked.'
          )}
        </p>
      </div>

      <PelagoCredentialVaultAlerts
        isRemoteHost={isRemoteHost}
        vaultState={vaultState}
        isStronglyEncrypted={isStronglyEncrypted}
        error={error}
        orgError={orgError}
        onRetry={() => void load()}
      />

      {showAudit && isStronglyEncrypted ? (
        <PelagoCredentialVaultAuditCard
          audits={audits}
          loading={auditLoading}
          error={auditError}
          onRetry={() => void loadAudit()}
        />
      ) : null}

      {isStronglyEncrypted ? (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-44 flex-1">
              <Search
                className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
                aria-hidden
              />
              <Input
                density="compact"
                inset="leadingIcon"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t(
                  'pelago.vault.searchPlaceholder',
                  'Search accounts, emails, services…'
                )}
              />
            </div>
            <div className="flex flex-wrap items-center gap-1">
              <button
                type="button"
                onClick={() => setCategoryFilter('all')}
                className={cn(
                  'rounded-md px-2 py-1 text-2xs font-medium transition-colors',
                  categoryFilter === 'all'
                    ? 'bg-accent text-accent-foreground'
                    : 'text-muted-foreground hover:bg-accent/50'
                )}
              >
                {t('bots.templates.allCategories', 'All')}
              </button>
              {PELAGO_VAULT_CATEGORIES.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCategoryFilter(cat)}
                  className={cn(
                    'rounded-md px-2 py-1 text-2xs font-medium transition-colors',
                    categoryFilter === cat
                      ? 'bg-accent text-accent-foreground'
                      : 'text-muted-foreground hover:bg-accent/50'
                  )}
                >
                  {vaultCategoryLabel(cat, t)}
                </button>
              ))}
            </div>
          </div>

          {loading && !vaultState ? (
            <div className="flex items-center gap-2 rounded-xl border border-border/70 bg-card/50 px-4 py-8 text-xs text-muted-foreground">
              <Loader2 className="size-4 animate-spin" aria-hidden />
              <span>{t('pelago.vault.loading', 'Unlocking local vault…')}</span>
            </div>
          ) : filteredEntries.length === 0 ? (
            <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-border bg-card/60 px-6 py-10 text-center">
              <KeyRound className="size-7 text-muted-foreground/60" aria-hidden />
              <p className="text-xs font-medium text-foreground">
                {query || categoryFilter !== 'all'
                  ? t('pelago.vault.emptyFiltered', 'No matching credentials found.')
                  : t('pelago.vault.emptyTitle', 'No saved accounts yet')}
              </p>
              <p className="max-w-md text-2xs text-muted-foreground">
                {t(
                  'pelago.vault.emptyDesc',
                  'Save your Google, email, Xiaohongshu, X, or dev service accounts locally with OS encryption, and optionally share account metadata (never passwords) with specific departments or employees.'
                )}
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-2.5 @[68rem]/team-pane:grid-cols-2">
              {filteredEntries.map((entry) => (
                <PelagoCredentialVaultEntryCard
                  key={entry.id}
                  entry={entry}
                  deptNameById={deptNameById}
                  botNameById={botNameById}
                  target={target}
                  offline={offline}
                  onEdit={(item) => {
                    setEditingEntry(item)
                    setDialogOpen(true)
                  }}
                  onDelete={handleDelete}
                  onActivity={showAudit ? () => void loadAudit() : undefined}
                />
              ))}
            </div>
          )}
        </>
      ) : null}

      <PelagoCredentialVaultDialog
        open={dialogOpen && !isRemoteHost}
        editing={editingEntry}
        departments={departments}
        bots={bots}
        target={target}
        onClose={() => setDialogOpen(false)}
        onSaved={load}
      />
    </div>
  )
}
