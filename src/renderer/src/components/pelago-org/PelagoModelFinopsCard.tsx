// Multi-Model FinOps & Budget Guardrail card container embedded inside PelagoOrgPanel.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import {
  clearPelagoModelFinopsLedger,
  fetchPelagoModelFinopsSummary,
  fetchPelagoModelPolicy
} from '@/components/settings/bots/ztc-shared/pelago-model-registry-client'
import { useTranslate } from '@/i18n/use-translate'
import { onBotsChanged } from '@/lib/bots-changed-window-event'
import { runWithFinally } from '@/lib/run-with-finally'
import { getRuntimeTargetHostId } from '@/runtime/rpc/targets/runtime-client-target'
import type { Bot } from '../../../../shared/bot-types'
import type { PelagoDepartmentRecord } from '../../../../shared/ztc-bots/pelago-department-schema'
import type { FinopsPeriod } from '../../../../shared/ztc-bots/pelago-finops-period'
import type { PelagoModelFinopsSummary } from '../../../../shared/ztc-bots/pelago-model-finops-types'
import { PelagoFinopsRoiCard } from './PelagoFinopsRoiCard'
import { PelagoModelFinopsCardHeader } from './PelagoModelFinopsCardHeader'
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
  const [period, setPeriod] = useState<FinopsPeriod>('week')
  const [scope, setScope] = useState<'all' | 'company' | 'engineering'>('company')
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
    period: FinopsPeriod
    scope: 'all' | 'company' | 'engineering'
    refreshSeq: number
  } | null>(null)
  const envId = target.kind === 'environment' ? target.environmentId : null
  const stableTarget = useMemo<PelagoOrgRpcTarget>(
    () => (envId === null ? { kind: 'local' } : { kind: 'environment', environmentId: envId }),
    [envId]
  )
  const hostId = useMemo(() => getRuntimeTargetHostId(stableTarget), [stableTarget])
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
      days: FinopsPeriod,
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
                { period: days, scope: nextScope, includeRecentRoutes: true },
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
    (days: FinopsPeriod, nextScope: 'all' | 'company' | 'engineering') => {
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
    const callPeriod = period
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
          await triggerManualRefresh(callPeriod, callScope)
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
                    t('pelago.finops.clearFailed', 'Could not clear model usage history.')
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
      return
    }
    return onBotsChanged(
      () => {
        if (!inFlightManualFetchRef.current) {
          void fetchSummary(period, scope, false)
        }
      },
      hostId,
      { kinds: ['finops', 'settings'] }
    )
  }, [fetchSummary, hostId, offline, scope, period])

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
    lastEffectKeyRef.current = { targetKey, period, scope, refreshSeq }
    if (
      prev !== null &&
      prev.targetKey === targetKey &&
      prev.period === period &&
      prev.scope === scope &&
      prev.refreshSeq !== refreshSeq &&
      inFlightManualFetchRef.current
    ) {
      return
    }
    const startedSeq = seqRef.current + 1
    void fetchSummary(period, scope, false)
    return () => {
      if (seqRef.current === startedSeq) {
        seqRef.current += 1
      }
    }
  }, [fetchSummary, offline, refreshSeq, scope, targetKey, period])

  const isLoading = !offline && (refreshing || (!data && !errState))
  const errorText = errState
    ? errState.kind === 'upgrade'
      ? t(
          'ztc.finops.upgradeRequired',
          'This remote host needs Pelago v0.0.4 or newer to show model use.'
        )
      : errState.message
    : null

  return (
    <Card size="sm">
      <PelagoModelFinopsCardHeader
        data={data}
        scope={scope}
        period={period}
        offline={Boolean(offline)}
        isLoading={isLoading}
        confirmClear={confirmClear}
        clearing={clearing}
        onScopeChange={(itemScope) => {
          if (itemScope !== scope) {
            setConfirmClear(false)
            setData(null)
            setErrState(null)
            setScope(itemScope)
          }
        }}
        onPeriodChange={(days) => {
          if (days !== period) {
            setConfirmClear(false)
            setData(null)
            setErrState(null)
            setPeriod(days)
          }
        }}
        onConfirmClearChange={setConfirmClear}
        onClearLedger={() => void handleClearLedger()}
        onRefresh={() => void triggerManualRefresh(period, scope)}
      />

      <CardContent>
        {offline && !data ? (
          <p className="rounded-md border border-dashed border-border/80 px-3 py-5 text-center text-xs text-muted-foreground">
            {t('ztc.finops.offline', 'The host is offline. Reconnect to see model use.')}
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
              onClick={() => void fetchSummary(period, scope, true)}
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
                  onClick={() => void triggerManualRefresh(period, scope)}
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
              onPolicyApplied={() => void triggerManualRefresh(period, scope)}
            />
            <PelagoModelFinopsBody data={data} botNameById={botNameById} />
          </div>
        ) : null}
      </CardContent>
    </Card>
  )
}
