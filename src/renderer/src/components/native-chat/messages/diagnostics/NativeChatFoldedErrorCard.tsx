import { useState } from 'react'
import { AlertCircle, ChevronDown, ChevronRight, RotateCcw, SlidersHorizontal } from 'lucide-react'
import { useAppStore } from '@/store/index'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { NativeChatCopyButton } from '../actions/NativeChatCopyButton'
import { scrubProviderErrorSecrets, type FoldedProviderError } from './provider-error-summary'

/** Navigates directly to the Model Routing Center settings pane. */
export function openModelRoutingCenterSettings(): void {
  const store = useAppStore.getState()
  store.openSettingsTarget({ pane: 'models', repoId: null })
  store.openSettingsPage()
}

/**
 * Compact folded provider error banner/card with on-demand technical details,
 * copy button, quick Retry, and quick Model Routing Center navigation.
 */
export function NativeChatFoldedErrorCard({
  folded,
  extraDetails,
  onRetry,
  primaryAction,
  showModelRouting,
  onOpenModelRouting,
  compact = false,
  className
}: {
  folded: FoldedProviderError
  /** Additional raw diagnostics (e.g. providerFrame payload) appended inside the folded details. */
  extraDetails?: string | null
  onRetry?: () => void
  /** Custom primary action button (e.g. NativeChatInterruptedContinueButton) replacing generic Retry. */
  primaryAction?: React.ReactNode
  showModelRouting?: boolean
  onOpenModelRouting?: () => void
  /** Compact layout for inline composer notice strips. */
  compact?: boolean
  className?: string
}): React.JSX.Element {
  const t = useTranslate()
  const [expanded, setExpanded] = useState(false)
  const sanitizedExtra = extraDetails?.trim() ? scrubProviderErrorSecrets(extraDetails.trim()) : ''
  const combinedDetails = [folded.details, sanitizedExtra]
    .filter((part): part is string => Boolean(part && part.length > 0))
    .join('\n\n')
  const hasDetails = combinedDetails.length > 0
  const showsRouting = showModelRouting ?? folded.suggestModelRouting
  const openRouting = onOpenModelRouting ?? openModelRoutingCenterSettings

  return (
    <div
      data-native-chat-folded-error={folded.category}
      className={cn(
        compact
          ? 'min-w-0 flex-1 space-y-1.5 text-xs'
          : 'space-y-2 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-foreground',
        className
      )}
    >
      <div className="flex flex-wrap items-start justify-between gap-x-2.5 gap-y-1.5">
        <div className="flex min-w-[min(100%,14rem)] flex-1 items-start gap-2">
          {!compact ? (
            <AlertCircle aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-destructive" />
          ) : null}
          <p
            title={folded.headline}
            className={cn(
              'min-w-0 flex-1 line-clamp-2 break-words select-text text-foreground',
              compact ? 'leading-5' : 'leading-snug'
            )}
          >
            {folded.headline}
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          {primaryAction ??
            (onRetry ? (
              <button
                type="button"
                data-native-chat-error-retry=""
                onClick={onRetry}
                className="inline-flex h-6 items-center gap-1 rounded-md border border-border bg-card px-2 text-xs font-medium text-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <RotateCcw aria-hidden="true" className="size-3" />
                <span>{t('pelago.uxGuards.errorRetryAction', 'Retry')}</span>
              </button>
            ) : null)}
          {showsRouting ? (
            <button
              type="button"
              data-native-chat-error-open-routing=""
              onClick={openRouting}
              className="inline-flex h-6 items-center gap-1 rounded-md border border-border bg-card px-2 text-xs font-medium text-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <SlidersHorizontal aria-hidden="true" className="size-3" />
              <span>{t('pelago.uxGuards.errorOpenModelRouting', 'Model Routing Center')}</span>
            </button>
          ) : null}
          {hasDetails ? (
            <button
              type="button"
              data-native-chat-error-details-toggle=""
              aria-expanded={expanded}
              onClick={() => setExpanded((open) => !open)}
              className="inline-flex h-6 items-center gap-0.5 rounded-md px-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {expanded ? (
                <ChevronDown
                  aria-hidden="true"
                  data-native-chat-error-chevron="down"
                  className="size-3.5"
                />
              ) : (
                <ChevronRight
                  aria-hidden="true"
                  data-native-chat-error-chevron="right"
                  className="size-3.5"
                />
              )}
              <span>
                {expanded
                  ? t('pelago.uxGuards.errorHideDetails', 'Hide details')
                  : t('pelago.uxGuards.errorShowDetails', 'Show details')}
              </span>
            </button>
          ) : null}
        </div>
      </div>
      {hasDetails && expanded ? (
        <div
          data-native-chat-error-details-body=""
          className="relative rounded-md border border-border bg-muted"
        >
          <pre
            data-native-chat-code-content
            className="scrollbar-sleek max-h-48 select-text overflow-auto whitespace-pre-wrap break-words py-2 pl-2.5 pr-9 font-mono text-2xs text-foreground"
          >
            {combinedDetails}
          </pre>
          <NativeChatCopyButton
            text={combinedDetails}
            label={t('components.native-chat.notices.copyError', 'Copy error')}
            className="absolute right-1 top-1"
          />
        </div>
      ) : null}
    </div>
  )
}
