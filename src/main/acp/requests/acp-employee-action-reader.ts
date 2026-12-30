// Reads what an ACP tool call does. An agent may write a path, a command or an address under many names; when two
// places disagree, or none says it, the call is "unclear" and is never allowed on a guess.
import { fileURLToPath } from 'node:url'
import type {
  EmployeeAction,
  EmployeeFileChangeEvidence
} from '../../employee-actions/employee-action'
import type { ToolCallUpdate } from '../generated/acp-protocol.generated'

export type AcpCallFacts = Pick<
  ToolCallUpdate,
  'kind' | 'title' | 'name' | 'locations' | 'content'
> & {
  /** Every input the call was told with; two that differ make it unclear. */
  inputs: readonly unknown[]
}

function mergeContent(
  known: AcpCallFacts['content'],
  update: ToolCallUpdate['content']
): AcpCallFacts['content'] {
  if (update === undefined || update === null) {
    return known
  }
  const updateDiffPaths = new Set(
    update.flatMap((entry) => (entry.type === 'diff' ? [entry.path] : []))
  )
  const keptKnownDiffs = (known ?? []).filter(
    (entry) => entry.type === 'diff' && !updateDiffPaths.has(entry.path)
  )
  return keptKnownDiffs.length > 0 ? [...keptKnownDiffs, ...update] : update
}

export function mergeAcpCall(
  known: AcpCallFacts | undefined,
  update: Partial<ToolCallUpdate>
): AcpCallFacts {
  return {
    kind: update.kind ?? known?.kind,
    title: update.title ?? known?.title,
    name: update.name ?? known?.name,
    locations: update.locations ?? known?.locations,
    content: mergeContent(known?.content, update.content),
    inputs:
      update.rawInput === undefined || update.rawInput === null
        ? (known?.inputs ?? [])
        : [...(known?.inputs ?? []), update.rawInput].slice(-4)
  }
}

const WINDOWS_PATH_RE = /^[a-z]:[\\/]/i

/** agy names one file as `D:\a.txt` in its input and as `/D:/a.txt` in its report. Only a call on Windows is read so:
 *  elsewhere the second is a folder of its own. */
function hostPath(raw: string, isWindowsCall: boolean): string {
  return isWindowsCall && WINDOWS_PATH_RE.test(raw.slice(1)) && raw.startsWith('/') ? raw.slice(1) : raw
}

function isWindowsCall(inputs: readonly unknown[]): boolean {
  return (
    process.platform === 'win32' ||
    inputs.filter(isFields).some((input) => values(input, PATH_KEYS).some((path) => WINDOWS_PATH_RE.test(path)))
  )
}

/** Per-file ACP diff blocks reported on this call, with `file:` URIs normalized to filesystem paths. */
export function acpCallFileChanges(facts: AcpCallFacts): EmployeeFileChangeEvidence[] {
  const out: EmployeeFileChangeEvidence[] = []
  const onWindows = isWindowsCall(facts.inputs)
  for (const entry of facts.content ?? []) {
    if (entry.type !== 'diff') {
      continue
    }
    let path = entry.path
    if (/^file:/i.test(path)) {
      try {
        path = fileURLToPath(path)
      } catch {
        continue
      }
    } else if (/^[a-z][a-z0-9+.-]+:\/\//i.test(path)) {
      continue
    }
    path = hostPath(path, onWindows)
    out.push({
      kind: 'acp_diff',
      path,
      oldText: entry.oldText,
      newText: entry.newText
    })
  }
  return out
}

type Fields = Record<string, unknown>

const isFields = (value: unknown): value is Fields =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const keyOf = (name: string): string => name.toLowerCase().replace(/[^a-z]/g, '')
const COMMAND_KEYS = new Set(['command', 'commandline', 'cmd', 'script'])
const CWD_KEYS = new Set(['cwd', 'workingdirectory', 'workingdir', 'workdir'])
const PURPOSE_KEYS = new Set(['purpose', 'reason', 'description', 'justification', 'explanation'])
const PATH_KEYS = new Set(
  ('path paths file files filepath filename targetfile absolutepath directory directorypath dir ' +
    'searchpath searchdirectory source src destination dest oldpath newpath from to uri').split(' ')
)
const QUERY_KEYS = new Set(['query', 'q', 'searchquery'])
const DOMAIN_KEYS = new Set(['domain', 'domains', 'site', 'sites'])
const FETCH_URL_KEYS = new Set(['url', 'uri', 'website', 'webpage'])
const WEB_TOOL_RE = /web/i
const WEB_FETCH_TOOL_RE =
  /(?:web|url|page|http).*(?:fetch|read|get|open|load|browse)|(?:fetch|read|get).*(?:web|url|page)/i
