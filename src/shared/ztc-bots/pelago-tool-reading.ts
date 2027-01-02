// What a pasted text is: the login of a server, a web service with its key, or a server of tools (MCP). Codes stand
// in place of the passwords and keys already (`findSecrets`). What is not recognized goes to an employee.
import { parse as parseJsonc, type ParseError } from 'jsonc-parser'
import { parseMcpServersPaste } from '../bot-tool-paste'
import { botToolNameFrom, type BotToolServer } from '../bot-tools'
import { tokenizeCustomCommandTemplate } from '../source-control/ai/generation/commit-message-prompt'
import type { PelagoCompanyToolDraft } from './pelago-company-tool'
import {
  codesIn,
  isToolServerAddress,
  plainUrl,
  readAddress,
  reasonOfAddress,
  toolServerAt,
  WEB_METHODS,
  webService
} from './pelago-tool-reading-address'
import { readServerLogins } from './pelago-tool-reading-server'

export type PelagoReadTool = {
  /** For everyone, changes ask: the owner decides otherwise. */
  draft: PelagoCompanyToolDraft
  /** `user` and `keyGoes` hold a guess; `whichKey`: one of `keys` is in the draft, and it may be the wrong one. */
  missing: ('user' | 'secret' | 'keyGoes' | 'whichKey')[]
  keys?: { ref: string; label: string }[]
}

/** Why a text is no tool as it stands. */
export type PelagoUnreadReason =
  | { is: 'project_page'; address: string }
  | { is: 'online_service'; service: 'jira' | 'linear' | 'gitea'; address: string }
  | { is: 'unsupported'; what: 'sse' | 'variable' | 'own_sign_in' | 'toml' }
  /** A key, and no address it belongs to. */
  | { is: 'needs_address' }

export type PelagoToolReading =
  /** `skipped`: names in the same text that Pelago cannot add, and why. */
  | { is: 'tools'; tools: PelagoReadTool[]; skipped?: string[]; why?: PelagoUnreadReason }
  | { is: 'unknown'; hasSecret: boolean; why?: PelagoUnreadReason }

const STARTS_A_TOOL_SERVER =
  /^\s*(?:\$\s+)?(?:[A-Z_][A-Z0-9_]*=\S+\s+)*(?:npx|uvx|uv|pipx|bunx|pnpm|node|deno|python3?|docker|cmd(?:\.exe)?\s+\/c|(?:claude|codex)\s+mcp\s+add(?:-json)?)\s/m
/** One line that starts with the full path of a program. */
const PROGRAM_PATH = /^\s*(?:"[A-Za-z]:\\[^"\r\n]+"|[A-Za-z]:\\\S+\.(?:exe|cmd|bat)|"?\/(?:usr|opt|home|Users|bin|snap|Applications)\/[^\r\n]+)[^\r\n]*$/

