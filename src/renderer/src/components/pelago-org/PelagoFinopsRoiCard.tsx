// Compact FinOps cost-reduction & failover ROI insight cards with strict ownerOnly, fail-closed policy updates.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, ChevronDown, ChevronRight, ShieldCheck, Sparkles } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  fetchPelagoModelPolicy,
  savePelagoModelPolicy
} from '@/components/settings/bots/ztc-shared/pelago-model-registry-client'
import type { ZtcSharedRuntimeTarget } from '@/components/settings/bots/ztc-shared/ztc-shared-bot-client'
import { useTranslate } from '@/i18n/use-translate'
import { runWithFinally } from '@/lib/run-with-finally'
import { useAppStore } from '@/store/index'
import type { Bot } from '../../../../shared/bot-types'
import {
  analyzePelagoFinopsRoi,
  mergePelagoRoiPolicyPatch,
  type PelagoFinopsRoiRecommendation
} from '../../../../shared/ztc-bots/pelago-finops-roi'
import type { PelagoDepartmentRecord } from '../../../../shared/ztc-bots/pelago-department-schema'
import { ancestorDepartmentsOf } from '../../../../shared/ztc-bots/pelago-department-tree'
import { resolveEffectiveModelPolicy } from '../../../../shared/ztc-bots/pelago-model-policy-resolution'
import type { PelagoModelFinopsSummary } from '../../../../shared/ztc-bots/pelago-model-finops-types'
import type { PelagoRoutableTier } from '../../../../shared/ztc-bots/pelago-model-registry-schema'
import { normalizeBotOrg } from '../../../../shared/ztc-bots/pelago-org-tree'
import { PelagoFinopsRoiApplyDialog, type PelagoRoiApplyMode } from './PelagoFinopsRoiDialog'
import { isPelagoModelPolicy, type PelagoModelPolicy } from './pelago-roi-policy-guard'
import { formatFinopsUsd } from './use-pelago-finops-preview'

/** Resolves each bot's effective 3-layer (Company -> Department -> Bot) `maxTier` for FinOps ROI suppression. */
export function buildEffectiveFinopsMaxTierByBot(
  bots: readonly Bot[] | undefined,
  companyPolicy: PelagoModelPolicy | null | undefined,
  departments: readonly PelagoDepartmentRecord[] | undefined,
  appliedBotIds: readonly string[] = []
): Map<string, PelagoRoutableTier | undefined> {
  const map = new Map<string, PelagoRoutableTier | undefined>()
  const deptList = departments ?? []
  if (bots) {
    for (const bot of bots) {
      const org = normalizeBotOrg(bot)
      const deptId = org.departmentId ?? deptList.find((d) => d.headBotId === bot.id)?.deptId ?? null
      const departmentChain = deptId
        ? [
            ...ancestorDepartmentsOf(deptList, deptId)
              .toReversed()
              .map((d) => d.modelPolicy),
            deptList.find((d) => d.deptId === deptId)?.modelPolicy
          ]
        : []
      const effective = resolveEffectiveModelPolicy({
        company: companyPolicy,
        departmentChain,
        bot: bot.modelPolicy
      })
      map.set(bot.id, effective.maxTier)
    }
  }
  for (const botId of appliedBotIds) {
    if (map.get(botId) !== 'economy') {
      map.set(botId, 'balanced')
    }
  }
  return map
}

type FrontierRec = Extract<PelagoFinopsRoiRecommendation, { kind: 'frontier_overload' }>
type PendingApply = { rec: FrontierRec; employeeName: string; targetKey: string }

function targetKeyFor(target: ZtcSharedRuntimeTarget): string {
  return target.kind === 'environment' ? `env:${target.environmentId}` : 'local'
}

