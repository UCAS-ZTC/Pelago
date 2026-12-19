// Right-hand unified Atelier inspector rail for Pelago Shared Brain (inheritance, routing & 7d ledger, knowledge snapshot).
import { useEffect, useMemo, useRef, useState } from 'react'
import { Layers } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Switch } from '@/components/ui/switch'
import {
  computeFinopsTierShares,
  computeNormalizedBarWidths,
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
import { PelagoSharedBrainLedgerCard } from './PelagoSharedBrainLedgerCard'
import { PelagoSharedBrainOverviewCard } from './PelagoSharedBrainOverviewCard'
import type { ZtcSharedHubTab } from '@/store/slices/ui/ui-slice-contract-core'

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
  soulChars,
  folder,
  activeTab,
  offline = false,
  refreshSeq = 0,
  onDefaultsUpdated,
  onOpenModels,
  onSelectTab
}: {
  hostId?: string
  target?: ZtcSharedRuntimeTarget
  bots?: readonly Bot[]
  defaults: ZtcSharedBotDefaults
  sharedSkillCount: number
  factCount: number
  topicCount: number
  soulChars?: number
  folder?: string
  activeTab?: ZtcSharedHubTab
  offline?: boolean
  refreshSeq?: number
  onDefaultsUpdated: (next: ZtcSharedBotDefaults) => void
  onOpenModels: () => void
  onSelectTab?: (tab: ZtcSharedHubTab) => void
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

  const tierRows = TIERS.map((tier) => ({
    tier,
    label: tierLabel(tier),
    summary: tierSummary(tier)
  }))

  return (
    <aside
      data-pelago-shared-brain-rail=""
      aria-label={t('pelago.shared.rail.aria', 'Shared Brain status overview')}
      className="scrollbar-sleek flex min-h-0 flex-col @[58rem]/team-pane:sticky @[58rem]/team-pane:top-0 @[58rem]/team-pane:flex-1 @[58rem]/team-pane:max-h-[calc(100dvh-5.75rem-var(--pelago-status-bar-height,0px)-var(--pelago-floating-bar-reserve,0px))] @[58rem]/team-pane:overflow-y-auto"
    >
      <div className="flex flex-1 flex-col divide-y divide-border/70 rounded-xl border border-border bg-card pelago-surface-card">
        <section className="space-y-2.5 p-4">
          <div className="space-y-0.5">
            <h2 className="flex min-w-0 items-center gap-1.5 text-xs font-semibold text-foreground">
              <Layers className="size-3.5 shrink-0 text-primary" aria-hidden />
              <span className="truncate">
                {t('pelago.shared.rail.inheritanceTitle', 'Default Inheritance')}
              </span>
            </h2>
            <p className="text-3xs leading-relaxed text-muted-foreground">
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
                    <span className="truncate text-2xs font-medium text-foreground">
                      {row.label}
                    </span>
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

        <PelagoSharedBrainLedgerCard
          embedded
          tiers={tierRows}
          offline={offline}
          loading={finopsLoading}
          error={finopsError}
          finops={finops}
          tierShares={tierShares}
          barSegments={barSegments}
          totalSpend={totalSpend}
          isQuotaOnly={isQuotaOnly}
          savingsPct={savingsPct}
          onOpenModels={onOpenModels}
        />

        <PelagoSharedBrainOverviewCard
          embedded
          activeTab={activeTab}
          factCount={factCount}
          topicCount={topicCount}
          soulChars={soulChars}
          sharedSkillCount={sharedSkillCount}
          folder={folder}
          onSelectTab={onSelectTab}
        />
      </div>
    </aside>
  )
}
