// Curated tool-name & argument-name alias tables, high-risk parameter redlines & typo matching (W1-02).
import type { ModelFabricIrTool } from '../model-fabric/model-fabric-ir-types'

/**
 * SECURITY REDLINE: High-risk/destructive parameter names that MUST NEVER be auto-guessed,
 * fuzzy-renamed into, coerced from strings into truthy flags, or auto-filled with defaults.
 */
export const HIGH_RISK_TOOL_PARAMETERS: ReadonlySet<string> = new Set([
  'command',
  'url',
  'delete',
  'force',
  'overwrite',
  'rm',
  'path',
  'save_as',
  'cwd',
  'submit',
  'method'
])

/** Token-level high-risk terms matched inside compound snake_case / kebab-case / camelCase keys. */
const HIGH_RISK_COMPOUND_TOKENS: ReadonlySet<string> = new Set([
  'command',
  'cmd',
  'url',
  'uri',
  'endpoint',
  'delete',
  'force',
  'overwrite',
  'rm',
  'path',
  'save_as',
  'cwd',
  'workdir',
  'submit',
  'method',
  'destroy',
  'purge',
  'drop'
])

/** Destructive or side-effecting tools that must NEVER be fuzzy-guessed via edit-distance typo matching. */
export const NO_FUZZY_TOOL_TARGETS: ReadonlySet<string> = new Set([
  'delete_file',
  'run_shell',
  'write_file',
  'edit_file',
  'create_document',
  'edit_document',
  'create_spreadsheet',
  'edit_spreadsheet',
  'edit_presentation',
  'vault_http_request',
  'server_run',
  'server_copy',
  'im_send_file',
  'a2a_delegate',
  'delegation_dispatch',
  'code_task_start',
  'browser_click',
  'browser_type'
])
const TOOL_NAMESPACE_RE = /^[A-Za-z0-9_-]+(?:[:./][A-Za-z0-9_-]+)*[:./]([A-Za-z0-9_-]+)$/

export const normalizeToolIdent = (raw: string): string =>
  raw.toLowerCase().replace(/[^a-z0-9]/g, '')

function splitToolIdentTokens(raw: string): string[] {
  return raw
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
}

export function isHighRiskToolParameter(paramName: string): boolean {
  const lower = paramName.trim().toLowerCase()
  const norm = normalizeToolIdent(paramName)
  if (HIGH_RISK_TOOL_PARAMETERS.has(lower) || HIGH_RISK_TOOL_PARAMETERS.has(norm)) {
    return true
  }
  return splitToolIdentTokens(paramName).some((tok) => HIGH_RISK_COMPOUND_TOKENS.has(tok))
}

export function isNoFuzzyToolTarget(toolName: string): boolean {
  const lower = toolName.trim().toLowerCase()
  return NO_FUZZY_TOOL_TARGETS.has(lower) || lower.startsWith('mcp__')
}

/** Curated safe tool-name aliases (normalized -> candidate Pelago Direct tool names). */
export const SAFE_TOOL_NAME_ALIASES: Readonly<Record<string, readonly string[]>> = {
  read: ['read_file'],
  viewfile: ['read_file'],
  openfile: ['read_file'],
  getfile: ['read_file'],
  showfile: ['read_file'],
  cat: ['read_file'],
  write: ['write_file'],
  writetofile: ['write_file'],
  createfile: ['write_file'],
  savefile: ['write_file'],
  createdocx: ['create_document'],
  createword: ['create_document'],
  createworddocument: ['create_document'],
  editdocx: ['edit_document'],
  editword: ['edit_document'],
  editworddocument: ['edit_document'],
  modifydocx: ['edit_document'],
  modifyword: ['edit_document'],
  createexcel: ['create_spreadsheet'],
  createxlsx: ['create_spreadsheet'],
  createworkbook: ['create_spreadsheet'],
  editexcel: ['edit_spreadsheet'],
  editxlsx: ['edit_spreadsheet'],
  editworkbook: ['edit_spreadsheet'],
  modifyexcel: ['edit_spreadsheet'],
  modifyspreadsheet: ['edit_spreadsheet'],
  updatespreadsheet: ['edit_spreadsheet'],
  updateexcel: ['edit_spreadsheet'],
  editpptx: ['edit_presentation'],
  editppt: ['edit_presentation'],
  editpowerpoint: ['edit_presentation'],
  editslides: ['edit_presentation'],
  modifypptx: ['edit_presentation'],
  modifypresentation: ['edit_presentation'],
  updatepresentation: ['edit_presentation'],
  edit: ['edit_file'],
  strreplace: ['edit_file'],
  strreplaceeditor: ['edit_file'],
  searchreplace: ['edit_file'],
  replaceinfile: ['edit_file'],
  patchfile: ['edit_file'],
  modifyfile: ['edit_file'],
  glob: ['list_files'],
  findfiles: ['list_files'],
  listdirectory: ['list_files'],
  listdir: ['list_files'],
  ls: ['list_files'],
  ripgrep: ['grep'],
  rg: ['grep'],
  grepsearch: ['grep'],
  searchcontent: ['grep'],
  searchtext: ['grep'],
  findinfiles: ['grep'],
  searchweb: ['web_search'],
  googlesearch: ['web_search'],
  fetch: ['web_fetch'],
  fetchurl: ['web_fetch'],
  askuser: ['ask_user_question'],
  askquestion: ['ask_user_question']
}

