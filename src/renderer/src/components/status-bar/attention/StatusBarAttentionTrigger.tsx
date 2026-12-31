// Trigger button (status-bar pill or Company Mode sidebar row) and spoken headline helpers for StatusBarAttentionPill.
import React from 'react'
import { AlertCircle, CheckCircle2, Download, Loader2, RotateCcw } from 'lucide-react'
import { PopoverTrigger } from '@/components/ui/popover'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { STATUS_BAR_CONTEXT_MENU_EXEMPT_PROPS } from '../composition/status-bar-context-menu-policy'
import type { AttentionHeadline } from './attention-summary'

export type StatusBarAttentionVariant = 'pill' | 'sidebar-row'

function headlineIcon(headline: AttentionHeadline): React.ReactNode {
  switch (headline.kind) {
    case 'resume':
      return <RotateCcw className="size-3" />
    case 'resuming':
      return <Loader2 className="size-3 animate-spin motion-reduce:animate-none" />
    case 'failed':
      return <AlertCircle className="size-3 text-status-warning-text" />
    case 'resumed':
      return <CheckCircle2 className="size-3 text-status-success" />
    case 'updates':
      return <Download className="size-3" />
  }
}

function headlineLabel(headline: AttentionHeadline): string {
  return headline.kind === 'resuming'
    ? `${headline.done}/${headline.total}`
    : String(headline.count)
}

/** Names the failure itself: "1 update needs attention", never "1 update, more waiting". */
function updatesAria(count: number, attention: number, t: Translate): string {
  if (attention >= count) {
    return t('statusBar.attention.updatesNeedAttention', '{{count}} updates need attention', {
      count,
      defaultValue_one: '{{count}} update needs attention'
    })
  }
  const updates = t('statusBar.attention.updatesCount', '{{count}} updates', {
    count,
    defaultValue_one: '{{count}} update'
  })
  if (attention === 0) {
    return updates
  }
  return t('statusBar.attention.updatesWithAttention', '{{updates}}, {{attention}}', {
    updates,
    attention: t('statusBar.attention.needAttention', '{{count}} need attention', {
      count: attention,
      defaultValue_one: '{{count}} needs attention'
    })
  })
}

export function headlineAria(headline: AttentionHeadline, t: Translate): string {
  switch (headline.kind) {
    case 'resume':
      return t(
        'auto.components.status.bar.NativeChatResumeStatusSegment.labelCount',
        '{{count}} agents to resume',
        {
          count: headline.count,
          defaultValue_one: '{{count}} agent to resume'
        }
      )
    case 'resuming':
      return t(
        'auto.components.status.bar.NativeChatResumeStatusSegment.resumingProgressLabel',
        'Resuming agents {{value0}}/{{value1}}',
        { value0: headline.done, value1: headline.total }
      )
    case 'failed':
      // Why: an unconfirmed agent may still be working, so it is never called failed.
      return headline.unconfirmed
        ? t(
            'auto.components.status.bar.NativeChatResumeStatusSegment.checkLabelCount',
            '{{count}} agents to check',
            {
              count: headline.count,
              defaultValue_one: '{{count}} agent to check'
            }
          )
        : t(
            'auto.components.status.bar.NativeChatResumeStatusSegment.chatsFailedLabel',
            '{{count}} agents failed to resume',
            {
              count: headline.count,
              defaultValue_one: '{{count}} agent failed to resume'
            }
          )
    case 'resumed':
      return t(
        'auto.components.status.bar.NativeChatResumeStatusSegment.resumedLabelCount',
        '{{count}} agents resumed',
        { count: headline.count, defaultValue_one: '{{count}} agent resumed' }
      )
    case 'updates':
      return updatesAria(headline.count, headline.attention, t)
  }
}

/** The pill's spoken name. The dot on an agent count means other items wait; on updates it
 *  means some of those updates need the person, which the updates wording already says. */
export function attentionPillAria(headline: AttentionHeadline, dot: boolean, t: Translate): string {
  const label = headlineAria(headline, t)
  return dot && headline.kind !== 'updates'
    ? t('statusBar.attention.ariaWithMore', '{{headline}}, more waiting', {
        headline: label
      })
    : label
}

export function StatusBarAttentionTrigger({
  headline,
  dot,
  variant,
  open,
  tooltipOpen,
  onTooltipOpenChange
}: {
  headline: AttentionHeadline
  dot: boolean
  variant: StatusBarAttentionVariant
  open: boolean
  tooltipOpen: boolean
  onTooltipOpenChange: (next: boolean) => void
}): React.JSX.Element {
  const t = useTranslate()
  const label = headlineAria(headline, t)
  const aria = attentionPillAria(headline, dot, t)
  const tooltip =
    headline.kind === 'updates'
      ? t('statusBar.attention.updates', 'Updates')
      : t('statusBar.attention.agents', 'Agents')

  if (variant === 'sidebar-row') {
    return (
      <PopoverTrigger asChild>
        <button
          type="button"
          data-status-bar-attention=""
          data-pelago-sidebar-attention=""
          {...STATUS_BAR_CONTEXT_MENU_EXEMPT_PROPS}
          aria-label={aria}
          title={aria}
          className="flex h-7 w-full cursor-pointer items-center gap-2 rounded-lg pr-2 pl-6 text-left text-xs text-sidebar-foreground/80 transition-colors hover:bg-sidebar-accent/60 hover:text-sidebar-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring data-[state=open]:bg-sidebar-accent/70 motion-reduce:transition-none"
        >
          <span className="relative inline-flex shrink-0">
            {headlineIcon(headline)}
            {dot ? (
              <span
                aria-hidden
                data-attention-dot=""
                className="pointer-events-none absolute -end-0.5 -top-0.5 size-1.5 rounded-full bg-status-warning-text ring-1 ring-sidebar"
              />
            ) : null}
          </span>
          <span className="min-w-0 flex-1 truncate">{label}</span>
        </button>
      </PopoverTrigger>
    )
  }

  return (
    <Tooltip open={tooltipOpen && !open} onOpenChange={onTooltipOpenChange}>
      <TooltipTrigger asChild>
        <PopoverTrigger asChild>
          <button
            type="button"
            data-status-bar-attention=""
            {...STATUS_BAR_CONTEXT_MENU_EXEMPT_PROPS}
            // Why -ms-1: keeps the strip's 12px item gap rather than the bar's 16px.
            className="-ms-1 inline-flex h-[18px] shrink-0 cursor-pointer items-center gap-1 rounded-full bg-foreground/[0.06] px-1.5 text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring data-[state=open]:bg-foreground/10"
            aria-label={aria}
          >
            <span className="relative inline-flex">
              {headlineIcon(headline)}
              {dot ? (
                // Why: warning-text, not warning, keeps 3:1 against the light bar.
                <span
                  aria-hidden
                  data-attention-dot=""
                  className="pointer-events-none absolute -end-0.5 -top-0.5 size-1.5 rounded-full bg-status-warning-text ring-1 ring-[var(--bg-titlebar,var(--card))]"
                />
              ) : null}
            </span>
            <span className="text-2xs tabular-nums text-foreground">{headlineLabel(headline)}</span>
          </button>
        </PopoverTrigger>
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={6}>
        {tooltip}
      </TooltipContent>
    </Tooltip>
  )
}
