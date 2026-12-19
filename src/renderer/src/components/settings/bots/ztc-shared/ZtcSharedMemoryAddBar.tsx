// Quick-add & history toolbar for ZtcSharedMemoryTab.
import React from 'react'
import { History, Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useTranslate } from '@/i18n/use-translate'

export function ZtcSharedMemoryAddBar({
  inputRef,
  draft,
  busy,
  offline,
  showHistory,
  onDraftChange,
  onSubmit,
  onToggleHistory
}: {
  inputRef?: React.RefObject<HTMLInputElement | null>
  draft: string
  busy: boolean
  offline: boolean
  showHistory: boolean
  onDraftChange: (value: string) => void
  onSubmit: (event: React.FormEvent) => void
  onToggleHistory: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <form
      onSubmit={onSubmit}
      className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-card p-2.5 shadow-2xs"
    >
      <Input
        ref={inputRef}
        density="compact"
        value={draft}
        onChange={(event) => onDraftChange(event.target.value)}
        aria-label={t('ztc.shared.memory.inputAria', 'Add shared memory fact')}
        placeholder={t(
          'ztc.shared.memory.placeholder',
          'Add a shared fact remembered by all bots (e.g. Always run pnpm check:changed)'
        )}
        disabled={busy || offline}
        className="min-w-48 flex-1"
      />
      <Button type="submit" size="toolbar" disabled={busy || offline || !draft.trim()}>
        <Plus className="size-3.5" aria-hidden />
        {t('ztc.shared.memory.add', 'Add')}
      </Button>
      <Button
        type="button"
        variant={showHistory ? 'secondary' : 'outline'}
        size="toolbar"
        disabled={busy || (!showHistory && offline)}
        onClick={onToggleHistory}
      >
        <History className="size-3.5" aria-hidden />
        {showHistory
          ? t('ztc.shared.memory.hideHistory', 'Hide history')
          : t('ztc.shared.memory.history', 'History')}
      </Button>
    </form>
  )
}
