// Overview tab panel (identity, reporting line, model toolkit, costs of this week) for PelagoEmployeeContextDrawer.
import { useEffect, useMemo, useRef, useState } from 'react'
import { Coins, Cpu, Crown, GitBranch, Settings } from 'lucide-react'
import { BotAvatar } from '@/components/bots/BotAvatar'
import { openBotSettings } from '@/components/bots/bot-settings-open'
import { PelagoEmployeeStandingLink } from '@/components/pelago-org/PelagoEmployeeStandingLink'
import type { PelagoOrgRpcTarget } from '@/components/pelago-org/pelago-org-client'
import { requestPelagoOrgStandingNavigation } from '@/components/pelago-org/pelago-org-rail-navigation'
import { useRawPelagoOrgTerminology } from '@/components/pelago-org/pelago-org-display'
import { formatTransparentFinopsHeadline } from '@/components/pelago-org/pelago-finops-display'
import { finopsPeriodLabel } from '@/components/pelago-org/pelago-finops-period-label'
import {
  computeFinopsTierShares,
  computeNormalizedBarWidths,
  FINOPS_TIER_FILL,
  usePelagoFinopsPreview
} from '@/components/pelago-org/use-pelago-finops-preview'
import { usePelagoFounderLabel } from '@/components/pelago-org/use-pelago-founder-label'
import { Badge } from '@/components/ui/badge'
import { PelagoEmployeeSuggestions } from '@/components/ztc-dashboard/PelagoEmployeeSuggestions'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { getAgentLabel } from '@/lib/agent-catalog/agent-catalog'
import { openBotHomeTab } from '@/lib/bot-catalog'
import { onBotsChanged } from '@/lib/bots-changed-window-event'
import { useAppStore } from '@/store/index'
import { chatPaneKey } from '../../../shared/agent-session/view/structured-agent-session-projection'
import { finopsPeriodOf } from '../../../shared/ztc-bots/pelago-finops-period'
import type { Bot } from '../../../shared/bot-types'
import { folderWorkspaceKey } from '../../../shared/workspace/identity/workspace-scope'
import {
  formatEmployeeFinopsMixLine,
  formatEmployeeFinopsTierLabel
} from './pelago-employee-finops-copy'

export type PelagoDrawerJumpFn = (fn: (s: ReturnType<typeof useAppStore.getState>) => void) => void