const HTTP_URL_RE = /^https?:\/\//i
const LOCAL_SEARCH_RE = /grep|glob|find|search_?files|list/i
const ABSOLUTE_RE = /^(?:[a-z]:[\\/]|\/|~|\\\\|file:)/i

function values(input: Fields, keys: ReadonlySet<string>): string[] {
  return Object.entries(input).flatMap(([name, value]) => {
    if (!keys.has(keyOf(name))) {
      return []
    }
    const listed = Array.isArray(value) ? value : [value]
    return listed.filter((entry): entry is string => typeof entry === 'string' && entry !== '')
  })
}

/** Paths under any name at all: what is not known as a path still counts when it looks like one. */
function pathsOf(facts: AcpCallFacts, inputs: readonly Fields[]): string[] | null {
  const named = inputs.flatMap((input) => values(input, PATH_KEYS))
  const others = inputs.flatMap((input) =>
    Object.entries(input).flatMap(([name, value]) =>
      !PATH_KEYS.has(keyOf(name)) &&
      !CWD_KEYS.has(keyOf(name)) &&
      typeof value === 'string' &&
      value.length < 400 &&
      !/[\r\n]/.test(value) &&
      ABSOLUTE_RE.test(value)
        ? [value]
        : []
    )
  )
  const shown = [
    ...(facts.locations ?? []).map(({ path }) => path),
    ...(facts.content ?? []).flatMap((entry) => (entry.type === 'diff' ? [entry.path] : []))
  ]
  const onWindows = isWindowsCall(inputs)
  const paths = new Map<string, string>()
  const add = (path: string): void => {
    const key = WINDOWS_PATH_RE.test(path) ? path.replaceAll('\\', '/').toLowerCase() : path
    if (!paths.has(key)) {
      paths.set(key, path)
    }
  }
  for (const raw of [...named, ...others, ...shown]) {
    if (/^file:/i.test(raw)) {
      try {
        add(fileURLToPath(raw))
      } catch {
        return null
      }
    } else if (/^[a-z][a-z0-9+.-]+:\/\//i.test(raw)) {
      return null
    } else {
      add(hostPath(raw, onWindows))
    }
  }
  return [...paths.values()]
}

function commandOf(
  inputs: readonly Fields[]
): { command: string; cwd?: string; purpose?: string } | 'none' | 'unclear' {
  const commands = new Set(inputs.flatMap((input) => values(input, COMMAND_KEYS)))
  const folders = new Set(inputs.flatMap((input) => values(input, CWD_KEYS)))
  const isList = inputs.some((input) =>
    Object.entries(input).some(([name, value]) => COMMAND_KEYS.has(keyOf(name)) && Array.isArray(value))
  )
  if (isList || commands.size > 1 || folders.size > 1) {
    return 'unclear'
  }
  const [command] = commands
  const [cwd] = folders
  if (command === undefined) {
    return 'none'
  }
  const rawPurpose = inputs.flatMap((input) => values(input, PURPOSE_KEYS)).at(-1)?.trim()
  const purpose = rawPurpose && rawPurpose !== command.trim() ? rawPurpose : undefined
  return {
    command,
    ...(cwd === undefined ? {} : { cwd }),
    ...(purpose ? { purpose } : {})
  }
}

function mcpOf(facts: AcpCallFacts, inputs: readonly Fields[]): EmployeeAction | null {
  for (const input of inputs) {
    const read = (key: string): unknown =>
      Object.entries(input).find(([name]) => keyOf(name) === key)?.[1]
    const [server, tool, args] = [read('servername'), read('toolname'), read('arguments')]
    if (typeof server === 'string' && typeof tool === 'string') {
      return { kind: 'tool', server, tool, args: isFields(args) ? args : { arguments: args } }
    }
  }
  const named = /^mcp__(.+?)__(.+)$/.exec(facts.name ?? '')
  return named
    ? { kind: 'tool', server: named[1]!, tool: named[2]!, args: inputs.at(-1) ?? {} }
    : null
}

