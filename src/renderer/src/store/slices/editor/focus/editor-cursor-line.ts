import type { EditorGet, EditorSet } from '../types/editor-set-get'
import type { EditorSlice } from '../types/editor-slice'

export function createEditorCursorLine(
  set: EditorSet,
  _get: EditorGet
): Pick<
  EditorSlice,
  | 'editorCursorLine'
  | 'setEditorCursorLine'
  | 'editorCursorColumn'
  | 'setEditorCursorColumn'
  | 'editorIndentationByFile'
  | 'setEditorIndentation'
> {
  return {
    editorCursorLine: {},
    setEditorCursorLine: (fileId, line) =>
      set((s) =>
        s.editorCursorLine[fileId] === line
          ? s
          : { editorCursorLine: { ...s.editorCursorLine, [fileId]: line } }
      ),
    editorCursorColumn: {},
    setEditorCursorColumn: (fileId, column) =>
      set((s) =>
        s.editorCursorColumn[fileId] === column
          ? s
          : { editorCursorColumn: { ...s.editorCursorColumn, [fileId]: column } }
      ),
    editorIndentationByFile: {},
    setEditorIndentation: (fileId, indent) =>
      set((s) => {
        const cur = s.editorIndentationByFile[fileId]
        if (cur && cur.insertSpaces === indent.insertSpaces && cur.tabSize === indent.tabSize) {
          return s
        }
        return { editorIndentationByFile: { ...s.editorIndentationByFile, [fileId]: indent } }
      })
  }
}
