// Semantic status badge for Feishu / Telegram IM Bridge connection states.
import { Badge } from '@/components/ui/badge'
import { useTranslate } from '@/i18n/use-translate'
import type { ImBridgeConnectionState } from '../../../../shared/im-bridge/im-bridge-schemas'

export function PelagoImStatusBadge({
  state
}: {
  state: ImBridgeConnectionState
}): React.JSX.Element {
  const t = useTranslate()

  if (state === 'connected') {
    return <Badge variant="success">{t('pelago.imBridge.status.connected', 'Connected')}</Badge>
  }
  if (state === 'ready' || state === 'configured') {
    return <Badge variant="secondary">{t('pelago.imBridge.status.ready', 'Ready')}</Badge>
  }
  if (state === 'connecting') {
    return <Badge variant="warning">{t('pelago.imBridge.status.connecting', 'Connecting')}</Badge>
  }
  if (state === 'error') {
    return <Badge variant="destructive">{t('pelago.imBridge.status.error', 'Error')}</Badge>
  }
  if (state === 'disconnected') {
    return (
      <Badge variant="secondary">{t('pelago.imBridge.status.disconnected', 'Disconnected')}</Badge>
    )
  }
  return <Badge variant="outline">{t('pelago.imBridge.status.disabled', 'Disabled')}</Badge>
}