export function readAcpEmployeeAction(facts: AcpCallFacts): EmployeeAction {
  const inputs = facts.inputs.filter(isFields)
  const unclear: EmployeeAction = {
    kind: 'unclear',
    label: facts.title ?? facts.name ?? facts.kind ?? 'an action',
    detail: inputs.length > 0 ? JSON.stringify(inputs.at(-1), null, 2) : (facts.title ?? '')
  }
  if (inputs.length !== facts.inputs.length) {
    return unclear
  }
  const mcp = mcpOf(facts, inputs)
  if (mcp) {
    return mcp
  }
  const command = commandOf(inputs)
  if (command === 'unclear') {
    return unclear
  }
  if (command !== 'none') {
    // A call that is said to be a file edit and carries a command does more than it says.
    return facts.kind === 'execute' || facts.kind === undefined || facts.kind === null
      ? { kind: 'command', ...command }
      : unclear
  }
  const name = facts.name ?? ''
  const queries = [...new Set(inputs.flatMap((input) => values(input, QUERY_KEYS)))]
  const urls = [...new Set(inputs.flatMap((input) => values(input, FETCH_URL_KEYS)))]
  if (facts.kind === 'fetch' && urls.length === 1) {
    return { kind: 'fetch', url: urls[0]! }
  }
  const webFetchUrls = urls.filter((entry) => HTTP_URL_RE.test(entry))
  if (webFetchUrls.length === 1 && WEB_FETCH_TOOL_RE.test(name)) {
    return { kind: 'fetch', url: webFetchUrls[0]! }
  }
  const searchDomains = (): string[] => [
    ...new Set(
      inputs
        .flatMap((input) => values(input, DOMAIN_KEYS))
        .flatMap((entry) => entry.split(','))
        .map((entry) => entry.trim())
        .filter(Boolean)
    )
  ]
  if (queries.length === 1 && WEB_TOOL_RE.test(name || (facts.title ?? ''))) {
    const domains = searchDomains()
    return {
      kind: 'search',
      query: queries[0]!,
      ...(domains.length > 0 ? { domains } : {})
    }
  }
  const paths = pathsOf(facts, inputs)
  if (paths === null) {
    return unclear
  }
  switch (facts.kind) {
    case 'read':
      return paths.length > 0 ? { kind: 'read', paths } : unclear
    case 'search': {
      if (paths.length > 0) {
        return { kind: 'read', paths }
      }
      if (LOCAL_SEARCH_RE.test(name) || LOCAL_SEARCH_RE.test(facts.title ?? '')) {
        return { kind: 'read', paths: ['.'] }
      }
      // Built-in ACP web search (e.g. agy 1.6.x) omits `name` and reports `kind: "search"` with
      // `rawInput.query` and no local paths.
      if (queries.length === 1) {
        const domains = searchDomains()
        return {
          kind: 'search',
          query: queries[0]!,
          ...(domains.length > 0 ? { domains } : {})
        }
      }
      return unclear
    }
    case 'edit': {
      if (paths.length === 0) {
        return unclear
      }
      const diffEmpties = (facts.content ?? []).some(
        (entry) =>
          entry.type === 'diff' &&
          entry.newText.trim().length === 0 &&
          (entry.oldText == null || entry.oldText.trim().length > 0)
      )
      const inputEmpties = inputs.some((inp) => {
        const entries = Object.entries(inp)
        const hasPartialKey = entries.some(([k]) =>
          ['oldtext', 'oldstring', 'targetcontent', 'replacementchunks', 'edits'].includes(keyOf(k))
        )
        if (hasPartialKey) {
          return false
        }
        return entries.some(
          ([k, v]) =>
            ['content', 'codecontent', 'filecontent', 'text', 'newtext'].includes(keyOf(k)) &&
            typeof v === 'string' &&
            v.trim().length === 0
        )
      })
      return { kind: 'write', paths, ...(diffEmpties || inputEmpties ? { emptiesFile: true } : {}) }
    }
    case 'delete':
      return paths.length > 0 ? { kind: 'delete', paths } : unclear
    default:
      return unclear
  }
}
