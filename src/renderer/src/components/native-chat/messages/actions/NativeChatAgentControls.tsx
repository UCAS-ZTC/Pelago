import { ArrowUp } from 'lucide-react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '../../../../lib/class-names'
import { useTranslate } from '../../../../i18n/use-translate'
import { NativeChatCopyButton } from './NativeChatCopyButton'
import { PelagoReadAloudButton } from '@/components/speech/PelagoReadAloudButton'
import { NativeChatMessageTimestamp } from '../rows/NativeChatMessageTimestamp'
import {
  formatFinopsRoutingSourceLabel,
  formatFinopsTaskKindLabel
} from '@/components/pelago-org/pelago-finops-display'
import { structuredAgentLabel } from '@/lib/agent-session/launch/structured-agent-session-launch-label'
import {
  formatCompactModelLabel,
  type PelagoMessageRoutingMeta
} from '../../../../../../shared/agent-session/journal/pelago-message-attribution'
import { withoutNativeChatVisualDirectiveLines } from '../../../../../../shared/native-chat/visuals/native-chat-visual-directive'

export type NativeChatMessageAttribution = {
  provider?: string
  model?: string
  routing?: PelagoMessageRoutingMeta
}

function MessageAttributionChip({
  attribution
}: {
  attribution: NativeChatMessageAttribution
}): React.JSX.Element | null {
  const t = useTranslate()
  const providerLabel = attribution.provider
    ? attribution.provider === 'pelago-direct'
      ? t('pelago.ide.directAgentLabel', 'Pelago Direct')
      : structuredAgentLabel(attribution.provider)
    : null
  const compactModel = attribution.model ? formatCompactModelLabel(attribution.model) : null
  const modelDuplicatesProvider =
    Boolean(compactModel) &&
    (compactModel?.toLowerCase() === providerLabel?.toLowerCase() ||
      compactModel?.toLowerCase() === attribution.provider?.toLowerCase())
  const summary =
    providerLabel && compactModel && !modelDuplicatesProvider
      ? `${providerLabel} · ${compactModel}`
      : (compactModel ?? providerLabel)
  if (!summary) {
    return null
  }
  const tier = attribution.routing?.tier
  const tierText = (value: string | undefined): string | null =>
    value === 'economy'
      ? t('ztc.modelSwitch.tier.economy', 'Economy')
      : value === 'balanced'
        ? t('ztc.modelSwitch.tier.balanced', 'Balanced')
        : value === 'frontier'
          ? t('ztc.modelSwitch.tier.frontier', 'Frontier')
          : null
  const tierLabel = tierText(tier)
  const escalatedFromLabel = tierText(attribution.routing?.escalatedFromTier)
  const chipTierLabel =
    escalatedFromLabel && tierLabel ? `${escalatedFromLabel} → ${tierLabel}` : tierLabel
  const rawDetails = [
    providerLabel,
    attribution.model,
    attribution.routing?.effort
      ? t('ztc.modelSwitch.effortDetail', 'Effort: {{effort}}', {
          effort: attribution.routing.effort
        })
      : null,
    chipTierLabel,
    attribution.routing?.taskKind
      ? formatFinopsTaskKindLabel(attribution.routing.taskKind, t)
      : null,
    attribution.routing?.source
      ? formatFinopsRoutingSourceLabel(attribution.routing.source, t)
      : null,
    attribution.routing?.reason ?? null,
    attribution.routing?.estimatedCostUsd !== undefined
      ? `~$${attribution.routing.estimatedCostUsd.toFixed(4)}`
      : null
  ].filter((part): part is string => Boolean(part))
  const seen = new Set<string>()
  const details = rawDetails.filter((line) => {
    const key = line.toLowerCase()
    if (seen.has(key)) {
      return false
    }
    seen.add(key)
    return true
  })
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          tabIndex={0}
          data-native-chat-attribution="true"
          className="ml-1 inline-flex min-w-0 max-w-64 items-center gap-1 rounded-sm text-2xs text-chat-foreground-faint focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className="truncate">{summary}</span>
          {chipTierLabel ? (
            <span className="shrink-0 rounded border border-border/80 px-1 py-px text-3xs leading-none">
              {chipTierLabel}
            </span>
          ) : null}
        </span>
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={4} className="max-w-xs">
        <div className="space-y-0.5">
          {details.map((line, index) => (
            <div key={`${index}:${line}`} className="break-words">
              {line}
            </div>
          ))}
        </div>
      </TooltipContent>
    </Tooltip>
  )
}

export function NativeChatAgentControls({
  markdown,
  speechText,
  timestamp,
  attribution,
  onScrollToTop,
  action,
  className
}: {
  markdown: string
  /** Optional spoken variant (e.g. merged colleague-reply narration); defaults to `markdown`. */
  speechText?: string
  timestamp: number | null
  attribution?: NativeChatMessageAttribution
  onScrollToTop: () => void
  /** A row action of its own, drawn beside Copy (Fork). */
  action?: React.ReactNode
  className?: string
}): React.JSX.Element {
  const t = useTranslate()
  const scrollToTopLabel = t(
    'components.native-chat.scrollMessageToTop',
    'Scroll this message to top'
  )
  const spokenText = speechText ?? markdown
  return (
    // Row chrome, not transcript: find skips it. The row owns a minimum gap above it, so every answer
    // gets at least this much: it collapses with the last block's bottom margin, and a larger one wins.
    <div
      data-native-chat-find-skip
      className={cn('mt-1 flex max-w-full flex-wrap items-center gap-1', className)}
    >
      {/* A visual line means nothing pasted outside Orca, so the copy leaves it out. An image-only
          response has nothing to copy, so it has no Copy. */}
      {markdown.length > 0 ? (
        <>
          <NativeChatCopyButton text={withoutNativeChatVisualDirectiveLines(markdown)} />
          <PelagoReadAloudButton text={withoutNativeChatVisualDirectiveLines(spokenText)} />
        </>
      ) : null}
      {action}
      <Tooltip>
        <TooltipTrigger asChild aria-describedby={undefined}>
          <button
            type="button"
            onClick={onScrollToTop}
            aria-label={scrollToTopLabel}
            className="flex size-6 shrink-0 items-center justify-center rounded-md text-chat-foreground-faint transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <ArrowUp className="size-3.5" />
          </button>
        </TooltipTrigger>
        <TooltipContent side="top" sideOffset={4}>
          {scrollToTopLabel}
        </TooltipContent>
      </Tooltip>
      <NativeChatMessageTimestamp timestamp={timestamp} />
      {attribution && (attribution.provider || attribution.model) ? (
        <MessageAttributionChip attribution={attribution} />
      ) : null}
    </div>
  )
}
