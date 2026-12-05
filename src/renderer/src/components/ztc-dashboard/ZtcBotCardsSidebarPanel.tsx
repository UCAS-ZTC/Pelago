// Bot-scoped right sidebar Cards tab: live cards for the active bot + inline Back-navigable drill-down.
import { useEffect, useMemo, useState } from 'react'
import { ExternalLink, LayoutDashboard, RefreshCw, WifiOff } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { useBotHostOffline } from '@/lib/bot-host-views'
import { botTarget } from '@/lib/bot-hosts'
import { useAppStore } from '@/store/index'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import { useBotForWorkspace } from '../bots/bot-workspace'
import { ZtcCardItem } from './ZtcCardItem'
import { ZtcCardDrillDownView, type ActiveDrillDown } from './ZtcCardDrillDownView'
import { useZtcCards } from './ztc-cards-client'

export default function ZtcBotCardsSidebarPanel(): React.JSX.Element {
  const t = useTranslate()
  const workspaceId = useAppStore((s) => s.activeWorktreeId)
  const openZtcDashboardPage = useAppStore((s) => s.openZtcDashboardPage)
  const bot = useBotForWorkspace(workspaceId)
  const hostId = bot?.hostId ?? LOCAL_EXECUTION_HOST_ID
  const offline = useBotHostOffline(hostId)
  const target = useMemo(() => (bot ? botTarget(bot) : undefined), [bot])
  const { cards, loading, error, refresh } = useZtcCards({
    botId: bot?.id,
    includeShared: true,
    hostId: bot?.hostId,
    target,
    enabled: !offline
  })
  const [activeDrillDown, setActiveDrillDown] = useState<ActiveDrillDown | null>(null)

  useEffect(() => {
    setActiveDrillDown(null)
  }, [workspaceId, bot?.id])

  const liveDrillDown = useMemo<ActiveDrillDown | null>(() => {
    if (!activeDrillDown) {
      return null
    }
    const matching = cards.find(
      (entry) =>
        entry.ownerBotId === activeDrillDown.card.ownerBotId &&
        entry.cardId === activeDrillDown.card.cardId
    )
    if (!matching) {
      return null
    }
    return { card: matching, drillDown: activeDrillDown.drillDown }
  }, [activeDrillDown, cards])

  if (liveDrillDown) {
    return (
      <ZtcCardDrillDownView
        active={liveDrillDown}
        mode="inline"
        hostId={hostId}
        target={target}
        onBack={() => setActiveDrillDown(null)}
      />
    )
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border px-3 py-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <LayoutDashboard className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="truncate text-xs font-semibold text-foreground">
            {bot
              ? t('ztc.cards.botCardsTitle', '{{name}} Cards', { name: bot.name })
              : t('ztc.cards.liveCardsTitle', 'Live Cards')}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <Button
            size="icon-xs"
            variant="ghost"
            disabled={offline}
            onClick={() => void refresh()}
            aria-label={t('ztc.cards.refresh', 'Refresh cards')}
            title={t('ztc.cards.refresh', 'Refresh cards')}
          >
            <RefreshCw className={loading ? 'size-3.5 animate-spin' : 'size-3.5'} />
          </Button>
          <Button
            size="icon-xs"
            variant="ghost"
            onClick={() => openZtcDashboardPage('cards')}
            aria-label={t('ztc.cards.openCommandCenter', 'Open Command Center')}
            title={t('ztc.cards.openFullCommandCenter', 'Open full Command Center')}
          >
            <ExternalLink className="size-3.5" />
          </Button>
        </div>
      </div>

      <div className="scrollbar-sleek flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto p-3">
        {offline ? (
          <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed border-border px-3 py-8 text-center text-muted-foreground">
            <WifiOff className="size-5 opacity-70" />
            <div className="text-xs font-medium text-foreground">
              {t('ztc.cards.hostOfflineTitle', 'Bot host is offline')}
            </div>
            <div className="text-2xs">
              {t(
                'ztc.cards.hostOfflineDesc',
                'Reconnect the host to view and update live cards for {{name}}.',
                { name: bot?.name ?? t('ztc.cards.thisBot', 'this bot') }
              )}
            </div>
          </div>
        ) : (
          <>
            {error ? (
              <div
                role="alert"
                className="flex items-center justify-between gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-2.5 py-1.5 text-2xs text-destructive"
              >
                <span className="truncate">{error}</span>
                <Button size="xs" variant="ghost" onClick={() => void refresh()}>
                  {t('ztc.cards.retry', 'Retry')}
                </Button>
              </div>
            ) : null}

            {cards.length === 0 ? (
              <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed border-border px-3 py-8 text-center">
                <LayoutDashboard className="size-6 text-muted-foreground/60" />
                <div className="text-xs font-medium text-foreground">
                  {t('ztc.cards.noCardsTitle', 'No live cards yet')}
                </div>
                <div className="text-2xs text-muted-foreground">
                  {t(
                    'ztc.cards.noCardsDesc',
                    'Ask {{name}} to publish a live chart or status card, or use the quick prompt chip in chat.',
                    { name: bot?.name ?? t('ztc.cards.aBot', 'a bot') }
                  )}
                </div>
                <Button size="xs" variant="outline" onClick={() => openZtcDashboardPage('cards')}>
                  {t('ztc.cards.openCommandCenter', 'Open Command Center')}
                </Button>
              </div>
            ) : (
              cards.map((card) => (
                <ZtcCardItem
                  key={`${card.ownerBotId}:${card.cardId}`}
                  card={card}
                  ownerLabel={bot?.name ?? card.ownerBotId}
                  compact
                  target={target}
                  onSelectDrillDown={(drillDown) => setActiveDrillDown({ card, drillDown })}
                  onChanged={() => void refresh()}
                />
              ))
            )}
          </>
        )}
      </div>
    </div>
  )
}
