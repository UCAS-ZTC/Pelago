// Compact summary banner inside New Bot dialog showing what the new bot automatically inherits from Pelago Shared Hub.
import { useEffect, useState } from 'react'
import { Layers } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { botHostTarget } from '@/lib/bot-hosts'
import { useAppStore } from '@/store/index'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { useGoogleHost } from './google/google-connect-client'
import { useMcpServers, useStableMcpTarget } from '../settings/mcp-servers/use-mcp-servers'
import {
  readZtcSharedHub,
  type ZtcSharedHubData
} from '../settings/bots/ztc-shared/ztc-shared-bot-client'

export function PelagoNewBotInheritanceBanner({
  hostId,
  onDismissDialog
}: {
  hostId: ExecutionHostId
  onDismissDialog?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const stableTarget = useStableMcpTarget(botHostTarget(hostId))
  const { list: mcpList } = useMcpServers(stableTarget)
  const google = useGoogleHost(stableTarget)
  const [hub, setHub] = useState<ZtcSharedHubData | null>(null)

  useEffect(() => {
    let live = true
    void readZtcSharedHub(stableTarget)
      .then((loaded) => {
        if (live) {
          setHub(loaded)
        }
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [stableTarget])

  const defaults = hub?.defaults
  const parts: string[] = []
  if (
    defaults?.defaultInheritSharedSoul !== false ||
    defaults?.defaultInheritSharedMemory !== false
  ) {
    parts.push(t('ztc.shared.newBotBanner.soulMemory', 'Company guidelines & memory'))
  }
  if (defaults?.defaultHostMcpEnabled !== false) {
    const mcpCount = mcpList?.servers.length ?? 0
    parts.push(
      mcpCount > 0
        ? t('ztc.shared.newBotBanner.hostMcp', '{{count}} connected tools', { count: mcpCount })
        : t('ztc.shared.newBotBanner.hostMcpAny', 'Connected tools on this computer')
    )
  }
  if (
    defaults?.defaultGoogleEnabled !== false &&
    google.status === 'ready' &&
    google.google.accounts.length > 0
  ) {
    parts.push(t('ztc.shared.newBotBanner.google', 'Google account'))
  }
  const skillCount = hub?.sharedSkills.length ?? 0
  if (defaults?.defaultInheritSharedSkills !== false && skillCount > 0) {
    parts.push(
      t('ztc.shared.newBotBanner.skills', '{{count}} shared skills', { count: skillCount })
    )
  }

  const handleCustomize = () => {
    onDismissDialog?.()
    useAppStore.getState().openZtcDashboardPage('shared', { sharedTab: 'defaults' })
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border/70 bg-muted/25 px-2.5 py-1.5 text-2xs text-muted-foreground">
      <div className="flex min-w-0 items-center gap-1.5">
        <Layers className="size-3.5 shrink-0 text-primary" />
        <span className="truncate">
          {t('ztc.shared.newBotBanner.prefix', 'Automatically gets: ')}
          <span className="text-foreground">{parts.join(' · ')}</span>
        </span>
      </div>
      <Button type="button" size="xs" variant="link-muted" onClick={handleCustomize}>
        {t('ztc.shared.newBotBanner.customize', 'Edit company defaults')}
      </Button>
    </div>
  )
}
