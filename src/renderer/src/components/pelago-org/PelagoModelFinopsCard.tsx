// Multi-Model FinOps & Budget Guardrail card container embedded inside PelagoOrgPanel.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Coins, Loader2, RefreshCw, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import {
  clearPelagoModelFinopsLedger,
  fetchPelagoModelFinopsSummary,
  fetchPelagoModelPolicy
} from '@/components/settings/bots/ztc-shared/pelago-model-registry-client'
import { useTranslate } from '@/i18n/use-translate'
import { runWithFinally } from '@/lib/run-with-finally'
import type { Bot } from '../../../../shared/bot-types'
import type { PelagoDepartmentRecord } from '../../../../shared/ztc-bots/pelago-department-schema'
import type { PelagoModelFinopsSummary } from '../../../../shared/ztc-bots/pelago-model-finops-types'
import { PelagoFinopsRoiCard } from './PelagoFinopsRoiCard'
import { PelagoModelFinopsBody } from './PelagoModelFinopsCharts'
import { fetchPelagoOrgState, type PelagoOrgRpcTarget } from './pelago-org-client'
import { isPelagoModelPolicy, type PelagoModelPolicy } from './pelago-roi-policy-guard'

type FetchErr = { kind: 'upgrade' } | { kind: 'raw'; message: string }

function classifyErr(err: unknown): FetchErr {
  const msg = err instanceof Error ? err.message : String(err)
  return /method_not_found|unknown method/i.test(msg) ? { kind: 'upgrade' } : { kind: 'raw', message: msg }
}

async function loadFinopsPolicyContext(target: PelagoOrgRpcTarget, needPolicy: boolean, needDepts: boolean) {
  const [policyRes, orgRes] = await Promise.all([
    needPolicy ? fetchPelagoModelPolicy({ scope: 'company' }, target).catch(() => null) : null,
    needDepts ? fetchPelagoOrgState(target).catch(() => null) : null
  ])
  return {
    companyPolicy: policyRes?.policy && isPelagoModelPolicy(policyRes.policy) ? policyRes.policy : null,
    departments: orgRes?.departments ?? []
  }
}

