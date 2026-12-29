// "When?": the events people choose most, every other one behind a button, and names of their own.
import { useState } from 'react'
import { X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useTranslate } from '@/i18n/use-translate'
import { ZTC_BUILT_IN_EVENT_TYPES } from '../../../../shared/ztc-events/ztc-event-types'
import { translateEventTriggerLabel } from './ZtcEventRulePresets'

const BUILT_IN_EVENT_TYPE_SET = new Set<string>(ZTC_BUILT_IN_EVENT_TYPES)

const COMMON_EVENT_TYPES = new Set<string>([
  'automation.failed',
  'automation.completed',
  'delegation.failed',
  'delegation.stalled',
  'delegation.batch.completed',
  'bot.turn.failed',
  'worker.failed',
  'pipeline.run.failed',
  'pipeline.run.completed',
  'local.webhook'
])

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
  const [showAll, setShowAll] = useState(false)
  const customTopics = eventTypes.filter((type) => !BUILT_IN_EVENT_TYPE_SET.has(type))
  const shown = ZTC_BUILT_IN_EVENT_TYPES.filter(
    (type) => showAll || COMMON_EVENT_TYPES.has(type) || eventTypes.includes(type)
  )

  return (
    <div className="flex flex-col gap-1.5">
      <label className="text-xs font-medium text-foreground">
        {t('ztc.events.editor.whenTrigger', '1. When? (you can choose several)')}
      </label>
      <div className="flex flex-wrap gap-1">
        {shown.map((type) => (
          <Button
            key={type}
            size="xs"
            disabled={disabled}
            variant={eventTypes.includes(type) ? 'secondary' : 'outline'}
            aria-pressed={eventTypes.includes(type)}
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
        <Button
          type="button"
          size="xs"
          variant="ghost"
          aria-expanded={showAll}
          onClick={() => setShowAll((value) => !value)}
        >
          {showAll
            ? t('ztc.events.editor.fewerTypes', 'Show fewer')
            : t('ztc.events.editor.moreTypes', 'More…')}
        </Button>
      </div>
      {showAll ? (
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
              'A name your own program sends, for example local.webhook.deploy'
            )}
          />
          <Button
            type="button"
            size="toolbar"
            variant="outline"
            disabled={disabled}
            onClick={onAddCustomTopic}
          >
            {t('ztc.events.editor.addTopic', 'Add')}
          </Button>
        </div>
      ) : null}
    </div>
  )
}
