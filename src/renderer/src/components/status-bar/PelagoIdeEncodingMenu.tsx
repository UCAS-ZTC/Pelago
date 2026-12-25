// Status-bar text file encoding indicator & Reopen-with / Save-with encoding selector for Engineering IDE.
import { Check } from 'lucide-react'
import {
  ORCA_EDITOR_REQUEST_CMD_SAVE_EVENT,
  type EditorRequestCmdSaveDetail
} from '@/components/editor/autosave/editor-autosave'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import type { TextFileEncoding } from '@/store/slices/editor/types/open-file'

export const ENCODING_OPTIONS: readonly { id: TextFileEncoding; label: string }[] = [
  { id: 'utf-8', label: 'UTF-8' },
  { id: 'utf-8-bom', label: 'UTF-8 with BOM' },
  { id: 'utf-16le', label: 'UTF-16 LE' },
  { id: 'utf-16be', label: 'UTF-16 BE' },
  { id: 'gb18030', label: 'GB18030' },
  { id: 'gbk', label: 'GBK' }
]

const ENCODING_LABELS: Record<TextFileEncoding, string> = {
  'utf-8': 'UTF-8',
  'utf-8-bom': 'UTF-8 with BOM',
  'utf-16le': 'UTF-16 LE',
  'utf-16be': 'UTF-16 BE',
  gb18030: 'GB18030',
  gbk: 'GBK'
}

export function formatTextFileEncodingLabel(encoding: string | undefined): string {
  if (!encoding) {
    return 'UTF-8'
  }
  return ENCODING_LABELS[encoding as TextFileEncoding] ?? encoding.toUpperCase()
}

export function PelagoIdeEncodingMenu({
  fileId,
  encoding,
  isDirty,
  readOnly,
  mode
}: {
  fileId: string
  encoding: string | undefined
  isDirty: boolean
  readOnly: boolean
  mode: string
}): React.JSX.Element {
  const t = useTranslate()
  const activeEncoding = encoding ?? 'utf-8'
  const label = formatTextFileEncodingLabel(activeEncoding)
  const canEdit = mode === 'edit'
  const canReopen = canEdit && !isDirty
  const canSaveAs = canEdit && !readOnly

  const handleReopenWithEncoding = (nextEncoding: TextFileEncoding): void => {
    if (!canReopen) {
      return
    }
    useAppStore
      .getState()
      .setFileEncoding(fileId, nextEncoding, { requested: true, bumpReload: true })
  }

  const handleSaveWithEncoding = (nextEncoding: TextFileEncoding): void => {
    if (!canSaveAs) {
      return
    }
    useAppStore.getState().setFileEncoding(fileId, nextEncoding, { requested: true })
    window.dispatchEvent(
      new CustomEvent<EditorRequestCmdSaveDetail>(ORCA_EDITOR_REQUEST_CMD_SAVE_EVENT, {
        detail: { fileId }
      })
    )
  }

  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          data-pelago-ide-encoding=""
          data-encoding={activeEncoding}
          aria-label={t('pelago.ide.statusBar.encodingAria', 'File encoding: {{encoding}}', {
            encoding: label
          })}
          className="hidden h-5 cursor-pointer items-center rounded px-1 text-3xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:inline-flex"
        >
          {label}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="end" sideOffset={4} className="min-w-48">
        <DropdownMenuLabel>
          {t('pelago.ide.statusBar.encodingReopen', 'Reopen with Encoding')}
        </DropdownMenuLabel>
        {ENCODING_OPTIONS.map((opt) => (
          <DropdownMenuItem
            key={`reopen:${opt.id}`}
            data-pelago-encoding-reopen={opt.id}
            disabled={!canReopen}
            onSelect={() => handleReopenWithEncoding(opt.id)}
          >
            <span className="flex w-full items-center justify-between gap-2 text-xs">
              <span>{opt.label}</span>
              {activeEncoding === opt.id ? (
                <Check className="size-3 shrink-0 text-primary" aria-hidden />
              ) : null}
            </span>
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuLabel>
          {t('pelago.ide.statusBar.encodingSaveAs', 'Save with Encoding')}
        </DropdownMenuLabel>
        {ENCODING_OPTIONS.map((opt) => (
          <DropdownMenuItem
            key={`save:${opt.id}`}
            data-pelago-encoding-save={opt.id}
            disabled={!canSaveAs}
            onSelect={() => handleSaveWithEncoding(opt.id)}
          >
            <span className="flex w-full items-center justify-between gap-2 text-xs">
              <span>{opt.label}</span>
              {activeEncoding === opt.id ? (
                <Check className="size-3 shrink-0 text-primary" aria-hidden />
              ) : null}
            </span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