export function PelagoFinopsRoiCard({
  summary,
  target,
  botNameById,
  bots,
  companyPolicy,
  departments,
  offline = false,
  collapsible = false,
  onPolicyApplied
}: {
  summary: PelagoModelFinopsSummary
  target: ZtcSharedRuntimeTarget
  botNameById: ReadonlyMap<string, string>
  bots?: readonly Bot[]
  companyPolicy?: PelagoModelPolicy | null
  departments?: readonly PelagoDepartmentRecord[]
  offline?: boolean
  collapsible?: boolean
  onPolicyApplied?: () => void
}): React.JSX.Element | null {
  const t = useTranslate()
  const targetKey = targetKeyFor(target)
  const [expanded, setExpanded] = useState(!collapsible)
  const [pending, setPending] = useState<PendingApply | null>(null)
  const [applyMode, setApplyMode] = useState<PelagoRoiApplyMode>('cap_balanced')
  const [applying, setApplying] = useState(false)
  const [appliedBotIds, setAppliedBotIds] = useState<readonly string[]>([])
  const [prevTargetKey, setPrevTargetKey] = useState(targetKey)
  if (prevTargetKey !== targetKey) {
    setPrevTargetKey(targetKey)
    setPending(null)
    setApplyMode('cap_balanced')
    setAppliedBotIds([])
  }

  const mountedRef = useRef(true)
  const targetKeyRef = useRef(targetKey)
  useLayoutEffect(() => {
    targetKeyRef.current = targetKey
  }, [targetKey])
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const effectiveMaxTierByBot = useMemo(
    () => buildEffectiveFinopsMaxTierByBot(bots, companyPolicy, departments, appliedBotIds),
    [appliedBotIds, bots, companyPolicy, departments]
  )

  const report = useMemo(
    () => analyzePelagoFinopsRoi(summary, effectiveMaxTierByBot, companyPolicy?.maxTier),
    [companyPolicy?.maxTier, effectiveMaxTierByBot, summary]
  )

  const hasVisibleContent = report.legacyHostMissingBreakdown || report.recommendations.length > 0
  if (!hasVisibleContent && pending === null) {
    return null
  }

  const handleConfirmApply = async () => {
    if (!pending || applying || offline || pending.targetKey !== targetKey) {
      return
    }
    const { rec, employeeName, targetKey: callTargetKey } = pending
    const runTarget = target
    const nextMaxTier = applyMode === 'cap_economy' ? ('economy' as const) : ('balanced' as const)
    const patch = { routingMode: 'policy' as const, maxTier: nextMaxTier }
    setApplying(true)
    await runWithFinally(
      async () => {
        try {
          const existingRes = await fetchPelagoModelPolicy(
            { scope: 'bot', botId: rec.botId },
            runTarget
          )
          // Fail closed: never wipe an unknown/newer-host non-null policy object.
          if (
            existingRes.policy !== null &&
            existingRes.policy !== undefined &&
            !isPelagoModelPolicy(existingRes.policy)
          ) {
            if (mountedRef.current && targetKeyRef.current === callTargetKey) {
              toast.error(
                t(
                  'pelago.finops.roi.unrecognizedPolicy',
                  'Cannot update automatically: policy contains fields from a newer host version.'
                )
              )
            }
            return
          }
          const existing =
            existingRes.policy === null || existingRes.policy === undefined
              ? null
              : existingRes.policy
          const merged = mergePelagoRoiPolicyPatch(existing, patch)
          if (!merged) {
            if (mountedRef.current && targetKeyRef.current === callTargetKey) {
              setPending(null)
              setAppliedBotIds((prev) => (prev.includes(rec.botId) ? prev : [...prev, rec.botId]))
              toast.info(
                t(
                  'pelago.finops.roi.alreadyStricter',
                  '{{name}} already has a stricter tier cap ({{tier}}). No changes made.',
                  { name: employeeName, tier: existing?.maxTier ?? 'economy' }
                )
              )
            }
            return
          }
          await savePelagoModelPolicy({ scope: 'bot', botId: rec.botId, policy: merged }, runTarget)
          if (mountedRef.current && targetKeyRef.current === callTargetKey) {
            setPending(null)
            setAppliedBotIds((prev) => (prev.includes(rec.botId) ? prev : [...prev, rec.botId]))
            toast.success(
              t('pelago.finops.roi.appliedToast', 'Updated routing policy for {{name}}.', {
                name: employeeName
              })
            )
            onPolicyApplied?.()
          }
        } catch (err) {
          if (mountedRef.current && targetKeyRef.current === callTargetKey) {
            toast.error(
              err instanceof Error
                ? err.message
                : t('pelago.finops.roi.applyFailed', 'Failed to apply routing recommendation.')
            )
          }
        }
      },
      () => {
        if (mountedRef.current) {
          setApplying(false)
        }
      }
    )
  }

  const openAccountsSettings = () => {
    const store = useAppStore.getState()
    store.openSettingsTarget({ pane: 'accounts', repoId: null, hostScope: target })
    store.openSettingsPage()
  }

  return (
    <>
      {hasVisibleContent ? (
        <div
          data-pelago-finops-roi=""
          className="rounded-lg border border-border bg-muted/25 px-3 py-2"
        >
          {collapsible ? (
            <button
              type="button"
              aria-expanded={expanded}
              onClick={() => setExpanded((prev) => !prev)}
              className="flex w-full items-center justify-between gap-2 text-left text-xs font-medium text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              <span className="inline-flex items-center gap-1.5">
                <Sparkles className="size-3.5 shrink-0 text-primary" aria-hidden />
                <span>{t('pelago.finops.roi.title', 'Cost & Routing ROI Insights')}</span>
                {report.recommendations.length > 0 ? (
                  <Badge variant="secondary">{report.recommendations.length}</Badge>
                ) : null}
              </span>
              {expanded ? (
                <ChevronDown className="size-3.5 text-muted-foreground" aria-hidden />
              ) : (
                <ChevronRight className="size-3.5 text-muted-foreground" aria-hidden />
              )}
            </button>
          ) : (
            <div className="flex items-center justify-between gap-2 text-xs font-medium text-foreground">
              <span className="inline-flex items-center gap-1.5">
                <Sparkles className="size-3.5 shrink-0 text-primary" aria-hidden />
                <span>{t('pelago.finops.roi.title', 'Cost & Routing ROI Insights')}</span>
              </span>
              {report.recommendations.length > 0 ? (
                <Badge variant="secondary">{report.recommendations.length}</Badge>
              ) : null}
            </div>
          )}

          {expanded ? (
            <div className="space-y-2 pt-2">
              {report.legacyHostMissingBreakdown ? (
                <p className="rounded-md border border-dashed border-border px-2.5 py-2 text-2xs text-muted-foreground">
                  {t(
                    'pelago.finops.roi.legacyHostHint',
                    'Upgrade this remote host to Pelago v0.0.9 or newer to inspect per-employee tier ROI recommendations.'
                  )}
                </p>
              ) : null}
              {report.recommendations.length > 0 ? (
                <div
                  className={
                    report.recommendations.length > 1
                      ? 'grid grid-cols-1 gap-2 @[64rem]/team-pane:grid-cols-2'
                      : 'space-y-2'
                  }
                >
                  {report.recommendations.map((rec) => {
                    const name = botNameById.get(rec.botId) ?? rec.botId
                    if (rec.kind === 'frontier_overload') {
                      return (
                        <div
                          key={`frontier:${rec.botId}`}
                          className="flex flex-col gap-2 rounded-lg border border-border bg-background/80 p-2.5"
                        >
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="min-w-0 flex-1 space-y-0.5">
                              <div className="flex flex-wrap items-center gap-1.5 text-xs font-medium text-foreground">
                                <span className="truncate">{name}</span>
                                <Badge variant="warning">
                                  <span className="text-3xs tabular-nums">
                                    {t('pelago.finops.roi.frontierBadge', '{{pct}}% Frontier', {
                                      pct: rec.frontierSharePct
                                    })}
                                  </span>
                                </Badge>
                              </div>
                              <p className="text-2xs text-muted-foreground">
                                {t(
                                  'pelago.finops.roi.frontierDesc',
                                  '{{frontier}} of {{total}} calls in {{days}}d ran on Frontier. Capping routed turns at Balanced helps contain routine spend.',
                                  {
                                    frontier: rec.frontierCalls,
                                    total: rec.totalCalls,
                                    days: report.windowDays
                                  }
                                )}
                              </p>
                            </div>
                            <Button
                              type="button"
                              size="xs"
                              variant="outline"
                              disabled={offline}
                              onClick={() => {
                                setApplyMode('cap_balanced')
                                setPending({ rec, employeeName: name, targetKey })
                              }}
                            >
                              <ShieldCheck className="size-3" aria-hidden />
                              <span>{t('pelago.finops.roi.applyBtn', 'Apply (Owner)')}</span>
                            </Button>
                          </div>
                          {rec.frontierMeasuredUsd > 0 ||
                          rec.frontierEstimatedUsd > 0 ||
                          rec.frontierQuotaUnits > 0 ? (
                            <div className="flex flex-wrap items-center gap-1.5 text-3xs text-muted-foreground tabular-nums">
                              {rec.frontierMeasuredUsd > 0 ? (
                                <Badge variant="outline">
                                  <span>
                                    {t('pelago.finops.roi.basisMeasured', 'Measured: {{value}}', {
                                      value: formatFinopsUsd(rec.frontierMeasuredUsd)
                                    })}
                                  </span>
                                </Badge>
                              ) : null}
                              {rec.frontierEstimatedUsd > 0 ? (
                                <Badge variant="outline">
                                  <span>
                                    {t('pelago.finops.roi.basisEstimated', 'Estimated: {{value}}', {
                                      value: formatFinopsUsd(rec.frontierEstimatedUsd)
                                    })}
                                  </span>
                                </Badge>
                              ) : null}
                              {rec.frontierQuotaUnits > 0 ? (
                                <Badge variant="outline">
                                  <span>
                                    {t('pelago.finops.roi.basisQuota', 'Quota: {{value}}u', {
                                      value: rec.frontierQuotaUnits
                                    })}
                                  </span>
                                </Badge>
                              ) : null}
                            </div>
                          ) : null}
                        </div>
                      )
                    }
                    return (
                      <div
                        key={`failover:${rec.botId}`}
                        className="flex flex-wrap items-start justify-between gap-2 rounded-lg border border-border bg-background/80 p-2.5"
                      >
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-1.5 text-xs font-medium text-foreground">
                            <AlertTriangle className="size-3.5 shrink-0 text-ztc-chart-3" aria-hidden />
                            <span className="truncate">{name}</span>
                            <Badge variant="secondary">
                              <span className="text-3xs tabular-nums">
                                {t('pelago.finops.roi.failoverBadge', '{{pct}}% failover', {
                                  pct: rec.failoverRatePct
                                })}
                              </span>
                            </Badge>
                          </div>
                          <p className="text-2xs text-muted-foreground">
                            {t(
                              'pelago.finops.roi.failoverDesc',
                              '{{failovers}} of {{total}} calls failed over in {{days}}d. Check rate-limited provider accounts or reorder fallback chains.',
                              {
                                failovers: rec.failoverCalls,
                                total: rec.totalCalls,
                                days: report.windowDays
                              }
                            )}
                          </p>
                        </div>
                        <Button type="button" size="xs" variant="ghost" onClick={openAccountsSettings}>
                          <span>{t('pelago.finops.roi.checkAccounts', 'Accounts')}</span>
                        </Button>
                      </div>
                    )
                  })}
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}

      <PelagoFinopsRoiApplyDialog
        open={pending !== null}
        employeeName={pending?.employeeName ?? ''}
        applyMode={applyMode}
        applying={applying}
        onApplyModeChange={setApplyMode}
        onClose={() => setPending(null)}
        onConfirm={() => void handleConfirmApply()}
      />
    </>
  )
}