function parseJson(text: string): unknown {
  const errors: ParseError[] = []
  const source = text.trim()
  if (!/^[{["]/.test(source)) {
    return undefined
  }
  const value: unknown = parseJsonc(source.startsWith('"') ? `{${source}}` : source, errors, { allowTrailingComma: true })
  return errors.length === 0 && typeof value === 'object' && value !== null ? value : undefined
}

/** The settings inside a ``` block or between words. */
function jsonPart(text: string): string | null {
  const block = /```[a-z]*[ \t]*\r?\n([\s\S]*?)```/i.exec(text)?.[1]
  const [from, to] = [text.indexOf('{'), text.lastIndexOf('}')]
  return [block, from !== -1 && to > from ? text.slice(from, to + 1) : undefined].find(
    (part) => part !== undefined && parseJson(part) !== undefined
  ) ?? null
}

/** `cmd /c npx box-mcp` and the full path of a program say their name further on. */
function nameOf(server: BotToolServer): string {
  if ('url' in server) {
    return server.name
  }
  const isShell = /^cmd(?:\.exe)?$/i.test(server.command) && /^\/c$/i.test(server.args[0] ?? '')
  const program = /([^\\/]+?)(?:\.\w+)?$/.exec(server.command)?.[1] ?? ''
  const name = isShell ? botToolNameFrom(server.args.slice(1).join(' ')) : server.name
  return name === 'tool' && /[\\/]/.test(server.command) ? program : name
}

function toolServer(server: BotToolServer): PelagoReadTool {
  const common = { kind: 'tool_server', name: server.name, forWhom: { who: 'everyone' } } as const
  return {
    draft:
      'url' in server
        ? { ...common, run: { by: 'url', url: server.url, ...(server.headers ? { headers: server.headers } : {}) } }
        : { ...common, run: { by: 'command', command: server.command, args: server.args ?? [], ...(server.env ? { env: server.env } : {}) } },
    missing: []
  }
}

function readToolServers(text: string, json: unknown, platform: NodeJS.Platform): PelagoReadTool[] {
  const url = plainUrl(text.trim())
  const isAddressAlone = url !== null && !/\s/.test(text.trim()) && isToolServerAddress(url)
  if (json === undefined && !STARTS_A_TOOL_SERVER.test(text) && !PROGRAM_PATH.test(text.trim()) && !isAddressAlone) {
    return []
  }
  try {
    return parseMcpServersPaste(text, platform).map((server) =>
      toolServer(json === undefined ? { ...server, name: nameOf(server) } : server)
    )
  } catch {
    return []
  }
}

const objectOf = (value: unknown): Record<string, unknown> | null =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? Object.fromEntries(Object.entries(value)) : null

/** The names in a block of settings that Pelago cannot add as they stand. */
function unreadInBlock(json: unknown, platform: NodeJS.Platform): string[] {
  const root = objectOf(json)
  return Object.entries(objectOf(root?.mcpServers ?? root?.servers) ?? {}).flatMap(([name, entry]) =>
    readToolServers(JSON.stringify({ mcpServers: { [name]: entry } }), entry, platform).length === 0 ? [name] : []
  )
}

function unsupportedIn(text: string, json: unknown): PelagoUnreadReason | undefined {
  if (/^\s*\[mcp_servers\.[^\]\r\n]+\]/m.test(text)) {
    return { is: 'unsupported', what: 'toml' }
  }
  if (json === undefined && !STARTS_A_TOOL_SERVER.test(text)) {
    return undefined
  }
  const what =
    /"(?:type|transport)"\s*:\s*"sse"|--transport[ =]sse\b/i.test(text)
      ? 'sse'
      : (json === undefined ? /\$\{?[A-Za-z_]\w*/ : /\$\{[A-Za-z_]\w*/).test(text)
        ? 'variable'
        : /"(?:oauth|client_?id)"\s*:|--client-id\b/i.test(text)
          ? 'own_sign_in'
          : null
  return what ? { is: 'unsupported', what } : undefined
}

function curlWords(text: string): string[] | null {
  const from = text.search(/(?<![\w./-])curl(?:\.exe)?\s/)
  if (from === -1) {
    return null
  }
  const line = text.slice(from).replace(/[\\^`]\r?\n/g, ' ')
  const parsed = tokenizeCustomCommandTemplate(line, 'escape')
  return parsed.ok ? parsed.tokens.slice(1) : null
}

function readCurl(text: string): PelagoReadTool | null {
  const words = curlWords(text)
  if (!words) {
    return null
  }
  let method = ''
  let body = ''
  let login = ''
  let url: URL | null = null
  const headers: [string, string][] = []
  for (let index = 0; index < words.length; index += 1) {
    const [, option = '', joined] = /^(--?[a-zA-Z-]+)(?:=(.*))?$/s.exec(words[index]!) ?? []
    const value = (): string => joined ?? words[++index] ?? ''
    if (option === '-X' || option === '--request') {
      method = value().toUpperCase()
    } else if (option === '-H' || option === '--header') {
      const [name = '', ...rest] = value().split(':')
      headers.push([name.trim(), rest.join(':').trim()])
    } else if (/^(?:-d|--json|--data(?:-raw|-binary|-urlencode)?)$/.test(option)) {
      body = value()
    } else if (option === '-u' || option === '--user') {
      login = value()
    } else if (option === '--url') {
      url = plainUrl(value())
    } else if (!option) {
      url ??= plainUrl(words[index]!)
    }
  }
  const verb = WEB_METHODS.find((name) => name === (method || (body ? 'POST' : 'GET')))
  if (!url || !verb || reasonOfAddress(url)) {
    return null
  }
  if (isToolServerAddress(url) && !login) {
    const own = headers.filter(([name]) => !/^(?:content-type|accept|mcp-[a-z-]+)$/i.test(name))
    return toolServerAt(url, Object.fromEntries(own), botToolNameFrom(url.href))
  }
  const others = headers.filter(([, value]) => codesIn(value).length === 0).map(([name, value]) => `${name}: ${value}`)
  const sample = [`${verb} ${url.origin}${url.pathname}`, ...others, ...(body && codesIn(body).length === 0 ? [body] : [])].join('\n')
  return webService({ url, method: verb, headers, login, howToUse: sample.length <= 1_000 && (others.length > 0 || body) ? sample : undefined })
}

/** `privateKeys`: the codes that stand for private keys. */
export function readToolConfig(
  textWithCodes: string,
  platform: NodeJS.Platform,
  privateKeys: ReadonlySet<string> = new Set()
): PelagoToolReading {
  // The chat shows a code inside a sign: only the code counts here.
  const given = textWithCodes.replace(/\u3014[^\u3014\u3015]*?(k\d[0-9a-z]{6})\u3015/g, '$1')
  const codes = codesIn(given)
  const isCurl = curlWords(given) !== null
  const part = parseJson(given) === undefined && !isCurl && !STARTS_A_TOOL_SERVER.test(given) ? jsonPart(given) : null
  const text = part ?? given
  const json = parseJson(text)
  const curl = json === undefined ? readCurl(text) : null
  const servers = curl ? [] : readServerLogins(text, json, codes, privateKeys)
  const tools = curl ? [curl] : servers.length > 0 ? servers : readToolServers(text, json, platform)
  const unsupported = unsupportedIn(text, json)
  if (tools.length > 0) {
    const skipped = servers.length > 0 ? [] : unreadInBlock(json, platform)
    return { is: 'tools', tools, ...(skipped.length > 0 ? { skipped, ...(unsupported ? { why: unsupported } : {}) } : {}) }
  }
  const address = plainUrl(given.match(/https?:\/\/[^\s"'<>\uff0c\u3002]+/i)?.[0] ?? '')
  const why = unsupported ?? (address ? reasonOfAddress(address) : codes.length === 1 ? ({ is: 'needs_address' } as const) : null)
  const service = why || isCurl ? null : readAddress(given, codes)
  return service
    ? { is: 'tools', tools: [service] }
    : { is: 'unknown', hasSecret: codes.length > 0, ...(why ? { why } : {}) }
}
