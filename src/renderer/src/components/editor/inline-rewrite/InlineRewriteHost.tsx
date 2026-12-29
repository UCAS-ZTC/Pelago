import { useEffect, useRef } from 'react'
import type { editor } from 'monaco-editor'
import { useTranslate } from '@/i18n/use-translate'
import { monaco } from '@/lib/editor/monaco/monaco-setup'
import { MonacoInlineDiffReviewOverlay } from './MonacoInlineDiffReviewOverlay'
import { MonacoInlineRewriteWidget } from './MonacoInlineRewriteWidget'
import { useMonacoInlineRewrite } from './use-monaco-inline-rewrite'

const INLINE_REWRITE_STYLES = `
.monaco-editor .pelago-inline-rewrite-added-line {
  background: color-mix(in srgb, var(--git-decoration-added) 16%, transparent);
}
.monaco-editor .pelago-inline-rewrite-active-line {
  background: color-mix(in srgb, var(--git-decoration-added) 24%, transparent);
}
.monaco-editor .pelago-inline-rewrite-added-gutter {
  width: 3px !important;
  margin-left: 3px;
  background: var(--git-decoration-added);
  border-radius: 999px;
}
.monaco-editor .pelago-inline-rewrite-deleted-zone {
  background: color-mix(in srgb, var(--git-decoration-deleted) 13%, transparent);
  border-left: 3px solid var(--git-decoration-deleted);
}
.monaco-editor .pelago-inline-rewrite-deleted-line {
  color: color-mix(in srgb, var(--git-decoration-deleted) 88%, var(--foreground));
  opacity: 0.9;
}
`

type InlineRewriteHostProps = {
  editor: editor.IStandaloneCodeEditor | null
  filePath: string
  language: string
  enabled: boolean
  onActiveChange?: (active: boolean) => void
}

export function InlineRewriteHost({
  editor: mountedEditor,
  filePath,
  language,
  enabled,
  onActiveChange
}: InlineRewriteHostProps): React.JSX.Element | null {
  const t = useTranslate()
  const contextMenuLabel = t('pelago.inlineRewrite.contextMenu', 'AI Inline Rewrite…')
  const {
    state,
    openPrompt,
    submitInstruction,
    stopStreaming,
    acceptHunk,
    rejectHunk,
    acceptAll,
    rejectAll,
    navigateHunk
  } = useMonacoInlineRewrite({
    editor: mountedEditor,
    filePath,
    language,
    enabled
  })

  useEffect(() => {
    if (!enabled || !mountedEditor) {
      return
    }
    const action = mountedEditor.addAction({
      id: 'pelago.inlineRewrite',
      label: contextMenuLabel,
      keybindings: [
        monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyI,
        monaco.KeyMod.Alt | monaco.KeyCode.KeyK
      ],
      precondition: '!editorReadonly',
      contextMenuGroupId: '1_modification',
      contextMenuOrder: 1.5,
      run: () => {
        openPrompt()
      }
    })
    return () => {
      action.dispose()
    }
  }, [contextMenuLabel, enabled, mountedEditor, openPrompt])

  const isActive = enabled && state.phase !== 'idle'
  const onActiveChangeRef = useRef(onActiveChange)
  useEffect(() => {
    onActiveChangeRef.current = onActiveChange
  }, [onActiveChange])
  useEffect(() => {
    onActiveChangeRef.current?.(isActive)
  }, [isActive])
  useEffect(() => () => onActiveChangeRef.current?.(false), [])

  if (!enabled) {
    return null
  }

  const showPrompt = state.phase === 'prompt' || state.phase === 'streaming'
  const showOverlay = state.phase === 'streaming' || state.phase === 'reviewing'

  return (
    <>
      {showOverlay ? <style>{INLINE_REWRITE_STYLES}</style> : null}
      {showPrompt ? (
        <MonacoInlineRewriteWidget
          editor={mountedEditor}
          visible={showPrompt}
          anchorLine={state.anchorLine}
          streaming={state.phase === 'streaming'}
          errorMessage={state.errorMessage}
          onSubmit={submitInstruction}
          onStop={stopStreaming}
          onCancel={rejectAll}
        />
      ) : null}
      {showOverlay ? (
        <MonacoInlineDiffReviewOverlay
          editor={mountedEditor}
          hunks={state.hunks}
          activeHunkIndex={state.activeHunkIndex}
          streaming={state.phase === 'streaming'}
          onAcceptHunk={acceptHunk}
          onRejectHunk={rejectHunk}
          onAcceptAll={acceptAll}
          onRejectAll={rejectAll}
          onNavigateHunk={navigateHunk}
        />
      ) : null}
    </>
  )
}
