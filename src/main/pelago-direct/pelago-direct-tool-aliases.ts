// Curated tool-name & argument-name alias tables, high-risk parameter redlines & typo matching (W1-02).
import { mergeOrderedNames, mergeOrderedRecord } from '../../shared/pelago-tools'
import type { ModelFabricIrTool } from '../model-fabric/model-fabric-ir-types'
import { cardNoFuzzyToolTargets, cardToolAliasEntries } from '../pelago-tools'
import {
  HIGH_RISK_COMPOUND_TOKENS,
  HIGH_RISK_TOOL_PARAMETERS,
  SAFE_ARG_KEY_ALIASES
} from './pelago-direct-tool-alias-tables'

export { HIGH_RISK_TOOL_PARAMETERS, SAFE_ARG_KEY_ALIASES }

/** Hand-written destructive/side-effecting tools not yet migrated to tool cards. */
export const HANDWRITTEN_NO_FUZZY_TOOL_TARGETS = [
  'delete_file',
  'run_shell',
  'write_file',
  'edit_file',
  'code_task_start'
] as const

/** Destructive or side-effecting tools that must NEVER be fuzzy-guessed via edit-distance typo matching. */
export const NO_FUZZY_TOOL_TARGETS: ReadonlySet<string> = new Set(
  mergeOrderedNames({
    tableName: 'NO_FUZZY_TOOL_TARGETS',
    generated: cardNoFuzzyToolTargets(),
    handwritten: HANDWRITTEN_NO_FUZZY_TOOL_TARGETS,
    insertBefore: {
      create_document: 'delegation_dispatch',
      edit_document: 'delegation_dispatch',
      create_spreadsheet: 'delegation_dispatch',
      edit_spreadsheet: 'delegation_dispatch',
      edit_presentation: 'delegation_dispatch',
      vault_http_request: 'delegation_dispatch',
      server_run: 'delegation_dispatch',
      server_copy: 'delegation_dispatch',
      im_send_file: 'delegation_dispatch',
      a2a_delegate: 'delegation_dispatch',
      delegation_dispatch: 'code_task_start'
    }
  })
)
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

/** Hand-written safe tool-name aliases not yet migrated to tool cards. */
export const HANDWRITTEN_SAFE_TOOL_NAME_ALIASES: Readonly<Record<string, readonly string[]>> = {
  write: ['write_file'],
  writetofile: ['write_file'],
  createfile: ['write_file'],
  savefile: ['write_file'],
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
  askuser: ['ask_user_question'],
  askquestion: ['ask_user_question']
}

/** Curated safe tool-name aliases (normalized -> candidate Pelago Direct tool names). */
export const SAFE_TOOL_NAME_ALIASES: Readonly<Record<string, readonly string[]>> =
  mergeOrderedRecord({
    tableName: 'SAFE_TOOL_NAME_ALIASES',
    generated: cardToolAliasEntries(),
    handwritten: Object.entries(HANDWRITTEN_SAFE_TOOL_NAME_ALIASES),
    insertBefore: {
      read: 'write',
      viewfile: 'write',
      openfile: 'write',
      getfile: 'write',
      showfile: 'write',
      cat: 'write',
      createdocx: 'edit',
      createword: 'edit',
      createworddocument: 'edit',
      editdocx: 'edit',
      editword: 'edit',
      editworddocument: 'edit',
      modifydocx: 'edit',
      modifyword: 'edit',
      createexcel: 'edit',
      createxlsx: 'edit',
      createworkbook: 'edit',
      editexcel: 'edit',
      editxlsx: 'edit',
      editworkbook: 'edit',
      modifyexcel: 'edit',
      modifyspreadsheet: 'edit',
      updatespreadsheet: 'edit',
      updateexcel: 'edit',
      editpptx: 'edit',
      editppt: 'edit',
      editpowerpoint: 'edit',
      editslides: 'edit',
      modifypptx: 'edit',
      modifypresentation: 'edit',
      updatepresentation: 'edit',
      searchweb: 'askuser',
      googlesearch: 'askuser',
      fetch: 'askuser',
      fetchurl: 'askuser'
    }
  })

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
  const aliasCandidates = Object.hasOwn(SAFE_TOOL_NAME_ALIASES, reqNorm)
    ? SAFE_TOOL_NAME_ALIASES[reqNorm]!
    : []
  for (const candidate of aliasCandidates) {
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
