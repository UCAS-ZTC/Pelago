// Quoted colleague reply card, superseded pointer line, pending/canceled wait lines,
// and detached-origin jump chip. All colors use Nebula Aura semantic tokens.
import { memo, useContext, useId, useLayoutEffect, useRef, useState } from 'react'
import { CornerDownRight } from 'lucide-react'
import { BotAvatar, CarriedBotAvatar } from '@/components/bots/BotAvatar'
import { useTranslate } from '@/i18n/use-translate'
import { useBots, useBotsEnabled } from '@/lib/bot-catalog'
import { cn } from '@/lib/class-names'
import type { RuntimeFileOperationArgs } from '@/runtime/files/runtime-file-client-types'
import type { ColleagueReplyBadgeKind } from '../../../../../../shared/ztc-bots/pelago-colleague-reply-parse'
import { NativeChatImageAttachments } from '../../media/images/NativeChatImageAttachments'
import { useNativeChatDisclosure } from '../disclosure/native-chat-disclosure-store'
import { NativeChatToolRunWindowContext } from '../../tools/runs/native-chat-tool-run-window-context'
import { NativeChatMessageTimestamp } from './NativeChatMessageTimestamp'
import { NativeChatColleagueQuoteMarkdown } from './NativeChatColleagueQuoteMarkdown'
import {
  colleagueQuoteBadgeLabel,
  colleagueQuoteSpokenLabel,
  localizeColleagueQuoteBody
} from './native-chat-colleague-copy-text'
import type {
  NativeChatColleagueOriginLink,
  NativeChatColleaguePending,
  NativeChatColleagueQuote
} from '../../conversation/slots/native-chat-colleague-thread-types'

const QUOTE_AVATAR_CLASS = 'size-5 rounded-md border-0 text-2xs'

function quoteSurfaceClasses(badge: ColleagueReplyBadgeKind): { container: string; badgeText: string } {
  switch (badge) {
    case 'help':
      return {
        container: 'border-l-status-warning bg-status-warning-background',
        badgeText: 'text-status-warning-text font-medium'
      }
    case 'failed':
      return {
        container: 'border-l-destructive bg-destructive/10 dark:bg-destructive/15',
        badgeText: 'text-destructive font-medium'
      }
    case 'corrected':
      return {
        container: 'border-l-primary bg-accent/55 dark:bg-accent/35',
        badgeText: 'text-primary font-medium'
      }
    case 'reply':
      return {
        container: 'border-l-primary bg-accent/55 dark:bg-accent/35',
        badgeText: 'text-chat-foreground-faint'
      }
  }
}

function ColleagueMiniAvatar({
  botId,
  name,
  botAvatar
}: {
  botId: string | null
  name: string
  botAvatar?: string | null
}): React.JSX.Element {
  const botsEnabled = useBotsEnabled()
  const bots = useBots(botsEnabled)
  const bot =
    (botId ? bots.find((entry) => entry.id === botId) : undefined) ??
    bots.find((entry) => entry.name === name)
  if (bot) {
    return <BotAvatar bot={bot} className={QUOTE_AVATAR_CLASS} />
  }
  return <CarriedBotAvatar name={name} avatar={botAvatar ?? null} className={QUOTE_AVATAR_CLASS} />
}