/**
 * Curated safe argument-name aliases (normalized -> candidate schema property names).
 * NEVER maps into high-risk/destructive targets (`command`, `url`, `delete`, `force`, `overwrite`, `rm`, `path`, `cwd`, `submit`, `method`).
 */
export const SAFE_ARG_KEY_ALIASES: Readonly<Record<string, readonly string[]>> = {
  startline: ['start_line'],
  fromline: ['start_line'],
  offset: ['start_line'],
  endline: ['end_line'],
  toline: ['end_line'],
  startpage: ['start_page'],
  endpage: ['end_page'],
  sheetname: ['sheet_name'],
  sheet: ['sheet_name'],
  outlineonly: ['outline_only'],
  exactpages: ['exact_pages'],
  maxresults: ['max_results'],
  maxcount: ['max_results'],
  limit: ['max_results'],
  headlimit: ['max_results'],
  casesensitive: ['case_sensitive'],
  globpattern: ['glob', 'pattern'],
  filepattern: ['glob'],
  include: ['glob'],
  searchpattern: ['pattern'],
  regexp: ['pattern'],
  search: ['pattern', 'query', 'old_text'],
  keyword: ['query', 'pattern'],
  timeout: ['timeout_ms'],
  contents: ['content'],
  content: ['markdown'],
  body: ['content', 'markdown'],
  text: ['content', 'text', 'markdown'],
  oldstring: ['old_text'],
  oldstr: ['old_text'],
  original: ['old_text'],
  originalstring: ['old_text'],
  searchtext: ['old_text'],
  find: ['old_text'],
  before: ['old_text'],
  newstring: ['new_text'],
  newstr: ['new_text'],
  replacement: ['new_text'],
  replacementstring: ['new_text'],
  replacetext: ['new_text'],
  after: ['new_text'],
  updated: ['new_text'],
  all: ['replace_all'],
  global: ['replace_all'],
  edits: ['hashline_edits'],
  lineedits: ['hashline_edits'],
  usehashline: ['hashline'],
  hashlines: ['hashline']
}

export function isBoundedEditDistanceOne(a: string, b: string): boolean {
  if (a === b) {
    return true
  }
  if (Math.abs(a.length - b.length) > 1) {
    return false
  }
  let i = 0
  let j = 0
  let edits = 0
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      i += 1
      j += 1
      continue
    }
    edits += 1
    if (edits > 1) {
      return false
    }
    if (a.length === b.length) {
      if (i + 1 < a.length && a[i] === b[i + 1] && a[i + 1] === b[i]) {
        i += 2
        j += 2
      } else {
        i += 1
        j += 1
      }
    } else if (a.length > b.length) {
      i += 1
    } else {
      j += 1
    }
  }
  if (i < a.length || j < b.length) {
    edits += 1
  }
  return edits <= 1
}

function stripNamespacePrefix(name: string): string {
  if (name.startsWith('mcp__')) {
    return name
  }
  const m = TOOL_NAMESPACE_RE.exec(name)
  return m ? m[1]! : name
}

/** Resolves a misnamed/typo'd tool name strictly within `availableTools`. */
export function resolveDirectToolName(
  requested: string,
  availableTools: readonly Pick<ModelFabricIrTool, 'name'>[]
): string | null {
  const trimmed = requested.trim()
  if (!trimmed) {
    return null
  }
  const names = availableTools.map((t) => t.name)
  if (names.includes(trimmed)) {
    return trimmed
  }
  const byNorm = new Map<string, string>()
  for (const name of names) {
    const norm = normalizeToolIdent(name)
    if (!byNorm.has(norm)) {
      byNorm.set(norm, name)
    }
  }
  const bare = stripNamespacePrefix(trimmed)
  if (bare !== trimmed && names.includes(bare)) {
    return bare
  }
  const reqNorm = normalizeToolIdent(bare)
  const directNorm = byNorm.get(reqNorm)
  if (directNorm) {
    return directNorm
  }
  for (const candidate of SAFE_TOOL_NAME_ALIASES[reqNorm] ?? []) {
    const resolved = byNorm.get(normalizeToolIdent(candidate))
    if (resolved) {
      return resolved
    }
  }
  if (reqNorm.length >= 5) {
    const fuzzyMatches: string[] = []
    for (const name of names) {
      if (!isNoFuzzyToolTarget(name) && isBoundedEditDistanceOne(reqNorm, normalizeToolIdent(name))) {
        fuzzyMatches.push(name)
      }
    }
    if (fuzzyMatches.length === 1) {
      return fuzzyMatches[0]!
    }
  }
  return null
}
