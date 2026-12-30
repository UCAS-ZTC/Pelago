// The built-in tools that change a file, and the argument that names it. Approval, snapshot, audit and
// rollback all ask here, so a new tool cannot get lost in one of them.

/** Tools that write one whole file. */
const WHOLE_FILE_PATH_ARGUMENTS: ReadonlyMap<string, 'path' | 'output_path'> = new Map([
  ['write_file', 'path'],
  ['create_document', 'path'],
  ['create_spreadsheet', 'path'],
  ['generate_presentation', 'output_path']
])

export function isDirectWholeFileWriteTool(toolName: string): boolean {
  return WHOLE_FILE_PATH_ARGUMENTS.has(toolName)
}

export function isDirectFileChangeTool(toolName: string): boolean {
  return (
    toolName === 'edit_file' ||
    toolName === 'edit_document' ||
    toolName === 'edit_spreadsheet' ||
    toolName === 'edit_presentation' ||
    toolName === 'delete_file' ||
    isDirectWholeFileWriteTool(toolName)
  )
}

export function directFileToolVerb(toolName: string): 'Write' | 'Edit' | 'Delete' {
  return toolName === 'delete_file'
    ? 'Delete'
    : isDirectWholeFileWriteTool(toolName)
      ? 'Write'
      : 'Edit'
}

export function directFileAuditOp(
  toolName: string,
  existed: boolean
): 'delete' | 'edit' | 'overwrite' | 'create' {
  if (toolName === 'delete_file') {
    return 'delete'
  }
  if (
    toolName === 'edit_file' ||
    ((toolName === 'edit_spreadsheet' || toolName === 'edit_presentation') && existed)
  ) {
    return 'edit'
  }
  return existed ? 'overwrite' : 'create'
}

/** The path a file tool writes or changes, trimmed; empty when there is none. */
export function directFileToolPath(toolName: string, args: Record<string, unknown>): string {
  const own = WHOLE_FILE_PATH_ARGUMENTS.get(toolName)
  const keys =
    toolName === 'edit_document' ||
    toolName === 'edit_spreadsheet' ||
    toolName === 'edit_presentation'
      ? ['save_as', 'path']
      : ['path', ...(own && own !== 'path' ? [own] : [])]
  for (const key of keys) {
    const value = args[key]
    if (typeof value === 'string' && value.trim()) {
      return value.trim()
    }
  }
  return ''
}

const OFFICE_TOOL_BY_EXTENSION: ReadonlyMap<string, string> = new Map([
  ['.docx', 'create_document (Markdown in, Word file out)'],
  ['.xlsx', 'create_spreadsheet (new Excel workbook) or edit_spreadsheet (edit existing .xlsx)'],
  ['.pptx', 'generate_presentation (new PowerPoint deck) or edit_presentation (edit existing .pptx)']
])

/** Plain text under an Office name is a file that Word or Excel cannot open. */
export function officeToolInsteadOfText(path: string): string | null {
  const extension = /\.[a-z]+$/i.exec(path.trim())?.[0].toLowerCase() ?? ''
  const tool = OFFICE_TOOL_BY_EXTENSION.get(extension)
  return tool
    ? `write_file writes plain text, which cannot be opened as a ${extension} file. Nothing was written. Use ${tool} instead.`
    : null
}
