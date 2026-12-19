// Overview tab panel (identity, reporting line, model toolkit, real 7-day FinOps) for PelagoEmployeeContextDrawer.
import { useEffect, useRef, useState } from 'react'
import { Coins, Cpu, Crown, GitBranch } from 'lucide-react'
import { BotAvatar } from '@/components/bots/BotAvatar'
import type { PelagoOrgRpcTarget } from '@/components/pelago-org/pelago-org-client'
import { useRawPelagoOrgTerminology } from '@/components/pelago-org/pelago-org-display'
import {
  computeFinopsTierShares,
  computeNormalizedBarWidths,
  FINOPS_TIER_FILL,
  formatFinopsUsd,
  usePelagoFinopsPreview
} from '@/components/pelago-org/use-pelago-finops-preview'
import { usePelagoFounderLabel } from '@/components/pelago-org/use-pelago-founder-label'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { getAgentLabel } from '@/lib/agent-catalog/agent-catalog'
import { openBotHomeTab } from '@/lib/bot-catalog'
import { onBotsChanged } from '@/lib/bots-changed-window-event'
import { useAppStore } from '@/store/index'
import { chatPaneKey } from '../../../shared/agent-session/view/structured-agent-session-projection'
import type { Bot } from '../../../shared/bot-types'
import { folderWorkspaceKey } from '../../../shared/workspace/identity/workspace-scope'
import type { PelagoRoutableTier } from '../../../shared/ztc-bots/pelago-model-registry-schema'
import type { NormalizedBotOrg } from '../../../shared/ztc-bots/pelago-org-tree'

export type PelagoDrawerJumpFn = (fn: (s: ReturnType<typeof useAppStore.getState>) => void) => void

