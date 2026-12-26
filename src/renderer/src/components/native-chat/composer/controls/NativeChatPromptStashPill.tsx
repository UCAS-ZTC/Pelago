// Subtle reversible restore pill for Prompt Stash (Ctrl/Cmd+S) inside NativeChatComposerField.
import { ArchiveRestore, X } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'

export type NativeChatPromptStashControl = {
  stashedText: string
  onRestore: () => void
  onDismiss: () => void
}

export function NativeChatPromptStashPill({
  stash
}: {
  stash: NativeChatPromptStashControl
}): React.JSX.Element {
  const t = useTranslate()
  const preview = stash.stashedText.replace(/\s+/g, ' ').trim()
  const clipped = preview.length > 64 ? `${preview.slice(0, 63)}\u2026` : preview

  return (
    <div
      data-native-chat-prompt-stash-pill=""
      className="mb-1.5 flex items-center gap-1.5 rounded-lg border border-border/75 bg-muted/45 px-2.5 py-1 text-xs text-muted-foreground"
    >
      <button
        type="button"
        data-native-chat-prompt-stash-restore=""
        onClick={stash.onRestore}
        className="flex min-w-0 flex-1 items-center gap-1.5 text-left transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        title={t('pelago.composer.restoreStashTooltip', 'Restore stashed draft (Ctrl/Cmd+S)')}
      >
        <ArchiveRestore className="size-3.5 shrink-0 text-primary" aria-hidden />
        <span className="shrink-0 font-medium text-foreground">
          {t('pelago.composer.stashedDraftLabel', 'Stashed draft')}
        </span>
        <span className="min-w-0 flex-1 truncate">{clipped}</span>
        <span className="shrink-0 rounded bg-accent px-1.5 py-0.5 text-3xs font-medium text-accent-foreground">
          {t('pelago.composer.restoreStashAction', 'Restore')}
        </span>
      </button>
      <button
        type="button"
        data-native-chat-prompt-stash-dismiss=""
        aria-label={t('pelago.composer.dismissStashAria', 'Discard stashed draft')}
        onClick={stash.onDismiss}
        className="inline-flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <X className="size-3" aria-hidden />
      </button>
    </div>
  )
}
