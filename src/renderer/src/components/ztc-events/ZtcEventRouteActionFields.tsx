// Action-specific fields and live pickers (Bots, Cards/Series, Automations, template variable chips) for event routes.
import { AlertTriangle } from 'lucide-react'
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
import type { Automation } from '../../../../shared/automations/automation-definition'
import type { Bot } from '../../../../shared/bot-types'
import { findChiefBot } from '../../../../shared/ztc-bots/pelago-org-tree'
import type { ZtcCardRecord } from '../../../../shared/ztc-cards/ztc-card-types'
import type { ZtcEventRouteAction } from '../../../../shared/ztc-events/ztc-event-types'
import { ZtcEventNotifyImActionFields } from './ZtcEventNotifyImActionFields'

const TEMPLATE_VAR_CHIPS = [
  '{{result.status}}',
  '{{result.score}}',
  '{{result.summary}}',
  '{{result.outputPreview}}',
  '{{payload.actor.name}}',
  '{{payload.actor.managerName}}',
  '{{payload.delegationId}}',
  '{{payload.runId}}'
] as const

function extractSeriesForCard(
  cards: readonly ZtcCardRecord[],
  cardId: string
): { id: string; name: string }[] {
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

export function ZtcEventRouteActionFields({
  action,
  bots,
  cards,
  automations,
  onChange
}: {
  action: ZtcEventRouteAction
  bots: readonly Bot[]
  cards: readonly ZtcCardRecord[]
  automations: readonly Automation[]
  onChange: (next: ZtcEventRouteAction) => void
}): React.JSX.Element {
  const t = useTranslate()

  if (action.kind === 'wake_bot') {
    const isDynamic = action.botId === '$manager' || action.botId === '$chief'
    const botMissing =
      Boolean(action.botId) && !isDynamic && !bots.some((entry) => entry.id === action.botId)
    const noChiefAssigned = action.botId === '$chief' && !findChiefBot(bots)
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
            aria-label={t('ztc.events.editor.route.selectBot', 'Select target bot…')}
          >
            <SelectValue
              placeholder={t('ztc.events.editor.route.selectBot', 'Select target bot…')}
            />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="$manager">
              {t('ztc.events.editor.route.dynamicManager', '$manager — Direct Active Manager')}
            </SelectItem>
            <SelectItem value="$chief">
              {t('ztc.events.editor.route.dynamicChief', '$chief — Chief of Staff')}
            </SelectItem>
            {bots.map((bot) => (
              <SelectItem key={bot.id} value={bot.id}>
                {bot.name}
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
                'Previous target bot ({{id}}) no longer exists. Pick a new target.',
                { id: action.botId }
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
                'No Chief of Staff is assigned yet. Assign one in "Org & Governance" so $chief resolves.'
              )}
            </span>
          </div>
        ) : null}
        <Textarea
          rows={2}
          aria-label={t(
            'ztc.events.editor.route.promptPlaceholder',
            'Instruction template (supports {{result.*}}, {{payload.*}})'
          )}
          value={action.promptTemplate}
          onChange={(e) => onChange({ ...action, promptTemplate: e.target.value })}
          placeholder={t(
            'ztc.events.editor.route.promptPlaceholder',
            'Instruction template (supports {{result.*}}, {{payload.*}})'
          )}
        />
        <div className="flex flex-wrap items-center gap-1">
          <span className="text-2xs text-muted-foreground">
            {t('ztc.events.editor.route.insertVar', 'Insert:')}
          </span>
          {TEMPLATE_VAR_CHIPS.map((token) => (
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

  if (action.kind === 'patch_card') {
    const seriesOptions = extractSeriesForCard(cards, action.cardId)
    const matchingCard = cards.find((c) => c.cardId === action.cardId)
    const selectCardPh = t('ztc.events.editor.route.selectCard', 'Pick existing card…')
    const selectSeriesPh = t('ztc.events.editor.route.selectSeries', 'Pick chart series…')
    const cardIdPh = t('ztc.events.editor.route.cardIdPlaceholder', 'Target cardId')
    const seriesIdPh = t('ztc.events.editor.route.seriesIdPlaceholder', 'Chart seriesId')
    const xPh = t(
      'ztc.events.editor.route.xTemplatePlaceholder',
      'xTemplate (e.g. {{payload.runId}})'
    )
    const yPh = t('ztc.events.editor.route.yPathPlaceholder', 'yPath (e.g. result.score)')
    return (
      <div className="flex flex-col gap-1.5">
        {cards.length > 0 ? (
          <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
            <Select
              value={matchingCard ? action.cardId : undefined}
              onValueChange={(cardId) => {
                const nextSeries = extractSeriesForCard(cards, cardId)
                onChange({
                  ...action,
                  cardId,
                  ...(nextSeries[0] ? { seriesId: nextSeries[0].id } : {})
                })
              }}
            >
              <SelectTrigger
                size="sm"
                density="compact"
                className="w-full"
                aria-label={selectCardPh}
              >
                <SelectValue placeholder={selectCardPh} />
              </SelectTrigger>
              <SelectContent>
                {cards.map((card) => (
                  <SelectItem key={`${card.ownerBotId}:${card.cardId}`} value={card.cardId}>
                    {card.title} ({card.cardId})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {seriesOptions.length > 0 ? (
              <Select
                value={
                  seriesOptions.some((s) => s.id === action.seriesId) ? action.seriesId : undefined
                }
                onValueChange={(seriesId) => onChange({ ...action, seriesId })}
              >
                <SelectTrigger
                  size="sm"
                  density="compact"
                  className="w-full"
                  aria-label={selectSeriesPh}
                >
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
            ) : (
              <Input
                density="compact"
                aria-label={seriesIdPh}
                value={action.seriesId}
                onChange={(e) => onChange({ ...action, seriesId: e.target.value })}
                placeholder={seriesIdPh}
              />
            )}
          </div>
        ) : null}

        <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
          <Input
            density="compact"
            aria-label={cardIdPh}
            value={action.cardId}
            onChange={(e) => onChange({ ...action, cardId: e.target.value })}
            placeholder={cardIdPh}
          />
          <Input
            density="compact"
            aria-label={seriesIdPh}
            value={action.seriesId}
            onChange={(e) => onChange({ ...action, seriesId: e.target.value })}
            placeholder={seriesIdPh}
          />
          <Input
            density="compact"
            aria-label={xPh}
            value={action.xTemplate}
            onChange={(e) => onChange({ ...action, xTemplate: e.target.value })}
            placeholder={xPh}
          />
          <Input
            density="compact"
            aria-label={yPh}
            value={action.yPath}
            onChange={(e) => onChange({ ...action, yPath: e.target.value })}
            placeholder={yPh}
          />
        </div>
      </div>
    )
  }

  if (action.kind === 'upsert_card') {
    const matchingCard = cards.find((c) => c.cardId === action.cardId)
    const selectCardPh = t('ztc.events.editor.route.selectCard', 'Pick existing card…')
    const cardIdPh = t('ztc.events.editor.route.cardIdPlaceholder', 'Target cardId')
    const titlePh = t('ztc.events.editor.route.titleTemplatePlaceholder', 'titleTemplate')
    const mdPh = t('ztc.events.editor.route.markdownTemplatePlaceholder', 'markdownTemplate')
    return (
      <div className="flex flex-col gap-1.5">
        {cards.length > 0 ? (
          <Select
            value={matchingCard ? action.cardId : undefined}
            onValueChange={(cardId) => onChange({ ...action, cardId })}
          >
            <SelectTrigger size="sm" density="compact" className="w-full" aria-label={selectCardPh}>
              <SelectValue placeholder={selectCardPh} />
            </SelectTrigger>
            <SelectContent>
              {cards.map((card) => (
                <SelectItem key={`${card.ownerBotId}:${card.cardId}`} value={card.cardId}>
                  {card.title} ({card.cardId})
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : null}
        <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
          <Input
            density="compact"
            aria-label={cardIdPh}
            value={action.cardId}
            onChange={(e) => onChange({ ...action, cardId: e.target.value })}
            placeholder={cardIdPh}
          />
          <Input
            density="compact"
            aria-label={titlePh}
            value={action.titleTemplate}
            onChange={(e) => onChange({ ...action, titleTemplate: e.target.value })}
            placeholder={titlePh}
          />
        </div>
        <Textarea
          rows={2}
          aria-label={mdPh}
          value={action.markdownTemplate}
          onChange={(e) => onChange({ ...action, markdownTemplate: e.target.value })}
          placeholder={mdPh}
        />
      </div>
    )
  }

  if (action.kind === 'run_automation') {
    const matchingAuto = automations.find((a) => a.id === action.automationId)
    const selectAutoPh = t('ztc.events.editor.route.selectAutomation', 'Select routine…')
    const autoIdPh = t('ztc.events.editor.route.automationIdPlaceholder', 'Target automationId')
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
        <Input
          density="compact"
          aria-label={autoIdPh}
          value={action.automationId}
          onChange={(e) => onChange({ ...action, automationId: e.target.value })}
          placeholder={autoIdPh}
        />
      </div>
    )
  }

  if (action.kind === 'run_command') {
    const cmdPlaceholder = t('ztc.events.editor.route.commandPlaceholder', 'Command template')
    const nextPlaceholder = t(
      'ztc.events.editor.route.followUpEventPlaceholder',
      'Follow-up event type (optional)'
    )
    return (
      <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
        <Input
          density="compact"
          aria-label={cmdPlaceholder}
          value={action.command}
          onChange={(e) => onChange({ ...action, command: e.target.value })}
          placeholder={cmdPlaceholder}
        />
        <Input
          density="compact"
          aria-label={nextPlaceholder}
          value={action.emitResultEventType ?? ''}
          onChange={(e) =>
            onChange({ ...action, emitResultEventType: e.target.value.trim() || undefined })
          }
          placeholder={nextPlaceholder}
        />
      </div>
    )
  }

  if (action.kind === 'notify_im') {
    return <ZtcEventNotifyImActionFields action={action} onChange={onChange} />
  }

  if (action.kind === 'run_pipeline') {
    const pipelinePlaceholder = t('pelago.pipelines.pipelineIdPlaceholder', 'SOP Pipeline ID')
    return (
      <Input
        density="compact"
        aria-label={pipelinePlaceholder}
        value={action.pipelineId}
        onChange={(e) => onChange({ ...action, pipelineId: e.target.value })}
        placeholder={pipelinePlaceholder}
      />
    )
  }

  const chainedPlaceholder = t(
    'ztc.events.editor.route.chainedEventPlaceholder',
    'Chained eventType'
  )
  return (
    <Input
      density="compact"
      aria-label={chainedPlaceholder}
      value={action.eventType}
      onChange={(e) => onChange({ ...action, eventType: e.target.value })}
      placeholder={chainedPlaceholder}
    />
  )
}
