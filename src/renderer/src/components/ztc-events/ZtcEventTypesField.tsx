// Built-in event type pills + custom topic input extracted from ZtcEventRuleEditorDialog.
import { X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useTranslate } from '@/i18n/use-translate'
import { ZTC_BUILT_IN_EVENT_TYPES } from '../../../../shared/ztc-events/ztc-event-types'
import { translateEventTriggerLabel } from './ZtcEventRulePresets'

const BUILT_IN_EVENT_TYPE_SET = new Set<string>(ZTC_BUILT_IN_EVENT_TYPES)

export function ZtcEventTypesField({
  eventTypes,
  customTopic,
  disabled,
  onToggleType,
  onCustomTopicChange,
  onAddCustomTopic
}: {
  eventTypes: readonly string[]
  customTopic: string
  disabled?: boolean
  onToggleType: (eventType: string) => void
  onCustomTopicChange: (next: string) => void
  onAddCustomTopic: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const customTopics = eventTypes.filter((type) => !BUILT_IN_EVENT_TYPE_SET.has(type))

  return (
    <div className="flex flex-col gap-1.5">
      <label className="text-xs font-medium text-foreground">
        {t('ztc.events.editor.whenTrigger', 'When Event Type Matches')}
      </label>
      <div className="flex flex-wrap gap-1">
        {ZTC_BUILT_IN_EVENT_TYPES.map((type) => (
          <Button
            key={type}
            size="xs"
            disabled={disabled}
            variant={eventTypes.includes(type) ? 'secondary' : 'outline'}
            title={type}
            onClick={() => onToggleType(type)}
          >
            {translateEventTriggerLabel(t, type)}
          </Button>
        ))}
        {customTopics.map((topic) => (
          <Button
            key={topic}
            size="xs"
            disabled={disabled}
            variant="secondary"
            onClick={() => onToggleType(topic)}
            aria-label={t('ztc.events.editor.removeTopicAria', 'Remove topic {{topic}}', {
              topic
            })}
          >
            <span>{topic}</span>
            <X className="size-3" />
          </Button>
        ))}
      </div>
      <div className="flex items-center gap-1.5 pt-1">
        <Input
          density="compact"
          disabled={disabled}
          value={customTopic}
          onChange={(e) => onCustomTopicChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              onAddCustomTopic()
            }
          }}
          placeholder={t(
            'ztc.events.editor.customTopicPlaceholder',
            'Custom topic or wildcard (e.g. local.webhook.deploy or local.webhook.*)'
          )}
        />
        <Button
          type="button"
          size="toolbar"
          variant="outline"
          disabled={disabled}
          onClick={onAddCustomTopic}
        >
          {t('ztc.events.editor.addTopic', 'Add Topic')}
        </Button>
      </div>
    </div>
  )
}
