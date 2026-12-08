// Multi-Model FinOps & Budget Guardrail card container embedded inside PelagoOrgPanel.
import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Coins, Loader2, RefreshCw, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import {
  clearPelagoModelFinopsLedger,
  fetchPelagoModelFinopsSummary
} from '@/components/settings/bots/ztc-shared/pelago-model-registry-client'
import { useTranslate } from '@/i18n/use-translate'
import { runWithFinally } from '@/lib/run-with-finally'
import type { Bot } from '../../../../shared/bot-types'
import type { PelagoModelFinopsSummary } from '../../../../shared/ztc-bots/pelago-model-finops-types'
import { PelagoFinopsRoiCard } from './PelagoFinopsRoiCard'
import { PelagoModelFinopsBody } from './PelagoModelFinopsCharts'
import type { PelagoOrgRpcTarget } from './pelago-org-client'

type FetchErr = { kind: 'upgrade' } | { kind: 'raw'; message: string }

function classifyErr(err: unknown): FetchErr {
  const msg = err instanceof Error ? err.message : String(err)
  return /method_not_found|unknown method/i.test(msg)
    ? { kind: 'upgrade' }
    : { kind: 'raw', message: msg }
}

export function PelagoModelFinopsCard({
  target,
  botNameById,
  bots,
  offline,
  refreshSeq = 0,
  onMutated
}: {
  target: PelagoOrgRpcTarget
  botNameById: ReadonlyMap<string, string>
  bots?: readonly Bot[]
  offline?: boolean
  refreshSeq?: number
  onMutated?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [windowDays, setWindowDays] = useState<7 | 30>(7)
  const [data, setData] = useState<PelagoModelFinopsSummary | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const [confirmClear, setConfirmClear] = useState(false)
  const [clearing, setClearing] = useState(false)
  const [errState, setErrState] = useState<FetchErr | null>(null)
  const mountedRef = useRef(true)
  const seqRef = useRef(0)
  const targetKey = target.kind === 'environment' ? `env:${target.environmentId}` : 'local'
  const targetKeyRef = useRef(targetKey)
  useEffect(() => {
    targetKeyRef.current = targetKey
  }, [targetKey])
  const [prevTargetKey, setPrevTargetKey] = useState(targetKey)
  if (prevTargetKey !== targetKey) {
    setPrevTargetKey(targetKey)
    setConfirmClear(false)
    setData(null)
    setErrState(null)
  }

  const handleClearLedger = async (): Promise<void> => {
    if (clearing || offline) {
      return
    }
    const callTargetKey = targetKey
    const callWindowDays = windowDays
    setClearing(true)
    await runWithFinally(
      async () => {
        try {
          const res = await clearPelagoModelFinopsLedger(target)
          if (!mountedRef.current || targetKeyRef.current !== callTargetKey) {
            return
          }
          setConfirmClear(false)
          toast.success(
            t('pelago.finops.clearedToast', 'Cleared {{count}} ledger record(s).', {
              count: res.deleted
            })
          )
          await fetchSummary(callWindowDays, false)
          onMutated?.()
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
    return () => {
      mountedRef.current = false
    }
  }, [])

  const fetchSummary = useCallback(
    async (days: 7 | 30, resetExisting: boolean) => {
      if (offline) {
        return
      }
      const seq = ++seqRef.current
      if (resetExisting) {
        setData(null)
      }
      setRefreshing(true)
      setErrState(null)
      await runWithFinally(
        async () => {
          try {
            const res = await fetchPelagoModelFinopsSummary({ windowDays: days }, target)
            if (mountedRef.current && seqRef.current === seq) {
              setData(res)
              setErrState(null)
            }
          } catch (err: unknown) {
            if (mountedRef.current && seqRef.current === seq) {
              setErrState(classifyErr(err))
            }
          }
        },
        () => {
          if (mountedRef.current && seqRef.current === seq) {
            setRefreshing(false)
          }
        }
      )
    },
    [offline, target]
  )

  useEffect(() => {
    const seq = ++seqRef.current
    if (offline) {
      setRefreshing(false)
      setData(null)
      setErrState(null)
      return
    }
    let canceled = false
    setRefreshing(true)
    setErrState(null)
    void fetchPelagoModelFinopsSummary({ windowDays }, target)
      .then((res) => {
        if (!canceled && mountedRef.current && seqRef.current === seq) {
          setData(res)
          setErrState(null)
          setRefreshing(false)
        }
      })
      .catch((err: unknown) => {
        if (!canceled && mountedRef.current && seqRef.current === seq) {
          setErrState(classifyErr(err))
          setRefreshing(false)
        }
      })
    return () => {
      canceled = true
    }
  }, [offline, refreshSeq, target, windowDays])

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
                      <Loader2 className="size-3 animate-spin" aria-hidden="true" />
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
              onClick={() => {
                void fetchSummary(windowDays, false)
                onMutated?.()
              }}
            >
              <RefreshCw
                className={isLoading ? 'size-3.5 animate-spin' : 'size-3.5'}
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
            <Loader2 className="size-4 animate-spin" aria-hidden="true" />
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
              onClick={() => void fetchSummary(windowDays, true)}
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
                  onClick={() => {
                    void fetchSummary(windowDays, false)
                    onMutated?.()
                  }}
                >
                  {t('ztc.shared.retry', 'Retry')}
                </Button>
              </div>
            ) : null}
            <PelagoFinopsRoiCard
              summary={data}
              target={target}
              botNameById={botNameById}
              bots={bots}
              offline={Boolean(offline)}
              onPolicyApplied={() => {
                void fetchSummary(windowDays, false)
                onMutated?.()
              }}
            />
            <PelagoModelFinopsBody data={data} botNameById={botNameById} />
          </div>
        ) : null}
      </CardContent>
    </Card>
  )
}
