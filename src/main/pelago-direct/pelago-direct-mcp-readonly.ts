// Classifies read-only queries on owner-registered host MCP tool servers.
// In balanced and autonomous modes these run without asking; in strict (approval) mode they still ask.
import type { PelagoDirectMcpToolMeta } from './pelago-direct-mcp-schema'

const QUERY_FIRST_WORDS: ReadonlySet<string> = new Set([
  'get',
  'list',
  'search',
  'find',
  'read',
  'query',
  'fetch',
  'show',
  'describe',
  'count',
  'lookup',
  'check'
])

/** Action words that indicate state change, sending, execution, or spending when present anywhere in the name.
 *  `order` is only mutating as the leading verb (blocked automatically because it is not in `QUERY_FIRST_WORDS`),
 *  so nouns like `list_orders` and `getOrder` remain queries. */
const MUTATING_TOOL_WORDS: ReadonlySet<string> = new Set([
  'create',
  'update',
  'delete',
  'remove',
  'set',
  'add',
  'send',
  'post',
  'write',
  'run',
  'exec',
  'execute',
  'pay',
  'buy',
  'put',
  'patch',
  'edit',
  'modify',
  'mutate',
  'insert',
  'upsert',
  'drop',
  'destroy',
  'purge',
  'wipe',
  'cancel',
  'revoke',
  'publish',
  'deploy',
  'submit',
  'transfer',
  'charge',
  'refund',
  'purchase',
  'approve',
  'reject',
  'close',
  'archive',
  'move',
  'rename',
  'copy',
  'upload',
  'install',
  'uninstall',
  'start',
  'stop',
  'restart',
  'kill',
  'trigger',
  'invoke',
  'dispatch',
  'spawn',
  'grant',
  'assign',
  'reset',
  'clear',
  'flush',
  'truncate',
  'append',
  'replace',
  'merge',
  'commit',
  'push'
])

/** Splits snake_case, kebab-case, camelCase, PascalCase, and acronym boundaries into lowercase words. */
export function splitToolNameWords(rawName: string): string[] {
  const trimmed = rawName.trim()
  if (!trimmed) {
    return []
  }
  const spaced = trimmed
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
  return spaced
    .split(/[^A-Za-z0-9]+/)
    .map((word) => word.toLowerCase())
    .filter(Boolean)
}

/** True when a tool's own annotations mark it read-only (and not destructive), or it carries no hints at all
 *  and its name unambiguously describes a read-only query. Fail closed whenever unsure. */
export function isReadOnlyMcpToolOperation(
  meta: Pick<PelagoDirectMcpToolMeta, 'rawToolName' | 'readOnlyHint' | 'destructiveHint' | 'hasToolHints'>
): boolean {
  if (meta.destructiveHint) {
    return false
  }
  if (meta.readOnlyHint) {
    return true
  }
  if (meta.hasToolHints === true) {
    return false
  }
  const words = splitToolNameWords(meta.rawToolName)
  if (words.length === 0 || !QUERY_FIRST_WORDS.has(words[0]!)) {
    return false
  }
  return !words.some((word) => MUTATING_TOOL_WORDS.has(word))
}

/** True only for a read-only query on a tool server registered in the host's own tool list (not employee-installed). */
export function isHostReadOnlyMcpQuery(meta: PelagoDirectMcpToolMeta | undefined): boolean {
  return Boolean(
    meta &&
      meta.serverSource === 'host' &&
      typeof meta.serverId === 'string' &&
      meta.serverId.trim().length > 0 &&
      isReadOnlyMcpToolOperation(meta)
  )
}
