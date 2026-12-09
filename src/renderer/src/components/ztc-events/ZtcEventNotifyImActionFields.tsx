// Action-specific fields for Event Engine `notify_im` routes (Owner DM notifications).
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { useTranslate } from '@/i18n/use-translate'
import type { ZtcEventRouteAction } from '../../../../shared/ztc-events/ztc-event-types'

type NotifyImAction = Extract<ZtcEventRouteAction, { kind: 'notify_im' }>
type ChannelScope = 'all' | 'feishu' | 'telegram'

const NOTIFY_IM_VARS = [
  '{{event.type}}',
  '{{subject}}',
  '{{result.status}}',
  '{{result.summary}}',
  '{{result.error}}',
  '{{payload.title}}'
] as const

function scopeFromChannels(channels: NotifyImAction['channels']): ChannelScope {
  if (!channels || channels.length === 0 || channels.length >= 2) {
    return 'all'
  }
  return channels[0] === 'feishu' ? 'feishu' : 'telegram'
}

export function ZtcEventNotifyImActionFields({
  action,
  onChange
}: {
  action: NotifyImAction
  onChange: (next: NotifyImAction) => void
}): React.JSX.Element {
  const t = useTranslate()
  const scope = scopeFromChannels(action.channels)
  const severity = action.severity ?? 'info'

  const appendVar = (token: string) => {
    const sep =
      action.messageTemplate.length > 0 && !action.messageTemplate.endsWith(' ') ? ' ' : ''
    onChange({ ...action, messageTemplate: `${action.messageTemplate}${sep}${token}` })
  }

  return (
    <div className="flex flex-col gap-1.5" data-pelago-event-notify-im-fields="">
      <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
        <Select
          value={scope}
          onValueChange={(val) => {
            if (val === 'all') {
              onChange({ ...action, channels: undefined })
            } else if (val === 'feishu' || val === 'telegram') {
              onChange({ ...action, channels: [val] })
            }
          }}
        >
          <SelectTrigger
            size="sm"
            density="compact"
            className="w-full"
            aria-label={t('ztc.events.editor.route.imChannelsLabel', 'IM channels')}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">
              {t('ztc.events.editor.route.imChannelsAll', 'All paired IM channels')}
            </SelectItem>
            <SelectItem value="feishu">
              {t('ztc.events.editor.route.imChannelsFeishu', 'Feishu / Lark only')}
            </SelectItem>
            <SelectItem value="telegram">
              {t('ztc.events.editor.route.imChannelsTelegram', 'Telegram only')}
            </SelectItem>
          </SelectContent>
        </Select>

        <Select
          value={severity}
          onValueChange={(val) => {
            if (val === 'info' || val === 'warning' || val === 'critical') {
              onChange({ ...action, severity: val })
            }
          }}
        >
          <SelectTrigger
            size="sm"
            density="compact"
            className="w-full"
            aria-label={t('ztc.events.editor.route.imSeverityLabel', 'Severity')}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="info">
              {t('ztc.events.editor.route.imSeverityInfo', 'Info (blue)')}
            </SelectItem>
            <SelectItem value="warning">
              {t('ztc.events.editor.route.imSeverityWarning', 'Warning (orange)')}
            </SelectItem>
            <SelectItem value="critical">
              {t('ztc.events.editor.route.imSeverityCritical', 'Critical (red)')}
            </SelectItem>
          </SelectContent>
        </Select>
      </div>

      <Input
        density="compact"
        aria-label={t(
          'ztc.events.editor.route.imTitlePlaceholder',
          'Card title template (optional)'
        )}
        value={action.titleTemplate ?? ''}
        onChange={(e) => onChange({ ...action, titleTemplate: e.target.value || undefined })}
        placeholder={t(
          'ztc.events.editor.route.imTitlePlaceholder',
          'Card title template (optional)'
        )}
      />

      <Textarea
        rows={2}
        aria-label={t(
          'ztc.events.editor.route.imMessagePlaceholder',
          'Message template sent to owner DM (supports {{result.*}}, {{payload.*}})'
        )}
        value={action.messageTemplate}
        onChange={(e) => onChange({ ...action, messageTemplate: e.target.value })}
        placeholder={t(
          'ztc.events.editor.route.imMessagePlaceholder',
          'Message template sent to owner DM (supports {{result.*}}, {{payload.*}})'
        )}
      />

      <div className="flex flex-wrap items-center gap-1">
        <span className="text-2xs text-muted-foreground">
          {t('ztc.events.editor.route.insertVar', 'Insert:')}
        </span>
        {NOTIFY_IM_VARS.map((token) => (
          <Button
            key={token}
            type="button"
            size="xs"
            variant="ghost"
            onClick={() => appendVar(token)}
          >
            <code className="text-2xs">{token}</code>
          </Button>
        ))}
      </div>
    </div>
  )
}
