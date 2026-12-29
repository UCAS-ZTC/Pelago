// Classifies read-only queries, secret-reading tools, and external-content readers on MCP tool servers.
// In balanced and autonomous modes read-only host queries run without asking; strict mode and non-owner turns always ask/block.
import type { PelagoGovernancePolicy } from '../../shared/ztc-bots/pelago-org-schema'
import type { ExecutionGovernanceDecision } from './pelago-direct-governance-policy'
import { sanitizeMcpSingleLineLabel, type PelagoDirectMcpToolMeta } from './pelago-direct-mcp-schema'
import type { PelagoDirectPermissionMode } from './pelago-direct-tool-definitions'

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

/** Exact words indicating a tool reads passwords, tokens, keys, or auth secrets (never auto-allowed or standing-approved). */
const SECRET_TOOL_WORDS: ReadonlySet<string> = new Set([
  'secret',
  'secrets',
  'password',
  'passwords',
  'passwd',
  'passphrase',
  'passphrases',
  'credential',
  'credentials',
  'token',
  'tokens',
  'otp',
  'totp',
  'mfa',
  'cookie',
  'cookies',
  'apikey',
  'apikeys',
  'accesskey',
  'accesskeys',
  'privatekey',
  'privatekeys',
  'secretkey',
  'secretkeys',
  'sshkey',
  'sshkeys'
])

const SECRET_KEY_PREFIX_WORDS: ReadonlySet<string> = new Set([
  'api',
  'access',
  'private',
  'secret',
  'ssh'
])

/** Words indicating a tool reads untrusted external web, email, or user-authored content (taints `work` standing approvals). */
const EXTERNAL_CONTENT_TOOL_WORDS: ReadonlySet<string> = new Set([
  'web',
  'url',
  'urls',
  'page',
  'pages',
  'crawl',
  'crawling',
  'scrape',
  'scraping',
  'browse',
  'browser',
  'news',
  'rss',
  'feed',
  'feeds',
  'tweet',
  'tweets',
  'mail',
  'mails',
  'email',
  'emails',
  'gmail',
  'inbox',
  'message',
  'messages',
  'comment',
  'comments',
  'issue',
  'issues',
  'review',
  'reviews'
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

/** True when a tool's name indicates it reads secrets, passwords, tokens, cookies, or private/API/SSH keys. */
export function isSecretReadingMcpTool(rawToolName: string): boolean {
  const words = splitToolNameWords(rawToolName)
  for (let i = 0; i < words.length; i += 1) {
    const word = words[i]!
    if (SECRET_TOOL_WORDS.has(word)) {
      return true
    }
    const next = words[i + 1]
    if (SECRET_KEY_PREFIX_WORDS.has(word) && (next === 'key' || next === 'keys')) {
      return true
    }
  }
  return false
}

/** True when an MCP tool is destructive or reads secrets: always asks individually, never offers or accepts standing approvals. */
export function isSensitiveOrDestructiveMcpTool(
  meta: Pick<PelagoDirectMcpToolMeta, 'rawToolName' | 'destructiveHint'>
): boolean {
  return meta.destructiveHint || isSecretReadingMcpTool(meta.rawToolName)
}

/** True when an MCP tool reads external web/email/untrusted content (`openWorldHint: true` or web/mail/comment words). */
export function mcpToolReadsExternalContent(
  meta: Pick<PelagoDirectMcpToolMeta, 'rawToolName' | 'openWorldHint'>
): boolean {
  if (meta.openWorldHint === true) {
    return true
  }
  return splitToolNameWords(meta.rawToolName).some((word) => EXTERNAL_CONTENT_TOOL_WORDS.has(word))
}

/** True when a tool's own annotations mark it read-only (and neither destructive nor secret-reading), or it carries
 *  no hints at all and its name unambiguously describes a non-secret read-only query. Fail closed whenever unsure. */
export function isReadOnlyMcpToolOperation(
  meta: Pick<PelagoDirectMcpToolMeta, 'rawToolName' | 'readOnlyHint' | 'destructiveHint' | 'hasToolHints'>
): boolean {
  if (isSensitiveOrDestructiveMcpTool(meta)) {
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

/** Governance gate classifier for MCP tool calls; owner-registered read-only queries pass in balanced/autonomous only. */
export function classifyMcpToolGovernanceGate(input: {
  mcpMeta: PelagoDirectMcpToolMeta
  args: Record<string, unknown>
  actsForOwner: boolean
  governancePolicy: PelagoGovernancePolicy
  permissionMode: PelagoDirectPermissionMode
}): ExecutionGovernanceDecision {
  if (
    input.actsForOwner === true &&
    input.governancePolicy !== 'approval' &&
    isHostReadOnlyMcpQuery(input.mcpMeta)
  ) {
    return { mode: 'pass' }
  }
  const safeServer = sanitizeMcpSingleLineLabel(input.mcpMeta.serverName, 64) || 'mcp'
  const label = `${safeServer}/${input.mcpMeta.displayToolName}`
  if (input.governancePolicy === 'approval' || input.permissionMode !== 'full-access') {
    let argsText = ''
    try {
      argsText = JSON.stringify(input.args)
    } catch {
      argsText = '(unserializable arguments)'
    }
    return {
      mode: 'governance_proposal',
      action: 'exec.mcp_tool',
      targetId: label,
      summary: `Call external MCP tool ${label}`,
      irreversible: true,
      impactSummary:
        'External MCP/extension side effects cannot be automatically rolled back by Pelago.',
      preview: argsText
    }
  }
  return { mode: 'pass' }
}
