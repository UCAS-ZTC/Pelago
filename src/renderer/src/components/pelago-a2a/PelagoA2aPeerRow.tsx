// Single A2A peer row with Probe, zero-cost Ping, explicit Test Run, edit, toggle & delete controls.
import { Activity, Loader2, Pencil, RefreshCw, Send, Trash2 } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { useTranslate } from '@/i18n/use-translate'
import type { PelagoA2aPeerConfig } from '../../../../shared/pelago-a2a/pelago-a2a-contract'
import { formatA2aErrorMessage } from './pelago-a2a-peer-format'

export type PelagoA2aPeerBusyAction = 'probe' | 'ping' | 'test' | 'delete' | 'toggle'

export function PelagoA2aPeerRow(props: {
  peer: PelagoA2aPeerConfig
  disabled: boolean
  busyAction?: PelagoA2aPeerBusyAction | null
  onToggleEnabled: (enabled: boolean) => void
  onEdit: () => void
  onProbe: () => void
  onPing: () => void
  onTestRun: () => void
  onDelete: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const { peer, disabled, busyAction = null } = props

  return (
    <li className="flex flex-col gap-1.5 rounded-lg border bg-background p-3 text-2xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-semibold text-foreground">{peer.name}</span>
            {!peer.enabled ? (
              <Badge variant="secondary">
                <span>{t('pelago.common.disabled', 'Disabled')}</span>
              </Badge>
            ) : null}
            <Badge variant="outline">
              <span className="font-mono">{peer.peerId}</span>
            </Badge>
            {peer.hasToken ? (
              <Badge variant="secondary">
                <span className="font-mono">Bearer {peer.tokenTail}</span>
              </Badge>
            ) : null}
          </div>
          <div className="mt-0.5 truncate font-mono text-3xs text-muted-foreground">
            {peer.cardUrl}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <Switch
            checked={peer.enabled}
            disabled={disabled}
            aria-label={t('pelago.a2a.togglePeerEnabled', 'Enable team {{name}}', {
              name: peer.name
            })}
            onCheckedChange={props.onToggleEnabled}
          />
          <Button
            size="icon-xs"
            variant="ghost"
            disabled={disabled}
            aria-label={t('pelago.common.edit', 'Edit')}
            onClick={props.onEdit}
          >
            <Pencil className="size-3" aria-hidden />
          </Button>
          <Button size="xs" variant="outline" disabled={disabled} onClick={props.onProbe}>
            {busyAction === 'probe' ? (
              <Loader2 className="size-3 animate-spin motion-reduce:animate-none" aria-hidden />
            ) : (
              <RefreshCw className="size-3" aria-hidden />
            )}
            {t('pelago.a2a.probe', 'Check Skills')}
          </Button>
          <Button
            size="xs"
            variant="ghost"
            disabled={disabled}
            title={t(
              'pelago.a2a.pingZeroCostTooltip',
              'Checks that the other side can be reached. It does not run their model and costs nothing'
            )}
            onClick={props.onPing}
          >
            {busyAction === 'ping' ? (
              <Loader2 className="size-3 animate-spin motion-reduce:animate-none" aria-hidden />
            ) : (
              <Activity className="size-3" aria-hidden />
            )}
            {t('pelago.a2a.ping', 'Test')}
          </Button>
          <Button
            size="xs"
            variant="ghost"
            disabled={disabled || !peer.enabled}
            title={t(
              'pelago.a2a.testRunTooltip',
              "Run a remote workflow once (may use the other team's model credit)"
            )}
            onClick={props.onTestRun}
          >
            {busyAction === 'test' ? (
              <Loader2 className="size-3 animate-spin motion-reduce:animate-none" aria-hidden />
            ) : (
              <Send className="size-3" aria-hidden />
            )}
            {t('pelago.a2a.testRun', 'Test Run')}
          </Button>
          <Button
            size="icon-xs"
            variant="ghost"
            disabled={disabled}
            aria-label={t('pelago.common.delete', 'Delete')}
            onClick={props.onDelete}
          >
            {busyAction === 'delete' ? (
              <Loader2 className="size-3 animate-spin motion-reduce:animate-none" aria-hidden />
            ) : (
              <Trash2 className="size-3" aria-hidden />
            )}
          </Button>
        </div>
      </div>
      {peer.lastProbeError ? (
        (() => {
          const formatted = formatA2aErrorMessage(peer.lastProbeError, t)
          return (
            <div className="min-w-0 break-words text-3xs text-destructive">
              <div>{formatted.message}</div>
              {formatted.detail ? (
                <div className="mt-0.5 break-all font-mono opacity-80">{formatted.detail}</div>
              ) : null}
            </div>
          )
        })()
      ) : null}
      {peer.cachedCard && peer.cachedCard.skills.length > 0 ? (
        <div className="flex flex-wrap gap-1 pt-0.5">
          {peer.cachedCard.skills.map((s) => (
            <Badge key={s.id} variant="outline">
              <span className="font-mono">{s.id}</span>
            </Badge>
          ))}
        </div>
      ) : null}
    </li>
  )
}