export function PelagoModelFinopsCard({
  target,
  botNameById,
  bots,
  companyPolicy: propCompanyPolicy,
  departments: propDepartments,
  offline,
  refreshSeq = 0,
  onMutated
}: {
  target: PelagoOrgRpcTarget
  botNameById: ReadonlyMap<string, string>
  bots?: readonly Bot[]
  companyPolicy?: PelagoModelPolicy | null
  departments?: readonly PelagoDepartmentRecord[]
  offline?: boolean
  refreshSeq?: number
  onMutated?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [windowDays, setWindowDays] = useState<7 | 30>(7)
  const [scope, setScope] = useState<'all' | 'company' | 'engineering'>('all')
  const [data, setData] = useState<PelagoModelFinopsSummary | null>(null)
  const [loadedCtx, setLoadedCtx] = useState<{ companyPolicy: PelagoModelPolicy | null; departments: readonly PelagoDepartmentRecord[] }>({
    companyPolicy: null,
    departments: []
  })
  const [refreshing, setRefreshing] = useState(false)
  const [confirmClear, setConfirmClear] = useState(false)
  const [clearing, setClearing] = useState(false)
  const [errState, setErrState] = useState<FetchErr | null>(null)
  const mountedRef = useRef(true)
  const seqRef = useRef(0)
  const inFlightManualFetchRef = useRef(false)
  const lastEffectKeyRef = useRef<{
    targetKey: string
    windowDays: 7 | 30
    scope: 'all' | 'company' | 'engineering'
    refreshSeq: number
  } | null>(null)
  const envId = target.kind === 'environment' ? target.environmentId : null
  const stableTarget = useMemo<PelagoOrgRpcTarget>(
    () => (envId === null ? { kind: 'local' } : { kind: 'environment', environmentId: envId }),
    [envId]
  )
  const needCompanyPolicy = propCompanyPolicy === undefined
  const needDepartments = propDepartments === undefined
  const targetKey = envId === null ? 'local' : `env:${envId}`
  const targetKeyRef = useRef(targetKey)
  useEffect(() => { targetKeyRef.current = targetKey }, [targetKey])
  const [prevTargetKey, setPrevTargetKey] = useState(targetKey)
  if (prevTargetKey !== targetKey) {
    setPrevTargetKey(targetKey)
    setConfirmClear(false)
    setData(null)
    setLoadedCtx({ companyPolicy: null, departments: [] })
    setErrState(null)
  }

  const fetchSummary = useCallback(
    async (
      days: 7 | 30,
      nextScope: 'all' | 'company' | 'engineering',
      resetExisting: boolean,
      isManual = false
    ) => {
      if (offline) {
        return
      }
      const seq = ++seqRef.current
      if (isManual) {
        inFlightManualFetchRef.current = true
      }
      if (resetExisting) {
        setData(null)
      }
      setRefreshing(true)
      setErrState(null)
      await runWithFinally(
        async () => {
          try {
            const [summary, ctx] = await Promise.all([
              fetchPelagoModelFinopsSummary(
                { windowDays: days, scope: nextScope, includeRecentRoutes: true },
                stableTarget
              ),
              loadFinopsPolicyContext(stableTarget, needCompanyPolicy, needDepartments)
            ])
            if (mountedRef.current && seqRef.current === seq) {
              setData(summary)
              setLoadedCtx(ctx)
              setErrState(null)
            }
          } catch (err: unknown) {
            if (mountedRef.current && seqRef.current === seq) {
              setErrState(classifyErr(err))
            }
          }
        },
        () => {
          if (seqRef.current === seq) {
            inFlightManualFetchRef.current = false
            if (mountedRef.current) {
              setRefreshing(false)
            }
          }
        }
      )
    },
    [needCompanyPolicy, needDepartments, offline, stableTarget]
  )

  const triggerManualRefresh = useCallback(
    (days: 7 | 30, nextScope: 'all' | 'company' | 'engineering') => {
      const pending = fetchSummary(days, nextScope, false, true)
      onMutated?.()
      return pending
    },
    [fetchSummary, onMutated]
  )

  const handleClearLedger = async (): Promise<void> => {
    if (clearing || offline) {
      return
    }
    const callTargetKey = targetKey
    const callWindowDays = windowDays
    const callScope = scope
    setClearing(true)
    await runWithFinally(
      async () => {
        try {
          const res = await clearPelagoModelFinopsLedger(stableTarget)
          if (!mountedRef.current || targetKeyRef.current !== callTargetKey) {
            return
          }
          setConfirmClear(false)
          toast.success(
            t('pelago.finops.clearedToast', 'Cleared {{count}} ledger record(s).', {
              count: res.deleted
            })
          )
          await triggerManualRefresh(callWindowDays, callScope)
        } catch (err: unknown) {
          if (mountedRef.current && targetKeyRef.current === callTargetKey) {
            setConfirmClear(false)
            const classified = classifyErr(err)
            toast.error(
              classified.kind === 'upgrade'
                ? t(
                    'pelago.finops.clearUpgradeRequired',
                    'This remote host needs Pelago v0.0.6 or newer to clear the model ledger.'
                  )
                : classified.message ||
                    t('pelago.finops.clearFailed', 'Failed to clear model ledger.')
            )
          }
        }
      },
      () => {
        if (mountedRef.current) {
          setClearing(false)
        }
      }
    )
  }

  useEffect(() => {
    mountedRef.current = true
    return () => { mountedRef.current = false }
  }, [])

  useEffect(() => {
    if (offline) {
      seqRef.current += 1
      inFlightManualFetchRef.current = false
      lastEffectKeyRef.current = null
      setRefreshing(false)
      setData(null)
      setErrState(null)
      return
    }
    const prev = lastEffectKeyRef.current
    lastEffectKeyRef.current = { targetKey, windowDays, scope, refreshSeq }
    if (
      prev !== null &&
      prev.targetKey === targetKey &&
      prev.windowDays === windowDays &&
      prev.scope === scope &&
      prev.refreshSeq !== refreshSeq &&
      inFlightManualFetchRef.current
    ) {
      return
    }
    const startedSeq = seqRef.current + 1
    void fetchSummary(windowDays, scope, false)
    return () => {
      if (seqRef.current === startedSeq) {
        seqRef.current += 1
      }
    }
  }, [fetchSummary, offline, refreshSeq, scope, targetKey, windowDays])

  const isLoading = !offline && (refreshing || (!data && !errState))
  const errorText = errState
    ? errState.kind === 'upgrade'
      ? t(
          'ztc.finops.upgradeRequired',
          'This remote host needs Pelago v0.0.4 or newer to view model FinOps.'
        )
      : errState.message
    : null

  return (
    <Card size="sm">
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="space-y-0.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <Coins className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              <CardTitle>{t('ztc.finops.title', 'Multi-Model Cost & Routing FinOps')}</CardTitle>
              {data && data.failoverCalls > 0 ? (
                <Badge variant="outline">
                  <span className="tabular-nums text-3xs">
                    {t('ztc.finops.failoversBadge', '{{count}} failovers', {
                      count: data.failoverCalls
                    })}
                  </span>
                </Badge>
              ) : null}
              {data && (data.escalationCalls ?? 0) > 0 ? (
                <Badge variant="secondary">
                  <span className="tabular-nums text-3xs">
                    {t('pelago.finops.escalationsBadge', '{{count}} escalated', {
                      count: data.escalationCalls ?? 0
                    })}
                  </span>
                </Badge>
              ) : null}
            </div>
            <CardDescription>
              {t(
                'ztc.finops.desc',
                'Calls, tokens, subscription quota weight, and estimated savings vs running all tasks on Frontier.'
              )}
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <div
              role="group"
              aria-label={t('pelago.finops.scope.aria', 'Usage scope')}
              className="inline-flex rounded-md border border-border bg-background p-0.5"
            >
              {(['all', 'company', 'engineering'] as const).map((itemScope) => (
                <button
                  key={itemScope}
                  type="button"
                  data-pelago-finops-scope={itemScope}
                  disabled={clearing || Boolean(offline)}
                  aria-pressed={scope === itemScope}
                  onClick={() => {
                    if (itemScope !== scope) {
                      setConfirmClear(false)
                      setData(null)
                      setErrState(null)
                      setScope(itemScope)
                    }
                  }}
                  className={
                    scope === itemScope
                      ? 'rounded-sm bg-accent px-2 py-0.5 text-3xs font-medium text-accent-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring'
                      : 'rounded-sm px-2 py-0.5 text-3xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring'
                  }
                >
                  {itemScope === 'all'
                    ? t('pelago.finops.scope.all', 'All')
                    : itemScope === 'company'
                      ? t('pelago.finops.scope.company', 'Company')
                      : t('pelago.finops.scope.engineeringShort', 'Engineering')}
                </button>
              ))}
            </div>
            <div
              role="group"
              aria-label={t('ztc.finops.windowAria', 'Time window')}
              className="inline-flex rounded-md border border-border bg-background p-0.5"
            >
              {([7, 30] as const).map((days) => (
                <button
                  key={days}
                  type="button"
                  disabled={clearing || Boolean(offline)}
                  aria-pressed={windowDays === days}
                  onClick={() => {
                    if (days !== windowDays) {
                      setConfirmClear(false)
                      setData(null)
                      setErrState(null)
                      setWindowDays(days)
                    }
                  }}
                  className={
                    windowDays === days
                      ? 'rounded-sm bg-accent px-2 py-0.5 text-3xs font-medium text-accent-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring'
                      : 'rounded-sm px-2 py-0.5 text-3xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring'
                  }
                >
                  {days === 7 ? t('ztc.finops.days7', '7d') : t('ztc.finops.days30', '30d')}
                </button>
              ))}
            </div>
            {data && data.totalCalls > 0 ? (
              confirmClear ? (
                <div className="flex items-center gap-1">
                  <Button
                    type="button"
                    size="xs"
                    variant="destructive"
                    disabled={clearing || Boolean(offline)}
                    onClick={() => void handleClearLedger()}
                  >
                    {clearing ? (
                      <Loader2 className="size-3 animate-spin motion-reduce:animate-none" aria-hidden="true" />
                    ) : null}
                    <span>{t('pelago.finops.confirmClear', 'Confirm clear')}</span>
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    disabled={clearing}
                    onClick={() => setConfirmClear(false)}
                  >
                    <span>{t('pelago.common.cancel', 'Cancel')}</span>
                  </Button>
                </div>
              ) : (
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  disabled={isLoading || clearing || Boolean(offline)}
                  onClick={() => setConfirmClear(true)}
                >
                  <Trash2 className="size-3" aria-hidden="true" />
                  <span>{t('pelago.finops.clearBtn', 'Clear ledger')}</span>
                </Button>
              )
            ) : null}
            <Button
              type="button"
              size="icon-xs"
              variant="ghost"
              disabled={isLoading || Boolean(offline)}
              aria-label={t('ztc.finops.refreshAria', 'Refresh FinOps summary')}
              onClick={() => void triggerManualRefresh(windowDays, scope)}
            >
              <RefreshCw
                className={
                  isLoading ? 'size-3.5 animate-spin motion-reduce:animate-none' : 'size-3.5'
                }
                aria-hidden="true"
              />
            </Button>
          </div>
        </div>
      </CardHeader>

      <CardContent>
        {offline && !data ? (
          <p className="rounded-md border border-dashed border-border/80 px-3 py-5 text-center text-xs text-muted-foreground">
            {t('ztc.finops.offline', 'Host is offline. Reconnect to view model FinOps metrics.')}
          </p>
        ) : isLoading && !data ? (
          <div className="flex items-center gap-2 py-6 text-xs text-muted-foreground">
            <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />
            <span>{t('ztc.finops.loading', 'Loading model usage metrics…')}</span>
          </div>
        ) : errorText && !data ? (
          <div
            role="alert"
            className="flex items-center justify-between gap-2 rounded-lg border border-destructive/35 bg-destructive/8 px-3 py-2 text-xs text-[color-mix(in_srgb,var(--destructive)_82%,var(--foreground))]"
          >
            <span>{errorText}</span>
            <Button
              type="button"
              size="xs"
              variant="outline"
              disabled={Boolean(offline)}
              onClick={() => void fetchSummary(windowDays, scope, true)}
            >
              {t('ztc.shared.retry', 'Retry')}
            </Button>
          </div>
        ) : data ? (
          <div className="space-y-3">
            {errorText ? (
              <div
                role="alert"
                className="flex items-center justify-between gap-2 rounded-md border border-destructive/35 bg-destructive/8 px-2.5 py-1.5 text-2xs text-[color-mix(in_srgb,var(--destructive)_82%,var(--foreground))]"
              >
                <span>{errorText}</span>
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  disabled={Boolean(offline)}
                  onClick={() => void triggerManualRefresh(windowDays, scope)}
                >
                  {t('ztc.shared.retry', 'Retry')}
                </Button>
              </div>
            ) : null}
            <PelagoFinopsRoiCard
              summary={data}
              target={stableTarget}
              botNameById={botNameById}
              bots={bots}
              companyPolicy={propCompanyPolicy !== undefined ? propCompanyPolicy : loadedCtx.companyPolicy}
              departments={propDepartments !== undefined ? propDepartments : loadedCtx.departments}
              offline={Boolean(offline)}
              onPolicyApplied={() => void triggerManualRefresh(windowDays, scope)}
            />
            <PelagoModelFinopsBody data={data} botNameById={botNameById} />
          </div>
        ) : null}
      </CardContent>
    </Card>
  )
}
