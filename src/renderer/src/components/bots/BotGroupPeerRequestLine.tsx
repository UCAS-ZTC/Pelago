import { HelpCircle, Info, Layers, Reply } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { useUiLanguageRevision } from '@/i18n/use-ui-language-revision'
import type { BotGroupMember, BotGroupMessage } from '../../../../shared/bots/bot-group'
import { botGroupPeerLine } from '../../../../shared/bots/bot-group-peer-line'

function joinMemberNames(names: readonly string[], locale: string): string {
  return locale.toLowerCase().startsWith('zh') ? names.join('、') : names.join(', ')
}

/** A bot-to-bot hand-off: who asked whom, whose reply the asker read, a clarification wake, a fan-in synthesis, or a handoff guard notice. */
export function BotGroupPeerRequestLine({
  message,
  onReply,
  activeMembers
}: {
  message: BotGroupMessage
  onReply?: (botId: string, options?: { clarificationSourceOpId?: string }) => void
  activeMembers?: readonly Pick<BotGroupMember, 'botId'>[]
}): React.JSX.Element {
  const t = useTranslate()
  const locale = useIntlLocale()
  useUiLanguageRevision()
  const line = botGroupPeerLine(message)

  if (line.kind === 'notice') {
    const targets = joinMemberNames(line.targets, locale)
    const text =
      line.reason === 'hop_limit'
        ? t(
            'bots.groups.handoffNoticeHopLimit',
            'Automated relay limit reached ({{maxHops}} hops): {{speaker}} mentioned {{targets}}, not woken automatically. Reply to continue.',
            { speaker: line.speaker, targets, maxHops: line.maxHops ?? 3 }
          )
        : line.reason === 'synthesis_locked'
          ? t(
              'bots.groups.handoffNoticeSynthesisLocked',
              'Final synthesis turn locked: {{speaker}} mentioned {{targets}} without starting another relay. Reply to dispatch further.',
              { speaker: line.speaker, targets }
            )
          : line.reason === 'member_paused'
            ? t(
                'bots.groups.handoffNoticeMemberPaused',
                'Employee paused: {{speaker}} mentioned {{targets}}, not woken automatically.',
                { speaker: line.speaker, targets }
              )
            : line.reason === 'clarification_limit'
              ? t(
                  'pelago.warroom.handoffNoticeClarificationLimit',
                  'Clarification limit reached ({{maxRounds}} rounds): {{speaker}} ended clarification and proceeded to final synthesis ({{targets}}).',
                  { speaker: line.speaker, targets, maxRounds: line.maxRounds ?? 2 }
                )
              : line.reason === 'clarification_scope'
                ? t(
                    'pelago.warroom.handoffNoticeClarificationScope',
                    'Clarification checkpoint: {{speaker}} mentioned {{targets}}, who are not awaiting clarification, so they were not woken automatically.',
                    { speaker: line.speaker, targets }
                  )
                : t(
                    'bots.groups.handoffNoticeLoopBlocked',
                    'Loop guard active: {{speaker}} mentioned {{targets}}, who already participated in this request.',
                    { speaker: line.speaker, targets }
                  )
    return (
      <div
        data-group-peer-request
        data-group-handoff-notice={line.reason}
        className="mx-auto flex max-w-[44rem] items-center justify-center gap-1.5 rounded-lg border border-border/70 bg-muted/40 px-3 py-1.5 text-center text-xs text-muted-foreground"
      >
        <Info className="size-3.5 shrink-0 text-muted-foreground/80" aria-hidden />
        <span>{text}</span>
      </div>
    )
  }

  if (line.kind === 'clarification') {
    const pending = joinMemberNames(line.pending, locale)
    const activeSet = activeMembers ? new Set(activeMembers.map((member) => member.botId)) : null
    const replyTargets = line.pendingBotIds
      .map((botId, index) => ({ botId, name: line.pending[index] ?? botId }))
      .filter(({ botId }) => !activeSet || activeSet.has(botId))
    return (
      <div
        data-group-peer-request
        data-group-clarification-line=""
        className="mx-auto flex max-w-[44rem] flex-wrap items-center justify-center gap-2 rounded-lg border border-border/80 bg-muted/40 px-3 py-1.5 text-center text-xs text-foreground"
      >
        <Badge variant="warning">
          <HelpCircle aria-hidden />
          <span>{t('pelago.warroom.clarificationPendingBadge', 'Needs clarification')}</span>
        </Badge>
        <span className="text-muted-foreground">
          {pending
            ? t(
                'pelago.warroom.clarificationWakeLine',
                'Clarification round {{round}}: {{pending}} asked {{bot}} to clarify before finalizing',
                { round: line.round, pending, bot: line.bot }
              )
            : t(
                'pelago.warroom.clarificationWakeFallback',
                'Clarification round {{round}}: {{bot}} is reviewing open questions',
                { round: line.round, bot: line.bot }
              )}
        </span>
        {onReply && replyTargets.length > 0
          ? replyTargets.map(({ botId, name }) => (
              <Button
                key={botId}
                type="button"
                variant="outline"
                size="xs"
                data-group-clarification-reply={botId}
                aria-label={t('pelago.warroom.replyToClarifyBot', 'Reply to clarify with {{name}}', {
                  name
                })}
                onClick={() =>
                  onReply(
                    botId,
                    message.clarificationSourceOpId
                      ? { clarificationSourceOpId: message.clarificationSourceOpId }
                      : undefined
                  )
                }
              >
                <Reply aria-hidden />
                <span>
                  {replyTargets.length > 1
                    ? name
                    : t('pelago.warroom.replyToClarify', 'Reply to clarify')}
                </span>
              </Button>
            ))
          : null}
      </div>
    )
  }

  if (line.kind === 'synthesis') {
    const sources = joinMemberNames(line.sources, locale)
    return (
      <div
        data-group-peer-request
        data-group-synthesis-line=""
        className="mx-auto flex max-w-[44rem] items-center justify-center gap-1.5 text-center text-xs text-chat-foreground-faint"
      >
        <Layers className="size-3.5 shrink-0 text-primary/70" aria-hidden />
        <span>
          {sources
            ? t('bots.groups.peerSynthesisFrom', '{{bot}} synthesized outputs from {{sources}}', {
                bot: line.bot,
                sources
              })
            : t('bots.groups.peerSynthesis', '{{bot}} synthesized team outputs', { bot: line.bot })}
        </span>
      </div>
    )
  }

  return (
    <p data-group-peer-request className="text-center text-xs text-chat-foreground-faint">
      {line.kind === 'asked'
        ? t('bots.groups.peerAsked', '{{from}} asked {{to}}', line)
        : line.kind === 'told'
          ? t('bots.groups.peerTold', '{{from}} told {{to}}', line)
          : line.kind === 'read'
            ? t('bots.groups.peerReplyRead', "{{reader}} read {{peer}}'s reply", line)
            : line.kind === 'items'
              ? t('bots.groups.peerReadItems', '{{bot}} read an update to its items', line)
              : line.kind === 'paused'
                ? t(
                    'bots.groups.handoffsPaused',
                    'Paused after {{count}} hand-offs. Reply to continue.',
                    line
                  )
                : t('bots.groups.peerFollowedUp', '{{bot}} followed up', line)}
    </p>
  )
}
