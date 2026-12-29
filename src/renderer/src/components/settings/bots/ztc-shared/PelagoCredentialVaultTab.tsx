// Pelago Shared Brain Local Encrypted Credential Vault tab (non-payment accounts, metadata-only bot ACL).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { History, Plus, ShieldCheck } from 'lucide-react'
import { toast } from 'sonner'
import { fetchPelagoOrgState } from '@/components/pelago-org/pelago-org-client'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { ownBotHost } from '@/lib/bot-hosts'
import { onBotsChanged } from '@/lib/bots-changed-window-event'
import { runWithFinally } from '@/lib/run-with-finally'
import { getRuntimeTargetHostId } from '@/runtime/rpc/targets/runtime-client-target'
import type { Bot } from '../../../../../../shared/bot-types'
import type { PelagoVaultCategory } from '../../../../../../shared/ztc-bots/pelago-credential-vault-guard'
import type {
  PelagoCredentialVaultAuditEntry,
  PelagoCredentialVaultSummary
} from '../../../../../../shared/ztc-bots/pelago-credential-vault-schema'
import type { PelagoDepartmentRecord } from '../../../../../../shared/ztc-bots/pelago-department-schema'
import {
  deletePelagoVaultEntry,
  listPelagoVaultAudit,
  listPelagoVaultEntries,
  type PelagoVaultListResponse
} from './pelago-credential-vault-client'
import { formatPelagoVaultError } from './pelago-credential-vault-errors'
import { AddCompanyToolDialog } from './company-tool/AddCompanyToolDialog'
import { CompanyServerCard } from './company-tool/CompanyServerCard'
import { PelagoCredentialVaultAlerts } from './PelagoCredentialVaultAlerts'
import { PelagoCredentialVaultAuditCard } from './PelagoCredentialVaultAuditCard'
import { PelagoCredentialVaultDialog } from './PelagoCredentialVaultDialog'
import {
  PelagoCredentialVaultEmptyState,
  PelagoCredentialVaultFilterBar,
  PelagoCredentialVaultLoadingState
} from './PelagoCredentialVaultEmptyState'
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
  const [adding, setAdding] = useState<{ server: PelagoCredentialVaultSummary | null } | null>(null)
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
        setAdding(null)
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
                setError(
                  formatPelagoVaultError(
                    listedResult.reason,
                    t,
                    t('pelago.vault.loadFailed', 'Could not open passwords and keys.')
                  )
                )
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
              setError(
                formatPelagoVaultError(
                  err,
                  t,
                  t('pelago.vault.loadFailed', 'Could not open passwords and keys.')
                )
              )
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
            const fallback = t('pelago.vault.auditLoadFailed', 'Could not load activity log.')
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

  const totalEntries = vaultState?.entries.length ?? 0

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
        entry.alias ?? '',
        entry.serviceName,
        entry.loginIdentifier,
        entry.url ?? '',
        entry.computer?.host ?? '',
        entry.computer?.user ?? '',
        entry.notesNonSecret ?? '',
        ...(entry.proxy?.allowedHosts ?? [])
      ]
        .join(' ')
        .toLowerCase()
        .includes(q)
    })
  }, [vaultState, query, categoryFilter])

  const openLongForm = () => {
    setEditingEntry(null)
    setDialogOpen(true)
  }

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
    <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3.5">
      <div className="flex flex-col gap-2 rounded-xl border border-border bg-card p-4 pelago-surface-card">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <ShieldCheck className="size-4 shrink-0 text-status-success" aria-hidden />
            <h3 className="text-sm font-semibold text-foreground">
              {t('pelago.companyTool.page.title', 'Tools and keys')}
            </h3>
            {isStronglyEncrypted ? (
              <Badge variant="secondary">
                {t('pelago.vault.encryptedBadge', 'Encrypted by OS')}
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
              <span>{t('pelago.vault.auditBtn', 'Activity Log')}</span>
            </Button>
            <Button
              type="button"
              size="xs"
              variant="default"
              disabled={offline || isRemoteHost || !isStronglyEncrypted}
              onClick={() => setAdding({ server: null })}
            >
              <Plus className="size-3" aria-hidden />
              <span>{t('pelago.companyTool.add', 'Add a tool')}</span>
            </Button>
          </div>
        </div>
        <p className="max-w-[72ch] text-2xs leading-relaxed text-muted-foreground">
          {t(
            'pelago.companyTool.page.desc',
            'Servers, web services and accounts that employees may use for their work. Passwords and keys are stored encrypted on this computer; employees and AI models never see them. Bank cards, payment PINs and wallet phrases are not accepted.'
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
          {totalEntries > 0 ? (
            <PelagoCredentialVaultFilterBar
              query={query}
              categoryFilter={categoryFilter}
              onQueryChange={setQuery}
              onCategoryChange={setCategoryFilter}
            />
          ) : null}

          {loading && !vaultState ? (
            <PelagoCredentialVaultLoadingState />
          ) : filteredEntries.length === 0 ? (
            <PelagoCredentialVaultEmptyState
              filtered={Boolean(query || categoryFilter !== 'all')}
              canAdd={!offline && !isRemoteHost}
              onAdd={() => setAdding({ server: null })}
              onResetFilters={() => {
                setQuery('')
                setCategoryFilter('all')
              }}
            />
          ) : (
            <div className="flex min-h-[18rem] flex-1 flex-col justify-between gap-3">
              <div className="grid grid-cols-1 gap-3 @[68rem]/team-pane:grid-cols-2">
                {filteredEntries.map((entry) =>
                  entry.computer ? (
                    <CompanyServerCard
                      key={entry.id}
                      entry={entry}
                      computer={entry.computer}
                      deptNameById={deptNameById}
                      botNameById={botNameById}
                      onEdit={(server) => setAdding({ server })}
                      onDelete={handleDelete}
                      onChanged={() => load(true)}
                    />
                  ) : (
                  <div
                    key={entry.id}
                    className="min-w-0 rounded-xl border border-border bg-card pelago-surface-card [&>div]:border-0 [&>div]:bg-transparent [&>div]:shadow-none"
                  >
                    <PelagoCredentialVaultEntryCard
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
                  </div>
                  )
                )}
              </div>
              <div className="border-t border-border/60 pt-2.5 text-3xs text-muted-foreground tabular-nums">
                {t('pelago.shared.vault.showingCount', 'Showing {{shown}} / {{total}}', {
                  shown: filteredEntries.length,
                  total: totalEntries
                })}
              </div>
            </div>
          )}
        </>
      ) : null}

      <AddCompanyToolDialog
        open={adding !== null && !isRemoteHost}
        server={adding?.server ?? null}
        onClose={() => setAdding(null)}
        onSaved={() => load(true)}
        onFillInMyself={openLongForm}
      />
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
