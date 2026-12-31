// Declarative hand-written argument-name aliases and high-risk parameter sets (W1-02).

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
export const HIGH_RISK_COMPOUND_TOKENS: ReadonlySet<string> = new Set([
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
