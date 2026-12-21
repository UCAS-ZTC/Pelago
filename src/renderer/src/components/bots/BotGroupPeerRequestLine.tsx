import { Info, Layers } from 'lucide-react'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { useUiLanguageRevision } from '@/i18n/use-ui-language-revision'
import type { BotGroupMessage } from '../../../../shared/bots/bot-group'
import { botGroupPeerLine } from '../../../../shared/bots/bot-group-peer-line'

function joinMemberNames(names: readonly string[], locale: string): string {
  return locale.toLowerCase().startsWith('zh') ? names.join('、') : names.join(', ')
}

/** A bot-to-bot hand-off: who asked whom, whose reply the asker read, a fan-in synthesis, or a handoff guard notice. */
export function BotGroupPeerRequestLine({
  message
}: {
  message: BotGroupMessage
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
