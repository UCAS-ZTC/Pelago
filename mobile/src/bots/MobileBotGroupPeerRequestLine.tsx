import { View } from 'react-native'
import { CornerDownRight, HelpCircle, Info, Layers, Pause } from 'lucide-react-native'
import type { BotGroupMessage } from '../../../src/shared/bots/bot-group'
import {
  botGroupPeerLine,
  type BotGroupPeerLine
} from '../../../src/shared/bots/bot-group-peer-line'
import type { Translate } from '../i18n/mobile-i18n'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import {
  MobileNativeChatEventName,
  MobileNativeChatEventRow
} from '../session/native-chat/transcript/messages/MobileNativeChatEventRow'
import { stylesSheet } from '../session/native-chat/transcript/messages/mobile-native-chat-message-styles'
import { useMobileColors } from '../theme/use-mobile-color-scheme'
import { useThemedStyles } from '../theme/themed-styles'

// No default: a new peer-line kind must fail the typecheck instead of rendering the wrong text.
function peerLineText(t: Translate, line: BotGroupPeerLine): string {
  switch (line.kind) {
    case 'asked':
      return t('bots.groups.peerAsked', '{{from}} asked {{to}}', line)
    case 'told':
      return t('bots.groups.peerTold', '{{from}} told {{to}}', line)
    case 'read':
      return t('bots.groups.peerReadReplyFrom', '{{reader}} read the reply from {{peer}}', line)
    case 'followed':
      return t('bots.groups.peerFollowedUp', '{{bot}} followed up', line)
    case 'items':
      return t('bots.groups.peerReadItems', '{{bot}} read an update to its items', line)
    case 'paused':
      return t(
        'bots.groups.handoffsPaused',
        'Paused after {{count}} hand-offs. Reply to continue.',
        line
      )
    case 'synthesis': {
      const sources = line.sources.join(', ')
      return sources
        ? t('bots.groups.peerSynthesisFrom', '{{bot}} synthesized outputs from {{sources}}', {
            bot: line.bot,
            sources
          })
        : t('bots.groups.peerSynthesis', '{{bot}} synthesized team outputs', { bot: line.bot })
    }
    case 'clarification': {
      const pending = line.pending.join(', ')
      return pending
        ? t(
            'bots.groups.clarificationWakeLine',
            'Clarification round {{round}}: {{pending}} asked {{bot}} to clarify before finalizing',
            { round: line.round, pending, bot: line.bot }
          )
        : t(
            'bots.groups.clarificationWakeFallback',
            'Clarification round {{round}}: {{bot}} is reviewing open questions',
            { round: line.round, bot: line.bot }
          )
    }
    case 'notice': {
      const targets = line.targets.join(', ')
      if (line.reason === 'hop_limit') {
        return t(
          'bots.groups.handoffNoticeHopLimit',
          'Automated relay limit reached ({{maxHops}} hops): {{speaker}} mentioned {{targets}}, not woken automatically. Reply to continue.',
          { speaker: line.speaker, targets, maxHops: line.maxHops ?? 3 }
        )
      }
      if (line.reason === 'synthesis_locked') {
        return t(
          'bots.groups.handoffNoticeSynthesisLocked',
          'Final synthesis turn locked: {{speaker}} mentioned {{targets}} without starting another relay. Reply to dispatch further.',
          { speaker: line.speaker, targets }
        )
      }
      if (line.reason === 'member_paused') {
        return t(
          'bots.groups.handoffNoticeMemberPaused',
          'Employee paused: {{speaker}} mentioned {{targets}}, not woken automatically.',
          { speaker: line.speaker, targets }
        )
      }
      if (line.reason === 'clarification_limit') {
        return t(
          'bots.groups.handoffNoticeClarificationLimit',
          'Clarification limit reached ({{maxRounds}} rounds): {{speaker}} ended clarification and proceeded to final synthesis ({{targets}}).',
          { speaker: line.speaker, targets, maxRounds: line.maxRounds ?? 2 }
        )
      }
      if (line.reason === 'clarification_scope') {
        return t(
          'bots.groups.handoffNoticeClarificationScope',
          'Clarification checkpoint: {{speaker}} mentioned {{targets}}, who are not awaiting clarification, so they were not woken automatically.',
          { speaker: line.speaker, targets }
        )
      }
      return t(
        'bots.groups.handoffNoticeLoopBlocked',
        'Loop guard active: {{speaker}} mentioned {{targets}}, who already participated in this request.',
        { speaker: line.speaker, targets }
      )
    }
  }
}

// Names come back wrapped in this mark, so the drawn line can set them in primary text.
const MARK = '\u0001'

/** The line's names marked, wherever the language puts them. */
function marked(line: BotGroupPeerLine): BotGroupPeerLine {
  const mark = (name: string) => `${MARK}${name}${MARK}`
  switch (line.kind) {
    case 'asked':
    case 'told':
      return { ...line, from: mark(line.from), to: mark(line.to) }
    case 'read':
      return { ...line, reader: mark(line.reader), peer: mark(line.peer) }
    case 'followed':
    case 'items':
      return { ...line, bot: mark(line.bot) }
    case 'synthesis':
      return { ...line, bot: mark(line.bot) }
    case 'clarification':
      // One mark around all the names, because the row draws at most two of them.
      return {
        ...line,
        bot: mark(line.bot),
        pending: line.pending.length > 0 ? [mark(line.pending.join(', '))] : []
      }
    case 'paused':
    case 'notice':
      return line
  }
}

/** A bot-to-bot hand-off, as one quiet line over the turn it starts: who asked or told whom, or whose reply the asker read. */
export function MobileBotGroupPeerRequestLine({ message }: { message: BotGroupMessage }) {
  const messageStyles = useThemedStyles(stylesSheet)
  const colors = useMobileColors()
  const t = useMobileTranslation()
  const line = botGroupPeerLine(message)
  const parts = peerLineText(t, marked(line)).split(MARK)
  const [before, first, between, second, after] = parts
  const Icon =
    line.kind === 'paused'
      ? Pause
      : line.kind === 'synthesis'
        ? Layers
        : line.kind === 'clarification'
          ? HelpCircle
          : line.kind === 'notice'
            ? Info
            : CornerDownRight
  return (
    <View style={messageStyles.row}>
      <MobileNativeChatEventRow
        icon={<Icon size={14} color={colors.textMuted} strokeWidth={2} />}
        label={parts.join('')}
        fontScale={1}
        wordsLines={line.kind === 'notice' ? 3 : 2}
      >
        {/* Words, a name, words, a name, words: at most two names, in whatever order the language puts them. */}
        {before}
        {first ? <MobileNativeChatEventName>{first}</MobileNativeChatEventName> : null}
        {between}
        {second ? <MobileNativeChatEventName>{second}</MobileNativeChatEventName> : null}
        {after}
      </MobileNativeChatEventRow>
    </View>
  )
}
