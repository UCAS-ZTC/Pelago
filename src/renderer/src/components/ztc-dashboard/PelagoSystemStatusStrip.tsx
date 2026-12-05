// Single quiet horizontal status strip merging host readiness & live event counts on Pelago Home.
import { useState } from 'react'
import { Bot as BotIcon, Crown, Globe, Play, Plug, Sparkles, Zap } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useGoogleHost } from '@/components/bots/google/google-connect-client'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { useTranslate } from '@/i18n/use-translate'
import { runWithFinally } from '@/lib/run-with-finally'
import { useAppStore } from '@/store/index'
import type { ZtcDashboardSection } from '@/store/slices/ui/ui-slice-contract-core'
import { usePelagoOrgTerminology } from '../pelago-org/pelago-org-display'
import { useMcpServers, useStableMcpTarget } from '../settings/mcp-servers/use-mcp-servers'
import { emitZtcEvent } from '../ztc-events/ztc-events-client'
import type { ZtcCardsRuntimeTarget } from './ztc-cards-client'

export function PelagoSystemStatusStrip({
  hostId,
  target,
  botCount,
  chiefName,
  pendingApprovalCount,
  activeRuleCount,
  recentEventCount,
  onNavigateSection,
  onOpenWelcome
}: {
  hostId?: string
  target: ZtcCardsRuntimeTarget
  botCount: number
  chiefName: string | null
  pendingApprovalCount: number
  activeRuleCount: number
  recentEventCount: number
  onNavigateSection: (section: ZtcDashboardSection) => void
  onOpenWelcome: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const terms = usePelagoOrgTerminology(undefined, hostId)
  const stableTarget = useStableMcpTarget(target)
  const { list: mcpList } = useMcpServers(stableTarget)
  const google = useGoogleHost(stableTarget)
  const [emitting, setEmitting] = useState(false)

  const mcpLoading = mcpList === null
  const mcpCount = mcpList?.servers.length ?? 0
  const googleLoading = google.status === 'loading'
  const googleReady = google.status === 'ready' && google.google.accounts.length > 0

  const webClient = isWebClientLocation()
  const openBotSettings = () => {
    if (webClient) {
      onNavigateSection('shared')
      return
    }
    const { openSettingsTarget, openSettingsPage } = useAppStore.getState()
    openSettingsTarget({ pane: 'bots', repoId: null, hostScope: stableTarget })
    openSettingsPage()
  }

  const sendTestEvent = async () => {
    setEmitting(true)
    await runWithFinally(
      async () => {
        try {
          await emitZtcEvent(
            {
              type: 'custom.pelago.pulse_ping',
              subject: 'pelago-home',
              payload: { result: { ok: true, score: 96, source: 'home-status-strip' } }
            },
            stableTarget
          )
          toast.success(
            t('ztc.commandCenter.pulse.testEmitted', 'Test event emitted to the live stream.')
          )
        } catch (err) {
          toast.error(
            err instanceof Error
              ? err.message
              : t('ztc.commandCenter.pulse.testEmitFailed', 'Failed to emit test event.')
          )
        }
      },
      () => setEmitting(false)
    )
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/20 px-3 py-1.5">
      <div className="flex flex-wrap items-center gap-1">
        <Button size="xs" variant="ghost" onClick={() => onNavigateSection('org')}>
          <Crown
            className={chiefName ? 'size-3.5 text-ztc-chart-3' : 'size-3.5 text-muted-foreground'}
          />
          <span>
            {chiefName
              ? t('ztc.commandCenter.readiness.chiefReady', '{{label}}: {{name}}', {
                  label: terms.chiefLabel,
                  name: chiefName
                })
              : t('ztc.commandCenter.readiness.assignChief', 'Assign {{label}}', {
                  label: terms.chiefLabel
                })}
          </span>
          {pendingApprovalCount > 0 ? (
            <Badge variant="default">
              {pendingApprovalCount}
              <span className="sr-only">
                {` ${t('ztc.org.strip.pending', '{{count}} pending approval', {
                  count: pendingApprovalCount
                })}`}
              </span>
            </Badge>
          ) : null}
        </Button>

        <Button size="xs" variant="ghost" onClick={() => onNavigateSection('shared')}>
          <BotIcon className="size-3.5 text-primary" />
          <span>
            {t('ztc.commandCenter.readiness.bots', '{{count}} Bots', { count: botCount })}
          </span>
        </Button>

        <Button size="xs" variant="ghost" onClick={() => onNavigateSection('integrations')}>
          <Plug
            className={mcpLoading ? 'size-3.5 text-muted-foreground' : 'size-3.5 text-ztc-chart-2'}
          />
          <span>
            {mcpLoading
              ? t('ztc.commandCenter.readiness.loadingMcp', 'Loading MCP…')
              : t('ztc.commandCenter.readiness.sharedMcp', '{{count}} Shared MCPs', {
                  count: mcpCount
                })}
          </span>
        </Button>

        <Button size="xs" variant="ghost" onClick={openBotSettings}>
          <Globe
            className={googleReady ? 'size-3.5 text-ztc-chart-2' : 'size-3.5 text-muted-foreground'}
          />
          <span>
            {googleLoading
              ? t('ztc.commandCenter.readiness.loadingGoogle', 'Checking Google…')
              : googleReady
                ? t('ztc.commandCenter.readiness.googleReady', 'Google Shared Ready')
                : t('ztc.commandCenter.readiness.googleUnconfigured', 'Google Not Connected')}
          </span>
        </Button>

        <Button size="xs" variant="ghost" onClick={() => onNavigateSection('events')}>
          <Zap className="size-3.5 text-ztc-chart-3" />
          <span>
            {t('ztc.home.status.rulesAndEvents', '{{rules}} Rules · {{events}} Recent Events', {
              rules: activeRuleCount,
              events: recentEventCount
            })}
          </span>
        </Button>
      </div>

      <div className="flex items-center gap-1">
        <Button size="xs" variant="ghost" disabled={emitting} onClick={() => void sendTestEvent()}>
          <Play className="size-3" />
          <span>{t('ztc.commandCenter.pulse.emitTest', 'Send Test Event')}</span>
        </Button>
        <Button size="xs" variant="ghost" onClick={onOpenWelcome}>
          <Sparkles className="size-3" />
          <span>{t('ztc.commandCenter.guide.replayWelcome', 'Replay Welcome Tour')}</span>
        </Button>
      </div>
    </div>
  )
}
