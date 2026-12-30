// Action-specific fields and live pickers (Bots, Cards/Series, Automations, SOP Pipelines, template variable chips) for event routes.
import { AlertTriangle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { useTranslate } from '@/i18n/use-translate'
import type { Automation } from '../../../../shared/automations/automation-definition'
import type { Bot } from '../../../../shared/bot-types'
import { findChiefBot, resolveEscalationTargetBot } from '../../../../shared/ztc-bots/pelago-org-tree'
import type { PelagoPipelineDefinition } from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import type { ZtcCardRecord } from '../../../../shared/ztc-cards/ztc-card-types'
import { isDynamicEventBotTarget } from '../../../../shared/ztc-events/ztc-event-rule-targets'
import type { ZtcEventRouteAction } from '../../../../shared/ztc-events/ztc-event-types'
import { MoreSettings } from '../automations/MoreSettings'
import { ZtcEventNotifyImActionFields } from './ZtcEventNotifyImActionFields'
import { ZtcEventRunCommandActionFields } from './ZtcEventRunCommandActionFields'
import { ZtcEventRunPipelineActionFields } from './ZtcEventRunPipelineActionFields'
import type { ZtcEventsRpcTarget } from './ztc-events-client'

/** What the instruction can quote, by the name people know it. */
const TEMPLATE_VAR_CHIPS = [
  { token: '{{result.summary}}', key: 'ztc.events.editor.route.varSummary', fallback: 'summary' },
  { token: '{{result.outputPreview}}', key: 'ztc.events.editor.route.varReply', fallback: 'start of the reply' },
  { token: '{{result.score}}', key: 'ztc.events.editor.route.varScore', fallback: 'score' },
  { token: '{{payload.actor.name}}', key: 'ztc.events.editor.route.varEmployee', fallback: 'employee' },
  { token: '{{payload.actor.managerName}}', key: 'ztc.events.editor.route.varManager', fallback: 'manager' }
] as const

function extractSeriesForCard(cards: readonly ZtcCardRecord[], cardId: string): { id: string; name: string }[] {
  const card = cards.find((entry) => entry.cardId === cardId)
  if (!card) {
    return []
  }
  const seen = new Set<string>()
  const result: { id: string; name: string }[] = []
  for (const block of card.blocks) {
    if (block.type !== 'chart') {
      continue
    }
    for (const s of block.series) {
      if (!seen.has(s.id)) {
        seen.add(s.id)
        result.push({ id: s.id, name: s.name })
      }
    }
  }
  return result
}

function CardPickerSelect({
  cards,
  cardId,
  placeholder,
  onSelect
}: {
  cards: readonly ZtcCardRecord[]
  cardId: string
  placeholder: string
  onSelect: (cardId: string) => void
}): React.JSX.Element {
  const matched = cards.some((c) => c.cardId === cardId)
  return (
    <Select value={matched ? cardId : undefined} onValueChange={onSelect}>
      <SelectTrigger size="sm" density="compact" className="w-full" aria-label={placeholder}>
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        {cards.map((card) => (
          <SelectItem key={`${card.ownerBotId}:${card.cardId}`} value={card.cardId}>
            {card.title} ({card.cardId})
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

export function ZtcEventRouteActionFields({
  action,
  bots,
  cards,
  automations,
  eventTypes,
  pipelines,
  pipelinesLoaded,
  target,
  onChange,
  onMigrateBareTopics
}: {
  action: ZtcEventRouteAction
  bots: readonly Bot[]
  cards: readonly ZtcCardRecord[]
  automations: readonly Automation[]
  eventTypes?: readonly string[]
  pipelines?: readonly PelagoPipelineDefinition[]
  pipelinesLoaded?: boolean
  target?: ZtcEventsRpcTarget
  onChange: (next: ZtcEventRouteAction) => void
  onMigrateBareTopics?: () => void
}): React.JSX.Element {
  const t = useTranslate()

  if (action.kind === 'wake_bot') {
    const isDynamic = isDynamicEventBotTarget(action.botId)
    const botMissing =
      Boolean(action.botId) && !isDynamic && !bots.some((entry) => entry.id === action.botId)
    const noChiefAssigned = action.botId === '$chief' && !findChiefBot(bots)
    const noManagerAssigned =
      action.botId === '$manager' && !bots.some((bot) => resolveEscalationTargetBot(bots, bot.id) !== null)
    const appendVar = (token: string) => {
      const sep =
        action.promptTemplate.length > 0 && !action.promptTemplate.endsWith(' ') ? ' ' : ''
      onChange({ ...action, promptTemplate: `${action.promptTemplate}${sep}${token}` })
    }
    return (
      <div className="flex flex-col gap-1.5">
        <Select
          value={botMissing ? undefined : action.botId || undefined}
          onValueChange={(botId) => onChange({ ...action, botId })}
        >
          <SelectTrigger
            size="sm"
            density="compact"
            className="w-full"
            aria-label={t('ztc.events.editor.route.selectBot', 'Choose an employee…')}
          >
            <SelectValue
              placeholder={t('ztc.events.editor.route.selectBot', 'Choose an employee…')}
            />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="$manager">
              {t('ztc.events.editor.route.dynamicManager', 'The direct manager of whoever it concerns')}
            </SelectItem>
            <SelectItem value="$chief">
              {t('ztc.events.editor.route.dynamicChief', 'Chief of Staff')}
            </SelectItem>
            {bots.map((bot) => (
              <SelectItem key={bot.id} value={bot.id}>
                {bot.paused
                  ? t('ztc.events.editor.route.pausedBot', '{{name}} (paused)', { name: bot.name })
                  : bot.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {botMissing ? (
          <div className="flex items-center gap-1 text-2xs text-destructive">
            <AlertTriangle className="size-3 shrink-0" />
            <span>
              {t(
                'ztc.events.editor.route.missingBotWarning',
                'This employee is no longer here. Choose someone else.',
                { id: action.botId }
              )}
            </span>
          </div>
        ) : null}
        {bots.some((bot) => bot.id === action.botId && bot.paused) ? (
          <div className="flex items-center gap-1 text-2xs text-ztc-chart-3">
            <AlertTriangle className="size-3 shrink-0" />
            <span>
              {t(
                'ztc.events.editor.route.pausedBotWarning',
                'This employee is paused and will not answer. Choose someone else, or let them work again.'
              )}
            </span>
          </div>
        ) : null}
        {noChiefAssigned ? (
          <div className="flex items-center gap-1 text-2xs text-ztc-chart-3">
            <AlertTriangle className="size-3 shrink-0" />
            <span>
              {t(
                'ztc.events.editor.route.noChiefWarning',
                'There is no Chief of Staff yet. Appoint one in Organization before choosing this.'
              )}
            </span>
          </div>
        ) : null}
        {noManagerAssigned ? (
          <div className="flex items-center gap-1 text-2xs text-ztc-chart-3">
            <AlertTriangle className="size-3 shrink-0" />
            <span>
              {t(
                'ztc.events.target.noManagerNotice',
                'No direct manager is set up yet, so this rule will not wake anyone until a manager or Chief of Staff is assigned.'
              )}
            </span>
          </div>
        ) : null}
        <Textarea
          rows={2}
          aria-label={t(
            'ztc.events.editor.route.promptPlaceholder',
            'Tell the employee what to do'
          )}
          value={action.promptTemplate}
          onChange={(e) => onChange({ ...action, promptTemplate: e.target.value })}
          placeholder={t(
            'ztc.events.editor.route.promptPlaceholder',
            'Tell the employee what to do'
          )}
        />
        <p className="text-2xs text-muted-foreground">
          {t(
            'ztc.events.editor.route.factsAdded',
            'What happened is added below your words automatically.'
          )}
        </p>
        <MoreSettings label={t('ztc.events.editor.route.insertVar', 'Quote a detail in your words')}>
          <div className="flex flex-wrap items-center gap-1">
            {TEMPLATE_VAR_CHIPS.map(({ token, key, fallback }) => (
              <Button
                key={token}
                type="button"
                size="xs"
                variant="outline"
                title={token}
                onClick={() => appendVar(token)}
              >
                {t(key, fallback)}
              </Button>
            ))}
          </div>
        </MoreSettings>
      </div>
    )
  }

  if (action.kind === 'patch_card') {
    const seriesOptions = extractSeriesForCard(cards, action.cardId)
    const selectCardPh = t('ztc.events.editor.route.selectCard', 'Pick existing card…')
    const selectSeriesPh = t('ztc.events.editor.route.selectSeries', 'Pick chart series…')
    const cardIdPh = t('ztc.events.editor.route.cardIdPlaceholder', 'Target cardId')
    const seriesIdPh = t('ztc.events.editor.route.seriesIdPlaceholder', 'Chart seriesId')
    const xPh = t('ztc.events.editor.route.xTemplatePlaceholder', 'xTemplate (e.g. {{payload.runId}})')
    const yPh = t('ztc.events.editor.route.yPathPlaceholder', 'yPath (e.g. result.score)')
    return (
      <div className="flex flex-col gap-1.5">
        {cards.length > 0 ? (
          <div className={seriesOptions.length > 0 ? 'grid grid-cols-1 gap-1.5 sm:grid-cols-2' : 'flex flex-col'}>
            <CardPickerSelect
              cards={cards}
              cardId={action.cardId}
              placeholder={selectCardPh}
              onSelect={(cardId) => {
                const nextSeries = extractSeriesForCard(cards, cardId)
                onChange({ ...action, cardId, ...(nextSeries[0] ? { seriesId: nextSeries[0].id } : {}) })
              }}
            />
            {seriesOptions.length > 0 ? (
              <Select
                value={seriesOptions.some((s) => s.id === action.seriesId) ? action.seriesId : undefined}
                onValueChange={(seriesId) => onChange({ ...action, seriesId })}
              >
                <SelectTrigger size="sm" density="compact" className="w-full" aria-label={selectSeriesPh}>
                  <SelectValue placeholder={selectSeriesPh} />
                </SelectTrigger>
                <SelectContent>
                  {seriesOptions.map((s) => (
                    <SelectItem key={s.id} value={s.id}>
                      {s.name} ({s.id})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : null}
          </div>
        ) : null}
        <MoreSettings>
          <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
            <Input density="compact" aria-label={cardIdPh} value={action.cardId} onChange={(e) => onChange({ ...action, cardId: e.target.value })} placeholder={cardIdPh} />
            <Input density="compact" aria-label={seriesIdPh} value={action.seriesId} onChange={(e) => onChange({ ...action, seriesId: e.target.value })} placeholder={seriesIdPh} />
            <Input density="compact" aria-label={xPh} value={action.xTemplate} onChange={(e) => onChange({ ...action, xTemplate: e.target.value })} placeholder={xPh} />
            <Input density="compact" aria-label={yPh} value={action.yPath} onChange={(e) => onChange({ ...action, yPath: e.target.value })} placeholder={yPh} />
          </div>
        </MoreSettings>
      </div>
    )
  }

  if (action.kind === 'upsert_card') {
    const selectCardPh = t('ztc.events.editor.route.selectCard', 'Pick existing card…')
    const cardIdPh = t('ztc.events.editor.route.cardIdPlaceholder', 'Target cardId')
    const titlePh = t('ztc.events.editor.route.titleTemplatePlaceholder', 'Card title')
    const mdPh = t('ztc.events.editor.route.markdownTemplatePlaceholder', 'Card text')
    return (
      <div className="flex flex-col gap-1.5">
        {cards.length > 0 ? (
          <CardPickerSelect
            cards={cards}
            cardId={action.cardId}
            placeholder={selectCardPh}
            onSelect={(cardId) => onChange({ ...action, cardId })}
          />
        ) : null}
        <Input density="compact" aria-label={titlePh} value={action.titleTemplate} onChange={(e) => onChange({ ...action, titleTemplate: e.target.value })} placeholder={titlePh} />
        <Textarea rows={2} aria-label={mdPh} value={action.markdownTemplate} onChange={(e) => onChange({ ...action, markdownTemplate: e.target.value })} placeholder={mdPh} />
        <MoreSettings>
          <Input density="compact" aria-label={cardIdPh} value={action.cardId} onChange={(e) => onChange({ ...action, cardId: e.target.value })} placeholder={cardIdPh} />
        </MoreSettings>
      </div>
    )
  }

  if (action.kind === 'run_automation') {
    const matchingAuto = automations.find((a) => a.id === action.automationId)
    const selectAutoPh = t('ztc.events.editor.route.selectAutomation', 'Choose a scheduled task…')
    const autoIdPh = t('ztc.events.editor.route.automationIdPlaceholder', 'Scheduled task ID (automationId)')
    return (
      <div className="flex flex-col gap-1.5">
        {automations.length > 0 ? (
          <Select
            value={matchingAuto ? action.automationId : undefined}
            onValueChange={(automationId) => onChange({ ...action, automationId })}
          >
            <SelectTrigger size="sm" density="compact" className="w-full" aria-label={selectAutoPh}>
              <SelectValue placeholder={selectAutoPh} />
            </SelectTrigger>
            <SelectContent>
              {automations.map((auto) => (
                <SelectItem key={auto.id} value={auto.id}>
                  {auto.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : null}
        {automations.length === 0 || (action.automationId && !matchingAuto) ? (
          <Input density="compact" aria-label={autoIdPh} value={action.automationId} onChange={(e) => onChange({ ...action, automationId: e.target.value })} placeholder={autoIdPh} />
        ) : null}
      </div>
    )
  }

  if (action.kind === 'run_command') {
    return <ZtcEventRunCommandActionFields action={action} onChange={onChange} />
  }

  if (action.kind === 'notify_im') {
    return <ZtcEventNotifyImActionFields action={action} onChange={onChange} />
  }
  if (action.kind === 'run_pipeline') {
    return (
      <ZtcEventRunPipelineActionFields
        action={action}
        eventTypes={eventTypes}
        pipelines={pipelines}
        pipelinesLoaded={pipelinesLoaded}
        target={target}
        onChange={onChange}
        onMigrateBareTopics={onMigrateBareTopics}
      />
    )
  }
  const chainedPlaceholder = t('ztc.events.editor.route.chainedEventPlaceholder', 'Name of the event to send, for example deploy.ready')
  return <Input density="compact" aria-label={chainedPlaceholder} value={action.eventType} onChange={(e) => onChange({ ...action, eventType: e.target.value })} placeholder={chainedPlaceholder} />
}