export function PelagoEmployeeOverviewTab({
  bot,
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
  const onlyThisOne = useMemo(() => [bot], [bot])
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
  }, [isWorking, turnEndedAt])

  useEffect(() => {
    if (offline) {
      return
    }
    return onBotsChanged(() => setFinopsRefreshSeq((n) => n + 1), bot.hostId, {
      botId: bot.id,
      kinds: ['finops', 'settings', 'chats', 'status', 'threads']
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
    refreshSeq: finopsRefreshSeq
  })

  const hasCalls = Boolean(finops && finops.totalCalls > 0)
  const tierShares = finops ? computeFinopsTierShares(finops) : []
  const barSegments = computeNormalizedBarWidths(tierShares)
  const finopsMixLine = formatEmployeeFinopsMixLine(tierShares, t)
  const finopsHeadline = finops ? formatTransparentFinopsHeadline(finops, t) : null
  const primaryModel = bot.launch?.model?.trim() || null

  const openTeammate = (targetBot: Bot) => {
    void openBotHomeTab(targetBot)
    onAfterNavigate?.()
  }

  return (
    <>
      <section className="flex items-start gap-3 rounded-xl border border-border/80 bg-muted/20 p-3">
        <BotAvatar bot={bot} className="size-10 shrink-0 rounded-xl text-sm" />
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex items-center justify-between gap-1.5">
            <div className="truncate text-sm font-semibold text-foreground">{bot.name}</div>
            <Button
              type="button"
              size="icon-xs"
              variant="ghost"
              data-pelago-employee-settings=""
              aria-label={t('pelago.desk.openSettings', 'Employee settings')}
              title={t('pelago.desk.openSettings', 'Employee settings')}
              onClick={() => openBotSettings(bot.id)}
            >
              <Settings className="size-3.5" aria-hidden />
            </Button>
          </div>
          {meta.subtitle ? (
            <div className="truncate text-2xs text-muted-foreground">{meta.subtitle}</div>
          ) : null}
          <div className="flex flex-wrap items-center gap-1 pt-0.5">
            {meta.roleBadge ? (
              <Badge variant="secondary">
                <span className="max-w-full truncate">{meta.roleBadge}</span>
              </Badge>
            ) : null}
            {bot.paused ? (
              <Badge variant="outline">{t('pelago.desk.paused', 'Paused')}</Badge>
            ) : null}
          </div>
        </div>
      </section>

      <PelagoEmployeeSuggestions hostId={bot.hostId} bots={onlyThisOne} offline={offline} />
      <PelagoEmployeeStandingLink
        botId={bot.id}
        target={target}
        offline={offline}
        onOpen={() => {
          onJump((s) => {
            requestPelagoOrgStandingNavigation({ botId: bot.id })
            s.openZtcDashboardPage('shared', { sharedTab: 'approvals' })
          })
        }}
      />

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
                <span className="truncate">{founder.label}</span>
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
          <span>{t('pelago.desk.modelToolkit', 'Model')}</span>
        </div>
        <div className="space-y-2 rounded-xl border border-border/80 bg-background/60 p-3">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="text-muted-foreground">{t('pelago.desk.engine', 'Runs on')}</span>
            <span className="truncate font-medium text-foreground">
              {bot.agent === 'pelago-direct'
                ? t('pelago.desk.engineBuiltIn', 'Pelago, with your connected models')
                : getAgentLabel(bot.agent)}
            </span>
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
              'Switch the model under the message box. The conversation is kept.'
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
            <span>{t('ztc.home.bento.openModels', 'Model Routing Center')}</span>
          </Button>
        </div>
      </section>

      <section className="space-y-2">
        <div className="flex items-center justify-between gap-2 text-3xs font-semibold uppercase tracking-wider text-muted-foreground">
          <span className="inline-flex items-center gap-1.5">
            <Coins className="size-3" aria-hidden />
            <span>
              {t('pelago.org.rail.finops', 'Cost')} · {finopsPeriodLabel(finopsPeriodOf(finops), t)}
            </span>
          </span>
          {hasCalls && finops ? (
            <span className="font-normal normal-case tabular-nums">
              {t('ztc.home.bento.callsCount', '{{count}} model calls', {
                count: finops.totalCalls,
                defaultValue_one: '{{count}} model call'
              })}
            </span>
          ) : null}
        </div>
        {hasCalls && finops ? (
          <div className="space-y-2 rounded-xl border border-border/80 bg-background/60 p-3">
            <div className="space-y-1">
              <div className="flex items-baseline gap-1.5">
                <span className="text-base font-semibold text-foreground tabular-nums">
                  {finopsHeadline?.primaryValue ?? '$0.00'}
                </span>
                <span className="text-3xs text-muted-foreground">
                  {finopsHeadline?.primaryBasisLabel ?? t('pelago.finops.basis.measured', 'Actual cost')}
                </span>
              </div>
              {finopsHeadline && finopsHeadline.secondaryBadges.length > 0 ? (
                <div className="flex flex-wrap gap-1">
                  {finopsHeadline.secondaryBadges.map((badge) => (
                    <Badge key={`${badge.kind}:${badge.text}`} variant="outline">
                      <span className="text-3xs tabular-nums">{badge.text}</span>
                    </Badge>
                  ))}
                </div>
              ) : null}
            </div>
            {barSegments.length > 0 ? (
              <div className="flex h-2 w-full overflow-hidden rounded-full bg-muted">
                {barSegments.map(({ share, widthPct }) => (
                  <div
                    key={share.tier}
                    style={{ width: `${widthPct}%`, backgroundColor: FINOPS_TIER_FILL[share.tier] }}
                    title={`${formatEmployeeFinopsTierLabel(share.tier, t)}: ${share.label} (${share.calls})`}
                  />
                ))}
              </div>
            ) : null}
            {finopsMixLine ? (
              <div className="text-3xs text-muted-foreground tabular-nums">{finopsMixLine}</div>
            ) : null}
          </div>
        ) : (
          <div className="rounded-xl border border-border/70 bg-background/50 px-3 py-2.5 text-2xs text-muted-foreground">
            {offline
              ? t('ztc.home.bento.finopsOffline', 'Connect the host to see the cost of this week.')
              : finopsError === 'upgrade'
                ? t(
                    'ztc.finops.upgradeRequired',
                    'This remote host needs Pelago v0.0.4 or newer to show model use.'
                  )
                : finopsError
                  ? t(
                      'ztc.home.bento.finopsUnavailable',
                      'The cost of this week cannot be loaded right now.'
                    )
                  : finopsLoading
                    ? t('ztc.home.bento.finopsLoading', 'Loading the cost of this week…')
                    : t('pelago.desk.noCalls7d', 'No model was used this week.')}
          </div>
        )}
      </section>
    </>
  )
}
