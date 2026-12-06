// Collapsible right-hand context drawer for an AI employee's desk (identity, model toolkit, workspace, real 7d spend).
import { Brain, Coins, Copy, Cpu, FolderOpen, Network, X } from 'lucide-react'
import { toast } from 'sonner'
import { navigateFromRail } from '@/components/app-rail/app-rail-navigation'
import { BotAvatar } from '@/components/bots/BotAvatar'
import type { PelagoOrgRpcTarget } from '@/components/pelago-org/pelago-org-client'
import {
  deduplicatedBotMeta,
  usePelagoOrgTerminology
} from '@/components/pelago-org/pelago-org-display'
import {
  computeFinopsTierShares,
  computeNormalizedBarWidths,
  FINOPS_TIER_FILL,
  formatFinopsUsd,
  usePelagoFinopsPreview
} from '@/components/pelago-org/use-pelago-finops-preview'
import { setSharedPelagoHostId } from '@/components/ztc-dashboard/use-pelago-host-selection'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { getAgentLabel } from '@/lib/agent-catalog/agent-catalog'
import { useBotHostOffline } from '@/lib/bot-host-views'
import { useAppStore } from '@/store/index'
import type { Bot } from '../../../shared/bot-types'
import { normalizeBotOrg } from '../../../shared/ztc-bots/pelago-org-tree'
import type { PelagoRoutableTier } from '../../../shared/ztc-bots/pelago-model-registry-schema'

