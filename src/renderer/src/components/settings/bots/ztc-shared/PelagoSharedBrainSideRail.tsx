// Right-hand real-data knowledge OS summary rail for Pelago Shared Brain (inheritance, 3-tier routing, 7d ledger).
import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowRight, Coins, Layers, SlidersHorizontal } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import {
  computeFinopsTierShares,
  computeNormalizedBarWidths,
  FINOPS_TIER_FILL,
  formatFinopsUsd,
  usePelagoFinopsPreview
} from '@/components/pelago-org/use-pelago-finops-preview'
import { useTranslate } from '@/i18n/use-translate'
import { ownBotHost } from '@/lib/bot-hosts'
import { runWithFinally } from '@/lib/run-with-finally'
import { tuiAgentDisplayName } from '../../../../../../shared/agent-launch/catalog/tui-agent-display-names'
import type { Bot } from '../../../../../../shared/bot-types'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../../shared/execution-host/execution-host'
import type { PelagoRoutableTier } from '../../../../../../shared/ztc-bots/pelago-model-registry-schema'
import {
  ztcBotSharedMemoryEnabled,
  ztcBotSharedSkillsEnabled,
  ztcBotSharedSoulEnabled
} from '../../../../../../shared/ztc-bots/ztc-shared-bot-contract'
import type { ZtcSharedBotDefaults } from '../../../../../../shared/ztc-bots/ztc-shared-defaults-schema'
import {
  fetchPelagoModelCatalog,
  type PelagoModelCatalogSnapshot
} from './pelago-model-registry-client'
import { saveZtcSharedDefaults, type ZtcSharedRuntimeTarget } from './ztc-shared-bot-client'

const TIERS: readonly PelagoRoutableTier[] = ['economy', 'balanced', 'frontier']
const EMPTY_BOTS: readonly Bot[] = []

type InheritanceKey =
  | 'defaultInheritSharedSoul'
  | 'defaultInheritSharedMemory'
  | 'defaultInheritSharedSkills'