export function PelagoEmployeeOverviewTab({
  bot,
  org,
  meta,
  departmentName,
  managerBot,
  directReports,
  target,
  offline,
  onJump,
  onAfterNavigate
}: {
  bot: Bot
  org: NormalizedBotOrg
  meta: { roleBadge: string | null; subtitle: string }
  departmentName: string | null
  managerBot: Bot | null
  directReports: readonly Bot[]
  target: PelagoOrgRpcTarget
  offline: boolean
  onJump: PelagoDrawerJumpFn
  onAfterNavigate?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const rawTerminology = useRawPelagoOrgTerminology(bot.hostId)
  const founder = usePelagoFounderLabel(bot.hostId, rawTerminology)
  const [finopsRefreshSeq, setFinopsRefreshSeq] = useState(0)
  const isWorking = useAppStore((s) => {
    if (
      bot.chatSessionId &&
      s.agentStatusByPaneKey.get(chatPaneKey(bot.chatSessionId))?.state === 'working'
    ) {
      return true
    }
    const tabs = s.unifiedTabsByWorktree[folderWorkspaceKey(bot.folderWorkspaceId)] ?? []
    return tabs.some(
      (tab) =>
        tab.contentType === 'agent-session' &&
        s.agentStatusByPaneKey.get(chatPaneKey(tab.entityId))?.state === 'working'
    )
  })
  const turnEndedAt = useAppStore((s) =>
    bot.chatSessionId
      ? (s.agentStatusByPaneKey.get(chatPaneKey(bot.chatSessionId))?.turnEndedAt ?? null)
      : null
  )
  const prevWorkingRef = useRef(isWorking)
  const prevTurnEndedAtRef = useRef(turnEndedAt)

  useEffect(() => {
    const endedTurn = prevWorkingRef.current && !isWorking
    const newCompletion =
      turnEndedAt !== null && prevTurnEndedAtRef.current !== turnEndedAt
    prevWorkingRef.current = isWorking
    prevTurnEndedAtRef.current = turnEndedAt
    if (!endedTurn && !newCompletion) {
      return
    }
    setFinopsRefreshSeq((n) => n + 1)
    const followUp = window.setTimeout(() => setFinopsRefreshSeq((n) => n + 1), 600)
    return () => window.clearTimeout(followUp)
  }, [isWorking, turnEndedAt])

  useEffect(() => {
    if (offline) {
      return
    }
    return onBotsChanged(() => setFinopsRefreshSeq((n) => n + 1), bot.hostId, {
      botId: bot.id,
      kinds: ['chats', 'status', 'threads']
    })
  }, [bot.hostId, bot.id, offline])

  const {
    data: finops,
    loading: finopsLoading,
    error: finopsError
  } = usePelagoFinopsPreview({
    hostId: bot.hostId,
    target,
    offline,
    botId: bot.id,
    refreshSeq: finopsRefreshSeq,
    pollIntervalMs: 15_000,
    windowDays: 7
  })

  const hasCalls = Boolean(finops && finops.totalCalls > 0)
  const tierShares = finops ? computeFinopsTierShares(finops) : []
  const barSegments = computeNormalizedBarWidths(tierShares)
  const totalSpend = finops ? finops.measuredCostUsd + finops.estimatedCostUsd : 0
  const quotaOnly = Boolean(finops && totalSpend === 0 && finops.totalQuotaUnits > 0)
  const freeOnly = Boolean(finops && totalSpend === 0 && finops.totalQuotaUnits === 0)
  const primaryModel = bot.launch?.model?.trim() || null

  const tierLabel = (tier: PelagoRoutableTier): string =>
    tier === 'economy'
      ? t('ztc.modelRegistry.tier.economy', 'Economy')
      : tier === 'frontier'
        ? t('ztc.modelRegistry.tier.frontier', 'Frontier')
        : t('ztc.modelRegistry.tier.balanced', 'Balanced')

  const openTeammate = (targetBot: Bot) => {
    void openBotHomeTab(targetBot)
    onAfterNavigate?.()
  }

  return (
    <>
      <section className="flex items-start gap-3 rounded-xl border border-border/80 bg-muted/20 p-3">
        <BotAvatar bot={bot} className="size-10 shrink-0 rounded-xl text-sm" />
        <div className="min-w-0 flex-1 space-y-1">
          <div className="truncate text-sm font-semibold text-foreground">{bot.name}</div>
          {meta.subtitle ? (
            <div className="truncate text-2xs text-muted-foreground">{meta.subtitle}</div>
          ) : null}
          <div className="flex flex-wrap items-center gap-1 pt-0.5">
            {meta.roleBadge ? (
              <Badge variant="secondary">
                <span className="max-w-full truncate">{meta.roleBadge}</span>
              </Badge>
            ) : null}
            {org.role === 'chief' ? <Badge variant="outline">L1</Badge> : null}
            {bot.paused ? (
              <Badge variant="outline">{t('pelago.desk.paused', 'Paused')}</Badge>
            ) : null}
          </div>
        </div>
      </section>

      <section className="space-y-2">
        <div className="flex items-center gap-1.5 text-3xs font-semibold uppercase tracking-wider text-muted-foreground">
          <GitBranch className="size-3" aria-hidden />
          <span>{t('pelago.desk.reportingLine', 'Reporting Line')}</span>
        </div>
        <div className="space-y-2.5 rounded-xl border border-border/80 bg-background/60 p-3">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="shrink-0 text-muted-foreground">
              {t('pelago.desk.reportsTo', 'Reports to')}
            </span>
            {managerBot ? (
              <button
                type="button"
                onClick={() => openTeammate(managerBot)}
                className="inline-flex min-w-0 items-center gap-1.5 rounded-full border border-border bg-card py-0.5 pr-2 pl-1 text-2xs font-medium text-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <BotAvatar bot={managerBot} className="size-4 shrink-0 rounded-full text-3xs" />
                <span className="truncate">{managerBot.name}</span>
              </button>
            ) : (
              <span className="inline-flex min-w-0 items-center gap-1 truncate text-2xs font-medium text-foreground">
                <Crown className="size-3 shrink-0 text-primary" aria-hidden />
                <span className="truncate">{`${founder.label} (L0)`}</span>
              </span>
            )}
          </div>

          {departmentName ? (
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="shrink-0 text-muted-foreground">
                {t('pelago.desk.department', 'Department')}
              </span>
              <span className="truncate text-2xs font-medium text-foreground">
                {departmentName}
              </span>
            </div>
          ) : null}

          {directReports.length > 0 ? (
            <div className="space-y-1.5 border-t border-border/60 pt-2">
              <div className="flex items-center justify-between text-3xs text-muted-foreground">
                <span>{t('pelago.desk.managesLabel', 'Direct reports')}</span>
                <span className="tabular-nums">{directReports.length}</span>
              </div>
              <div className="flex flex-wrap gap-1">
                {directReports.slice(0, 6).map((report) => (
                  <button
                    key={report.id}
                    type="button"
                    onClick={() => openTeammate(report)}
                    className="inline-flex h-6 min-w-0 max-w-full items-center gap-1 rounded-full border border-border bg-card pr-2 pl-1 text-3xs font-medium text-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <BotAvatar bot={report} className="size-3.5 shrink-0 rounded-full text-3xs" />
                    <span className="truncate">{report.name}</span>
                  </button>
                ))}
                {directReports.length > 6 ? (
                  <span className="inline-flex h-6 items-center px-1 text-3xs text-muted-foreground tabular-nums">
                    {`+${directReports.length - 6}`}
                  </span>
                ) : null}
              </div>
            </div>
          ) : null}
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
            <span className="truncate font-medium text-foreground">{getAgentLabel(bot.agent)}</span>
          </div>
          {primaryModel ? (
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="text-muted-foreground">{t('pelago.desk.model', 'Model')}</span>
              <span className="max-w-[14rem] truncate font-mono text-2xs text-foreground">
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
              onJump((s) => {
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
          <div className="rounded-xl border border-border/70 bg-background/50 px-3 py-2.5 text-2xs text-muted-foreground">
            {offline
              ? t('ztc.home.bento.finopsOffline', 'Connect host to view live 7-day routing spend.')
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
          </div>
        )}
      </section>
    </>
  )
}