export function PelagoEmployeeContextDrawer({
  bot,
  target,
  onClose
}: {
  bot: Bot
  target: PelagoOrgRpcTarget
  onClose: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const offline = useBotHostOffline(bot.hostId)
  const terms = usePelagoOrgTerminology(undefined, bot.hostId)
  const meta = deduplicatedBotMeta(bot, terms)
  const org = normalizeBotOrg(bot)
  const {
    data: finops,
    loading: finopsLoading,
    error: finopsError
  } = usePelagoFinopsPreview({
    hostId: bot.hostId,
    target,
    offline,
    botId: bot.id,
    windowDays: 7
  })

  const hasCalls = Boolean(finops && finops.totalCalls > 0)
  const tierShares = finops ? computeFinopsTierShares(finops) : []
  const barSegments = computeNormalizedBarWidths(tierShares)
  const totalSpend = finops ? finops.measuredCostUsd + finops.estimatedCostUsd : 0
  const quotaOnly = Boolean(finops && totalSpend === 0 && finops.totalQuotaUnits > 0)
  const freeOnly = Boolean(finops && totalSpend === 0 && finops.totalQuotaUnits === 0)
  const folder = bot.folder?.trim() ?? ''

  const tierLabel = (tier: PelagoRoutableTier): string =>
    tier === 'economy'
      ? t('ztc.modelRegistry.tier.economy', 'Economy')
      : tier === 'frontier'
        ? t('ztc.modelRegistry.tier.frontier', 'Frontier')
        : t('ztc.modelRegistry.tier.balanced', 'Balanced')

  const copyFolder = async () => {
    if (!folder) {
      return
    }
    try {
      await window.api.ui.writeClipboardText(folder)
      toast.success(t('pelago.desk.copiedPath', 'Copied workspace path.'))
    } catch {
      toast.error(t('pelago.feedback.copyFailed', 'Could not copy to clipboard.'))
    }
  }

  const jumpTo = (fn: (s: ReturnType<typeof useAppStore.getState>) => void) => {
    navigateFromRail(() => {
      setSharedPelagoHostId(bot.hostId)
      const s = useAppStore.getState()
      if (s.activeView === 'settings') {
        s.closeSettingsPage()
      }
      fn(useAppStore.getState())
    })
  }

  const primaryModel = bot.launch?.model?.trim() || null

  return (
    <aside
      data-pelago-employee-drawer=""
      aria-label={t('pelago.desk.drawerAria', 'Employee context')}
      className="flex h-full w-72 shrink-0 flex-col border-l border-border bg-card text-card-foreground"
    >
      <div className="flex items-center justify-between gap-2 border-b border-border px-3.5 py-2.5">
        <span className="text-xs font-semibold text-foreground">
          {t('pelago.desk.drawerTitle', 'Employee Desk')}
        </span>
        <Button
          type="button"
          size="icon-xs"
          variant="ghost"
          aria-label={t('pelago.desk.closeDrawer', 'Close employee context')}
          onClick={onClose}
        >
          <X className="size-3.5" aria-hidden />
        </Button>
      </div>

      <div className="scrollbar-sleek flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-3.5">
        <section className="flex items-start gap-3 rounded-xl border border-border/80 bg-muted/20 p-3">
          <BotAvatar bot={bot} className="size-10 shrink-0 rounded-full text-sm" />
          <div className="min-w-0 flex-1 space-y-1">
            <div className="truncate text-sm font-semibold text-foreground">{bot.name}</div>
            {meta.subtitle ? (
              <div className="truncate text-2xs text-muted-foreground">{meta.subtitle}</div>
            ) : null}
            <div className="flex flex-wrap items-center gap-1 pt-0.5">
              {meta.roleBadge ? <Badge variant="secondary">{meta.roleBadge}</Badge> : null}
              {org.role === 'chief' ? <Badge variant="outline">L1</Badge> : null}
              {bot.paused ? (
                <Badge variant="outline">{t('pelago.desk.paused', 'Paused')}</Badge>
              ) : null}
            </div>
          </div>
        </section>

        <section className="space-y-2">
          <div className="flex items-center gap-1.5 text-3xs font-semibold uppercase tracking-wider text-muted-foreground">
            <Cpu className="size-3" aria-hidden />
            <span>{t('pelago.desk.modelToolkit', 'Model Toolkit')}</span>
          </div>
          <div className="space-y-2 rounded-xl border border-border/80 bg-background/60 p-3">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="text-muted-foreground">{t('pelago.desk.engine', 'Engine')}</span>
              <span className="truncate font-medium text-foreground">
                {getAgentLabel(bot.agent)}
              </span>
            </div>
            {primaryModel ? (
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="text-muted-foreground">{t('pelago.desk.model', 'Model')}</span>
                <span className="max-w-36 truncate font-mono text-2xs text-foreground">
                  {primaryModel}
                </span>
              </div>
            ) : null}
            <p className="text-3xs leading-relaxed text-muted-foreground">
              {t(
                'pelago.desk.switchHint',
                'Use the inline composer switcher below to switch across 23 providers in place without losing chat history.'
              )}
            </p>
            <Button
              type="button"
              size="xs"
              variant="outline"
              onClick={() =>
                jumpTo((s) => {
                  s.setZtcSharedHubTab('models')
                  s.openZtcDashboardPage('shared')
                })
              }
            >
              <span>{t('ztc.home.bento.openModels', 'Model Registry')}</span>
            </Button>
          </div>
        </section>

        <section className="space-y-2">
          <div className="flex items-center gap-1.5 text-3xs font-semibold uppercase tracking-wider text-muted-foreground">
            <FolderOpen className="size-3" aria-hidden />
            <span>{t('pelago.desk.workspace', 'Workspace & Memory')}</span>
          </div>
          <div className="space-y-2 rounded-xl border border-border/80 bg-background/60 p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="min-w-0 flex-1 truncate font-mono text-3xs text-muted-foreground">
                {folder || '—'}
              </span>
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                disabled={!folder}
                aria-label={t('pelago.desk.copyPathAria', 'Copy workspace path')}
                onClick={() => void copyFolder()}
              >
                <Copy className="size-3" aria-hidden />
              </Button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              <Button
                type="button"
                size="xs"
                variant="ghost"
                onClick={() => jumpTo((s) => s.openZtcDashboardPage('shared'))}
              >
                <Brain className="size-3" aria-hidden />
                <span>{t('pelago.nav.sharedBrain', 'Shared Brain')}</span>
              </Button>
              <Button
                type="button"
                size="xs"
                variant="ghost"
                onClick={() => jumpTo((s) => s.openZtcDashboardPage('org'))}
              >
                <Network className="size-3" aria-hidden />
                <span>{t('pelago.nav.organization', 'Organization')}</span>
              </Button>
            </div>
          </div>
        </section>

        <section className="space-y-2">
          <div className="flex items-center justify-between gap-2 text-3xs font-semibold uppercase tracking-wider text-muted-foreground">
            <span className="inline-flex items-center gap-1.5">
              <Coins className="size-3" aria-hidden />
              <span>{t('pelago.desk.spend7d', '7-Day Spend')}</span>
            </span>
            {hasCalls && finops ? (
              <span className="font-normal normal-case tabular-nums">
                {t('ztc.home.bento.callsCount', '{{count}} routed calls', {
                  count: finops.totalCalls
                })}
              </span>
            ) : null}
          </div>
          {hasCalls && finops ? (
            <div className="space-y-2 rounded-xl border border-border/80 bg-background/60 p-3">
              <div className="flex items-baseline gap-1.5">
                <span className="text-base font-semibold text-foreground tabular-nums">
                  {quotaOnly
                    ? finops.totalQuotaUnits < 0.05
                      ? '<0.1×'
                      : `${Number(finops.totalQuotaUnits.toFixed(1))}×`
                    : formatFinopsUsd(totalSpend)}
                </span>
                <span className="text-3xs text-muted-foreground">
                  {quotaOnly
                    ? t('pelago.finops.basis.quotaOnly', 'Subscription quota')
                    : freeOnly
                      ? t('pelago.finops.basis.free', 'Local / Free')
                      : finops.measuredCostUsd === 0 && finops.estimatedCostUsd > 0
                        ? t('ztc.finops.basis.estimated', 'Estimated')
                        : finops.measuredCostUsd > 0 && finops.estimatedCostUsd > 0
                          ? t('pelago.finops.basis.mixed', 'Measured + Estimated')
                          : t('pelago.finops.basis.measured', 'Measured API')}
                </span>
              </div>
              <div className="flex h-2 w-full overflow-hidden rounded-full bg-muted">
                {barSegments.map(({ share, widthPct }) => (
                  <div
                    key={share.tier}
                    style={{ width: `${widthPct}%`, backgroundColor: FINOPS_TIER_FILL[share.tier] }}
                    title={`${tierLabel(share.tier)}: ${share.label} (${share.calls})`}
                  />
                ))}
              </div>
              <div className="flex flex-wrap gap-x-2.5 gap-y-1 text-3xs text-muted-foreground tabular-nums">
                {tierShares
                  .filter((s) => s.calls > 0)
                  .map((s) => (
                    <span key={s.tier}>
                      {`${tierLabel(s.tier)} `}
                      <strong className="font-medium text-foreground">{s.label}</strong>
                    </span>
                  ))}
              </div>
            </div>
          ) : (
            <p className="text-2xs text-muted-foreground">
              {offline
                ? t(
                    'ztc.home.bento.finopsOffline',
                    'Connect host to view live 7-day routing spend.'
                  )
                : finopsError === 'upgrade'
                  ? t(
                      'ztc.finops.upgradeRequired',
                      'This remote host needs Pelago v0.0.4 or newer to view model FinOps.'
                    )
                  : finopsError
                    ? t(
                        'ztc.home.bento.finopsUnavailable',
                        'Could not load 7-day routing metrics right now.'
                      )
                    : finopsLoading
                      ? t('ztc.home.bento.finopsLoading', 'Loading 7-day routing metrics…')
                      : t('pelago.desk.noCalls7d', 'No routed calls recorded in the last 7 days.')}
            </p>
          )}
        </section>
      </div>
    </aside>
  )
}