export function PelagoSharedBrainSideRail({
  hostId = LOCAL_EXECUTION_HOST_ID,
  target,
  bots = EMPTY_BOTS,
  defaults,
  sharedSkillCount,
  factCount,
  topicCount,
  offline = false,
  refreshSeq = 0,
  onDefaultsUpdated,
  onOpenModels
}: {
  hostId?: string
  target?: ZtcSharedRuntimeTarget
  bots?: readonly Bot[]
  defaults: ZtcSharedBotDefaults
  sharedSkillCount: number
  factCount: number
  topicCount: number
  offline?: boolean
  refreshSeq?: number
  onDefaultsUpdated: (next: ZtcSharedBotDefaults) => void
  onOpenModels: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [savingToken, setSavingToken] = useState<string | null>(null)
  const [catalogState, setCatalogState] = useState<{
    data: PelagoModelCatalogSnapshot | null
    error: boolean
  }>({ data: null, error: false })
  const mountedRef = useRef(true)
  const seqRef = useRef(0)
  const targetEnvId = target && target.kind === 'environment' ? target.environmentId : null
  const targetKey = targetEnvId ? `env:${targetEnvId}` : 'local'
  const hasTarget = target !== undefined
  const stableTarget = useMemo<ZtcSharedRuntimeTarget | undefined>(
    () =>
      targetEnvId
        ? { kind: 'environment', environmentId: targetEnvId }
        : hasTarget
          ? ownBotHost().target
          : undefined,
    [hasTarget, targetEnvId]
  )
  const targetKeyRef = useRef(targetKey)
  useEffect(() => {
    targetKeyRef.current = targetKey
  }, [targetKey])
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  useEffect(() => {
    const seq = ++seqRef.current
    if (offline) {
      setCatalogState({ data: null, error: false })
      return
    }
    let canceled = false
    void fetchPelagoModelCatalog({}, stableTarget)
      .then((snap) => {
        if (!canceled && mountedRef.current && seqRef.current === seq) {
          setCatalogState({ data: snap, error: false })
        }
      })
      .catch(() => {
        if (!canceled && mountedRef.current && seqRef.current === seq) {
          setCatalogState({ data: null, error: true })
        }
      })
    return () => {
      canceled = true
    }
  }, [offline, refreshSeq, stableTarget])

  const finopsTarget = useMemo(
    () =>
      targetEnvId
        ? { kind: 'environment' as const, environmentId: targetEnvId }
        : { kind: 'local' as const },
    [targetEnvId]
  )
  const {
    data: finops,
    loading: finopsLoading,
    error: finopsError
  } = usePelagoFinopsPreview({
    hostId,
    target: finopsTarget,
    offline,
    refreshSeq,
    windowDays: 7
  })

  const tierShares = useMemo(() => (finops ? computeFinopsTierShares(finops) : []), [finops])
  const barSegments = useMemo(() => computeNormalizedBarWidths(tierShares), [tierShares])
  const totalSpend = finops ? finops.measuredCostUsd + finops.estimatedCostUsd : 0
  const isQuotaOnly =
    finops !== null && finops.totalCalls > 0 && totalSpend === 0 && finops.totalQuotaUnits > 0
  const savingsPct =
    finops && Number.isFinite(finops.estimatedSavingsPercent) && finops.estimatedSavingsPercent > 0
      ? Math.round(finops.estimatedSavingsPercent)
      : 0

  const activeBots = useMemo(() => bots.filter((b) => !b.paused), [bots])
  const botTotal = activeBots.length
  const soulInherited = activeBots.filter((b) => ztcBotSharedSoulEnabled(b)).length
  const memInherited = activeBots.filter((b) => ztcBotSharedMemoryEnabled(b)).length
  const skillInherited = activeBots.filter((b) => ztcBotSharedSkillsEnabled(b)).length
  const catalog = catalogState.data

  const displayNameByModel = useMemo(() => {
    const map = new Map<string, string>()
    if (!catalog) {
      return map
    }
    for (const entry of catalog.entries) {
      map.set(`${entry.agent}:${entry.modelId}`, entry.displayName)
    }
    return map
  }, [catalog])

  const isSavingThisHost = savingToken !== null && savingToken.startsWith(`${targetKey}:`)

  const toggleDefault = async (key: InheritanceKey, checked: boolean) => {
    const callTarget = targetKey
    const token = `${callTarget}:${key}`
    setSavingToken(token)
    await runWithFinally(
      async () => {
        try {
          // Sparse patch avoids clobbering concurrent edits in Defaults tab or defaults.json.
          const saved = await saveZtcSharedDefaults({ [key]: checked }, stableTarget)
          if (mountedRef.current && targetKeyRef.current === callTarget) {
            onDefaultsUpdated(saved.defaults)
            toast.success(t('ztc.shared.defaults.saved', 'Shared bot defaults saved'))
          }
        } catch (err: unknown) {
          if (mountedRef.current && targetKeyRef.current === callTarget) {
            toast.error(
              err instanceof Error
                ? err.message
                : t('ztc.shared.defaults.saveFailed', 'Could not save defaults')
            )
          }
        }
      },
      () => {
        if (mountedRef.current && targetKeyRef.current === callTarget) {
          setSavingToken((cur) => (cur === token ? null : cur))
        }
      }
    )
  }

  const tierLabel = (tier: PelagoRoutableTier): string =>
    tier === 'economy'
      ? t('ztc.modelRegistry.tier.economy', 'Economy')
      : tier === 'frontier'
        ? t('ztc.modelRegistry.tier.frontier', 'Frontier')
        : t('ztc.modelRegistry.tier.balanced', 'Balanced')

  const tierSummary = (tier: PelagoRoutableTier): string => {
    if (offline) {
      return t('pelago.shared.rail.offline', 'Offline')
    }
    if (catalogState.error) {
      return t('pelago.shared.rail.unavailable', 'Unavailable')
    }
    if (!catalog) {
      return '…'
    }
    const chain = catalog.companyPolicy?.tierChains?.[tier]
    if (chain && chain.length > 0) {
      const names = chain.slice(0, 2).map((ref) => {
        if (ref.model) {
          return displayNameByModel.get(`${ref.agent}:${ref.model}`) ?? ref.model
        }
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: ref.agent comes from backend policy and ?? ref.agent handles unknown values.
        return tuiAgentDisplayName(ref.agent as never) ?? ref.agent
      })
      return chain.length > 2 ? `${names.join(' / ')} +${chain.length - 2}` : names.join(' / ')
    }
    const available = catalog.entries.filter(
      (entry) =>
        entry.tier === tier &&
        entry.installed &&
        !entry.botToolsOff &&
        entry.health !== 'unauthenticated' &&
        entry.health !== 'rate_limited'
    ).length
    return available > 0
      ? t('pelago.shared.rail.tierModelsCount', '{{count}} models', { count: available })
      : t('pelago.shared.rail.tierNone', 'None')
  }

  const rows: readonly {
    key: InheritanceKey
    label: string
    badge: string
    detail?: string
    checked: boolean
  }[] = [
    {
      key: 'defaultInheritSharedSoul',
      label: t('pelago.shared.rail.soulRow', 'Company SOUL.md'),
      badge: botTotal > 0 ? `${soulInherited}/${botTotal}` : '0',
      checked: defaults.defaultInheritSharedSoul !== false
    },
    {
      key: 'defaultInheritSharedMemory',
      label: t('ztc.shared.tabMemory', 'Shared Memory'),
      badge: botTotal > 0 ? `${memInherited}/${botTotal}` : '0',
      detail: t('pelago.shared.rail.itemsCount', '{{count}} items', {
        count: factCount + topicCount
      }),
      checked: defaults.defaultInheritSharedMemory !== false
    },
    {
      key: 'defaultInheritSharedSkills',
      label: t('pelago.shared.rail.skillsRow', 'Shared Skills'),
      badge: botTotal > 0 ? `${skillInherited}/${botTotal}` : '0',
      detail: t('pelago.shared.rail.itemsCount', '{{count}} items', { count: sharedSkillCount }),
      checked: defaults.defaultInheritSharedSkills !== false
    }
  ]

  return (
    <aside
      data-pelago-shared-brain-rail=""
      aria-label={t('pelago.shared.rail.aria', 'Shared Brain status overview')}
      className="scrollbar-sleek flex flex-col gap-3 @[58rem]/team-pane:sticky @[58rem]/team-pane:top-0 @[58rem]/team-pane:max-h-[calc(100dvh-7.5rem-var(--pelago-floating-bar-reserve,0px))] @[58rem]/team-pane:overflow-y-auto"
    >
      <section className="space-y-2.5 rounded-xl border border-border bg-card p-3.5 shadow-xs">
        <div className="space-y-0.5">
          <h2 className="flex min-w-0 items-center gap-1.5 text-xs font-semibold text-foreground">
            <Layers className="size-3.5 shrink-0 text-primary" aria-hidden />
            <span className="truncate">{t('pelago.shared.rail.inheritanceTitle', 'Default Inheritance')}</span>
          </h2>
          <p className="text-3xs text-muted-foreground">
            {t(
              'pelago.shared.rail.inheritanceHint',
              'Applies to new employees; badges show active coverage.'
            )}
          </p>
        </div>
        <div className="space-y-2">
          {rows.map((row) => (
            <div key={row.key} className="flex items-center justify-between gap-2">
              <div className="min-w-0 space-y-0.5">
                <div className="flex items-center gap-1.5">
                  <span className="truncate text-2xs font-medium text-foreground">{row.label}</span>
                  <Badge variant="secondary">
                    <span className="tabular-nums">{row.badge}</span>
                  </Badge>
                </div>
                {row.detail ? (
                  <div className="text-3xs text-muted-foreground tabular-nums">{row.detail}</div>
                ) : null}
              </div>
              <Switch
                checked={row.checked}
                disabled={offline || isSavingThisHost}
                aria-label={row.label}
                onCheckedChange={(checked) => void toggleDefault(row.key, checked)}
              />
            </div>
          ))}
        </div>
      </section>

      <section className="space-y-2.5 rounded-xl border border-border bg-card p-3.5 shadow-xs">
        <div className="flex items-center justify-between gap-2">
          <h2 className="flex min-w-0 items-center gap-1.5 text-xs font-semibold text-foreground">
            <SlidersHorizontal className="size-3.5 shrink-0 text-primary" aria-hidden />
            <span className="truncate">{t('pelago.shared.rail.tiersTitle', 'Model Routing Tiers')}</span>
          </h2>
          <button
            type="button"
            onClick={onOpenModels}
            className="inline-flex shrink-0 items-center gap-0.5 rounded px-1 py-0.5 text-3xs font-medium text-primary hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            <span>{t('pelago.shared.tabModelsShort', 'Model Routing')}</span>
            <ArrowRight className="size-3" aria-hidden />
          </button>
        </div>
        <dl className="space-y-2">
          {TIERS.map((tier) => (
            <div key={tier} className="flex items-center justify-between gap-2 text-2xs">
              <dt className="flex shrink-0 items-center gap-1.5 font-medium text-foreground">
                <span
                  aria-hidden
                  className="size-2 rounded-full"
                  style={{
                    backgroundColor:
                      tier === 'frontier' ? 'var(--status-warning-text)' : FINOPS_TIER_FILL[tier]
                  }}
                />
                <span>{tierLabel(tier)}</span>
              </dt>
              <dd
                className="min-w-0 truncate text-right font-mono text-3xs text-muted-foreground tabular-nums"
                title={tierSummary(tier)}
              >
                {tierSummary(tier)}
              </dd>
            </div>
          ))}
        </dl>
      </section>

      <section className="space-y-2.5 rounded-xl border border-border bg-card p-3.5 shadow-xs">
        <div className="flex items-center justify-between gap-2">
          <h2 className="flex min-w-0 items-center gap-1.5 text-xs font-semibold text-foreground">
            <Coins className="size-3.5 shrink-0 text-ztc-chart-3" aria-hidden />
            <span className="truncate">{t('pelago.shared.rail.ledgerTitle', '7-day Routing Ledger')}</span>
          </h2>
          <Badge variant="secondary">{t('ztc.home.bento.window7d', '7d')}</Badge>
        </div>
        {offline ? (
          <p className="text-2xs text-muted-foreground">
            {t('pelago.shared.rail.offline', 'Offline')}
          </p>
        ) : finopsLoading && !finops ? (
          <p className="text-2xs text-muted-foreground">
            {t('ztc.finops.loading', 'Loading model usage metrics…')}
          </p>
        ) : finopsError && !finops ? (
          <p className="text-2xs text-muted-foreground">
            {t('pelago.shared.rail.unavailable', 'Unavailable')}
          </p>
        ) : finops && finops.totalCalls > 0 ? (
          <div className="space-y-2">
            <div className="text-sm font-semibold text-foreground tabular-nums">
              {isQuotaOnly ? `${finops.totalQuotaUnits}×` : formatFinopsUsd(totalSpend)}
              <span className="ml-1.5 text-2xs font-normal text-muted-foreground">
                {t('pelago.org.rail.callsShort', '· {{calls}} calls', { calls: finops.totalCalls })}
              </span>
            </div>
            <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-muted" aria-hidden>
              {barSegments.map(({ share, widthPct }) => (
                <span
                  key={share.tier}
                  className="block h-full"
                  style={{
                    width: `${widthPct}%`,
                    backgroundColor:
                      share.tier === 'frontier'
                        ? 'var(--status-warning-text)'
                        : FINOPS_TIER_FILL[share.tier]
                  }}
                />
              ))}
            </div>
            {savingsPct > 0 ? (
              <div className="text-3xs font-medium text-primary tabular-nums">
                {t('ztc.home.bento.savedBadge', '~{{pct}}% saved', { pct: savingsPct })}
              </div>
            ) : null}
          </div>
        ) : (
          <p className="text-2xs text-muted-foreground">
            {t('pelago.shared.rail.ledgerEmpty', 'No routed calls recorded in the last 7 days.')}
          </p>
        )}
        <Button type="button" size="xs" variant="outline" className="w-full" onClick={onOpenModels}>
          <span>{t('pelago.shared.rail.manageRoutingBtn', 'Manage routing')}</span>
          <ArrowRight className="size-3" aria-hidden />
        </Button>
      </section>
    </aside>
  )
}
