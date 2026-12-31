// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import { EditorEditFileSurface } from './EditorEditFileSurface'

vi.mock('../../pelago-evidence/PelagoEditorOfficeViewer', () => ({
  PelagoEditorOfficeViewer: () => <div data-testid="office-viewer">Office Preview</div>
}))

vi.mock('../plugin-editors/PluginEditorNeedsDesktopNotice', () => ({
  PluginEditorSourceFallbackNotice: () => <div data-testid="plugin-source-fallback-notice" />
}))

vi.mock('../plugin-editors/PluginFileTypeSuggestion', () => ({
  PluginFileTypeSuggestion: () => <div data-testid="plugin-file-type-suggestion" />
}))

afterEach(() => {
  cleanup()
})

describe('EditorEditFileSurface Office viewer plugin notices', () => {
  it('renders PluginEditorSourceFallbackNotice and PluginFileTypeSuggestion above Office document viewer', () => {
    const docxFile: OpenFile = {
      id: 'f-docx',
      filePath: '/repo/report.docx',
      relativePath: 'report.docx',
      worktreeId: 'wt-1',
      language: 'plaintext',
      isDirty: false,
      mode: 'edit'
    }

    render(
      <EditorEditFileSurface
        activeFile={docxFile}
        viewStateScopeId="f-docx"
        editorViewStateKey="f-docx"
        diffViewStateKey="f-docx"
        pdfViewStateKey="f-docx"
        pdfPreferenceKey="f-docx"
        fileContent={{
          content: '',
          isBinary: true,
          size: 1024
        }}
        diffContent={undefined}
        editBuffer={undefined}
        activeConflictEntry={null}
        monacoLanguage="plaintext"
        isMarkdown={false}
        isMermaid={false}
        isSvg={false}
        isCsv={false}
        isNotebook={false}
        customEditor={null}
        mdViewMode="source"
        inlineMarkdownRenderState={null}
        isChangesMode={false}
        sideBySide={false}
        showMarkdownTableOfContents={false}
        showMarkdownFrontmatter={false}
        onCloseMarkdownTableOfContents={vi.fn()}
        markdownAnnotationsEnabled={false}
        pendingEditorReveal={null}
        markdownDocuments={{} as never}
        getConflictNavigation={() => undefined}
        getMarkdownSourceLineOffset={() => 0}
        handleContentChange={vi.fn()}
        handleDirtyStateHint={vi.fn()}
        handleSave={vi.fn(async () => true)}
        reloadContent={vi.fn()}
      />
    )

    expect(screen.getByTestId('office-viewer')).toBeTruthy()
    expect(screen.getByTestId('plugin-source-fallback-notice')).toBeTruthy()
    expect(screen.getByTestId('plugin-file-type-suggestion')).toBeTruthy()
  })
})
