// Pelago Shared Brain Local Encrypted Credential Vault tab (non-payment accounts, metadata-only bot ACL).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { History, ShieldCheck } from 'lucide-react'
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
import { useCompanyToolRows } from '@/lib/company-tool/use-company-tool-rows'
import { CompanyToolsSection } from './company-tool/CompanyToolsSection'
import { PelagoCredentialVaultAlerts } from './PelagoCredentialVaultAlerts'
import { PelagoCredentialVaultAuditCard } from './PelagoCredentialVaultAuditCard'
import { PelagoCredentialVaultDialog } from './PelagoCredentialVaultDialog'
import {
  PelagoCredentialVaultFilterBar,
  PelagoCredentialVaultLoadingState,
  PelagoCredentialVaultNoMatch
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
  const tools = useCompanyToolRows(!isRemoteHost && !offline)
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

  // What stands in the table of tools is no mere login; without the table everything is listed here.
  const logins = useMemo(() => {
    const toolIds = new Set(tools.rows?.map(({ id }) => id))
    return (vaultState?.entries ?? []).filter(
      (entry) => !toolIds.has(entry.id) && !(tools.rows && entry.toolServer)
    )
  }, [tools.rows, vaultState])

  const filteredEntries = useMemo(() => {
    const q = query.trim().toLowerCase()
    return logins.filter((entry) => {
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
        entry.notesNonSecret ?? '',
        ...(entry.proxy?.allowedHosts ?? [])
      ]
        .join(' ')
        .toLowerCase()
        .includes(q)
    })
  }, [logins, query, categoryFilter])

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

      {isRemoteHost || offline ? null : (
        <CompanyToolsSection
          tools={tools}
          entries={vaultState?.entries ?? []}
          bots={bots}
          departments={departments}
          canAdd={isStronglyEncrypted}
          onEditEntry={(entry) => {
            setEditingEntry(entry)
            setDialogOpen(true)
          }}
          onNewEntry={openLongForm}
          onChanged={() => load(true)}
        />
      )}

      {loading && !vaultState ? <PelagoCredentialVaultLoadingState /> : null}

      {isStronglyEncrypted && (tools.rows || tools.failed) && logins.length > 0 ? (
        <section className="flex min-w-0 flex-col gap-2.5">
          {tools.rows ? (
            <div>
              <h4 className="text-xs font-semibold text-foreground">
                {t('pelago.companyTool.logins.title', 'Logins that are only stored')}
              </h4>
              <p className="text-2xs text-muted-foreground">
                {t(
                  'pelago.companyTool.logins.desc',
                  'Employees cannot use these for anything; they are kept for you.'
                )}
              </p>
            </div>
          ) : null}
          <PelagoCredentialVaultFilterBar
            query={query}
            categoryFilter={categoryFilter}
            onQueryChange={setQuery}
            onCategoryChange={setCategoryFilter}
          />
          {filteredEntries.length === 0 ? (
            <PelagoCredentialVaultNoMatch
              onResetFilters={() => {
                setQuery('')
                setCategoryFilter('all')
              }}
            />
          ) : (
            <div className="grid grid-cols-1 gap-3 @[68rem]/team-pane:grid-cols-2">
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
        </section>
      ) : null}

      <PelagoCredentialVaultDialog
        open={dialogOpen && !isRemoteHost}
        editing={editingEntry}
        departments={departments}
        bots={bots}
        target={target}
        onClose={() => setDialogOpen(false)}
        onSaved={async () => {
          await Promise.all([load(), tools.reload()])
        }}
      />
    </div>
  )
}