export const NativeChatColleagueQuoteBlock = memo(function NativeChatColleagueQuoteBlock({
  quote,
  runtimeContext
}: {
  quote: NativeChatColleagueQuote
  runtimeContext?: RuntimeFileOperationArgs | null
}): React.JSX.Element {
  const t = useTranslate()
  const { findActive } = useContext(NativeChatToolRunWindowContext)
  const disclosure = useNativeChatDisclosure(`colleague-quote:${quote.quoteKey}`, false)
  const bodyRef = useRef<HTMLDivElement | null>(null)
  const bodyId = useId()
  const [overflows, setOverflows] = useState(false)
  const localizedBody = localizeColleagueQuoteBody(t, quote.body)
  const expanded = disclosure.open || findActive

  useLayoutEffect(() => {
    const node = bodyRef.current
    if (!node || expanded || quote.superseded) {
      return
    }
    const measure = () => {
      setOverflows(node.clientHeight > 0 && node.scrollHeight > node.clientHeight + 1)
    }
    measure()
    if (typeof ResizeObserver === 'undefined') {
      return
    }
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [expanded, localizedBody, quote.superseded])

  if (quote.superseded) {
    return (
      <div
        role="note"
        data-colleague-quote={quote.refId ?? quote.sourceMessageId}
        data-colleague-quote-superseded="true"
        data-native-chat-find-entry={quote.sourceMessageId}
        className="my-2 flex min-w-0 flex-wrap items-center gap-1.5 rounded-r-lg border-l-[3px] border-l-border bg-muted/40 px-3 py-1.5 text-xs text-chat-foreground-faint"
      >
        <ColleagueMiniAvatar
          botId={quote.colleagueBotId}
          name={quote.colleagueName}
          botAvatar={quote.botAvatar}
        />
        <span className="truncate font-medium text-chat-foreground-faint">
          {quote.colleagueName}
        </span>
        <span className="shrink-0">
          {t('pelago.colleagueReply.superseded', 'Corrected, see below')}
        </span>
        {quote.timestamp !== null ? (
          <>
            <span aria-hidden="true">{'\u00b7'}</span>
            <NativeChatMessageTimestamp timestamp={quote.timestamp} className="text-xs" />
          </>
        ) : null}
      </div>
    )
  }

  const canExpand = Boolean(localizedBody) && (overflows || disclosure.open)
  const badgeLabel = colleagueQuoteBadgeLabel(quote.badge, t)
  const spokenLabel = colleagueQuoteSpokenLabel(quote.badge, quote.colleagueName, t)
  const { container, badgeText } = quoteSurfaceClasses(quote.badge)

  return (
    <blockquote
      role="region"
      aria-label={spokenLabel}
      data-colleague-quote={quote.refId ?? quote.sourceMessageId}
      data-colleague-quote-badge={quote.badge}
      data-native-chat-find-entry={quote.sourceMessageId}
      className={cn(
        'my-3 rounded-r-lg border-l-[3px] px-3 py-2 text-sm leading-relaxed text-chat-foreground',
        container
      )}
    >
      <div className="mb-1 flex min-w-0 flex-wrap items-center gap-1.5 text-xs text-chat-foreground-faint">
        <ColleagueMiniAvatar
          botId={quote.colleagueBotId}
          name={quote.colleagueName}
          botAvatar={quote.botAvatar}
        />
        <span className="truncate font-semibold text-chat-foreground">{quote.colleagueName}</span>
        <span className={cn('shrink-0', badgeText)}>{badgeLabel}</span>
        {quote.timestamp !== null ? (
          <>
            <span aria-hidden="true">{'\u00b7'}</span>
            <NativeChatMessageTimestamp timestamp={quote.timestamp} className="text-xs" />
          </>
        ) : null}
      </div>
      {localizedBody ? (
        <div
          id={bodyId}
          ref={bodyRef}
          className={cn('min-w-0 text-sm text-chat-foreground', !expanded && 'line-clamp-3')}
        >
          <NativeChatColleagueQuoteMarkdown content={localizedBody} />
        </div>
      ) : null}
      {quote.localImages && quote.localImages.length > 0 ? (
        <NativeChatImageAttachments
          blocks={[...quote.localImages]}
          runtimeContext={runtimeContext}
          enablePreview={runtimeContext !== undefined}
          className="mb-0 mt-1.5"
        />
      ) : null}
      {canExpand ? (
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls={bodyId}
          onClick={() => disclosure.setOpen(!disclosure.open)}
          className="mt-1 inline-flex items-center rounded-sm text-xs font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {expanded
            ? t('pelago.colleagueReply.collapse', 'Show less')
            : t('pelago.colleagueReply.expand', 'Show more')}
        </button>
      ) : null}
    </blockquote>
  )
})

export const NativeChatColleagueWaitingRow = memo(function NativeChatColleagueWaitingRow({
  pending
}: {
  pending: NativeChatColleaguePending
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div
      role="status"
      data-colleague-waiting={pending.refId}
      className="my-2 flex min-w-0 items-center gap-2 rounded-r-lg border-l-[3px] border-l-border bg-muted/50 px-3 py-1.5 text-xs text-chat-foreground-faint"
    >
      <ColleagueMiniAvatar botId={pending.colleagueBotId} name={pending.colleagueName} />
      <span className="min-w-0 truncate">
        {t('pelago.colleagueReply.waitingFor', 'Waiting for {{name}} to reply…', {
          name: pending.colleagueName
        })}
      </span>
    </div>
  )
})

export const NativeChatColleagueCanceledRow = memo(function NativeChatColleagueCanceledRow({
  pending
}: {
  pending: NativeChatColleaguePending
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div
      role="status"
      data-colleague-canceled={pending.refId}
      className="my-2 flex min-w-0 items-center gap-2 px-1 text-xs text-chat-foreground-faint"
    >
      <span className="min-w-0 truncate">
        {t('pelago.colleagueReply.canceled', 'Canceled, no longer waiting for {{name}}', {
          name: pending.colleagueName
        })}
      </span>
    </div>
  )
})

export const NativeChatColleagueOriginChip = memo(function NativeChatColleagueOriginChip({
  link,
  onJump
}: {
  link: NativeChatColleagueOriginLink
  onJump?: (messageId: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <button
      type="button"
      data-colleague-jump-origin={link.originMessageId}
      aria-label={t(
        'pelago.colleagueReply.jumpToOrigin',
        'Jump to original message: {{preview}}',
        { preview: link.preview }
      )}
      onClick={() => onJump?.(link.originMessageId)}
      className="mb-2 inline-flex max-w-full items-center gap-1.5 rounded-r-md border-l-2 border-l-primary bg-accent/45 px-2.5 py-1 text-left text-xs text-chat-foreground-faint transition-colors hover:bg-accent/70 hover:text-chat-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <CornerDownRight aria-hidden className="size-3 shrink-0 text-primary" />
      <span className="shrink-0 font-medium text-primary">
        {t('pelago.colleagueReply.continuing', 'Continuing:')}
      </span>
      <span className="min-w-0 truncate">{link.preview}</span>
    </button>
  )
})
