// Lightweight inline New File creator bar for PelagoIdeEditorStage supporting any code file or Markdown note.
import { useEffect, useRef, useState } from 'react'
import { FilePlus2, FileText, X } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useTranslate } from '@/i18n/use-translate'
import { extractIpcErrorMessage } from '@/runtime/errors/ipc-error'
import { createWorkspaceCodeFile, type NewWorkspaceFilePathErrorCode } from './pelago-ide-new-file'

function formatNewFileError(
  code: NewWorkspaceFilePathErrorCode | 'no_workspace',
  t: ReturnType<typeof useTranslate>
): string {
  switch (code) {
    case 'empty':
      return t('pelago.ide.newFileEmpty', 'Enter a file name (e.g. src/utils.ts or main.py).')
    case 'absolute_path':
    case 'path_traversal':
      return t(
        'pelago.ide.newFileInvalidPath',
        'Path must stay inside the active workspace without leading slashes or "..".'
      )
    case 'directory_path':
      return t('pelago.ide.newFileDirectoryPath', 'Enter a file name, not a trailing folder slash.')
    case 'too_long':
      return t('pelago.ide.newFilePathTooLong', 'File path is too long.')
    case 'no_workspace':
      return t('pelago.ide.newFileNoWorkspace', 'Select a workspace before creating a file.')
    default:
      return t('pelago.ide.newFileInvalidChars', 'File name contains unsupported characters.')
  }
}

export function PelagoIdeNewFileBar({
  worktreeId,
  hostIdOverride = null,
  onCreateMarkdownNote,
  onClose
}: {
  worktreeId: string
  hostIdOverride?: string | null
  onCreateMarkdownNote: () => void
  onClose: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const inputRef = useRef<HTMLInputElement | null>(null)
  const mountedRef = useRef(true)
  const [pathDraft, setPathDraft] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)

  useEffect(() => {
    mountedRef.current = true
    inputRef.current?.focus()
    return () => {
      mountedRef.current = false
    }
  }, [])

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault()
    if (creating) {
      return
    }
    setCreating(true)
    setError(null)
    try {
      const outcome = await createWorkspaceCodeFile({
        worktreeId,
        rawPath: pathDraft,
        hostIdOverride
      })
      if (!mountedRef.current) {
        return
      }
      if (!outcome.ok) {
        setError(formatNewFileError(outcome.code, t))
        return
      }
      onClose()
    } catch (err) {
      if (!mountedRef.current) {
        return
      }
      const message = extractIpcErrorMessage(
        err,
        t('pelago.ide.newFileCreateFailed', 'Failed to create file.')
      )
      setError(message)
      toast.error(message)
    } finally {
      if (mountedRef.current) {
        setCreating(false)
      }
    }
  }

  return (
    <form
      data-pelago-ide-new-file-bar=""
      onSubmit={(event) => void handleSubmit(event)}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault()
          onClose()
        }
      }}
      className="flex shrink-0 flex-col gap-1 border-b border-border bg-sidebar/40 px-2.5 py-1.5"
    >
      <div className="flex flex-wrap items-center gap-1.5">
        <Input
          ref={inputRef}
          data-pelago-ide-new-file-input=""
          variant="code"
          density="compact"
          disabled={creating}
          value={pathDraft}
          aria-label={t('pelago.ide.newFilePathAria', 'New file path relative to workspace')}
          aria-invalid={error !== null}
          placeholder={t(
            'pelago.ide.newFilePathPlaceholder',
            'src/utils.ts, script.py, config.json…'
          )}
          onChange={(event) => {
            setPathDraft(event.target.value)
            if (error) {
              setError(null)
            }
          }}
          className="h-7 min-w-44 flex-1"
        />
        <Button type="submit" size="xs" disabled={creating || !pathDraft.trim()}>
          <FilePlus2 className="size-3" aria-hidden />
          <span>{t('pelago.ide.createFileAction', 'Create')}</span>
        </Button>
        <Button
          type="button"
          size="xs"
          variant="outline"
          disabled={creating}
          onClick={() => {
            onClose()
            onCreateMarkdownNote()
          }}
        >
          <FileText className="size-3" aria-hidden />
          <span>{t('pelago.ide.newMarkdownNote', 'Markdown Note')}</span>
        </Button>
        <Button
          type="button"
          size="icon-xs"
          variant="ghost"
          aria-label={t('pelago.common.cancel', 'Cancel')}
          onClick={onClose}
        >
          <X className="size-3" aria-hidden />
        </Button>
      </div>
      {error ? (
        <p role="alert" className="text-3xs text-destructive">
          {error}
        </p>
      ) : null}
    </form>
  )
}
