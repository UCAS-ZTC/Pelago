// What a pasted text is: the login of a server, a web service with its key, or a server of tools (MCP). Codes stand
// in place of the passwords and keys already (`findSecrets`). What is not recognized goes to an employee.
import { parse as parseJsonc, type ParseError } from 'jsonc-parser'
import { parseMcpServersPaste } from '../bot-tool-paste'
import type { BotToolServer } from '../bot-tools'
import { tokenizeCustomCommandTemplate } from '../source-control/ai/generation/commit-message-prompt'
import { PELAGO_KEPT_SECRET_REFS_IN_TEXT, type PelagoCompanyToolDraft } from './pelago-company-tool'
import { readServerLogins } from './pelago-tool-reading-server'

export type PelagoReadTool = {
  /** For everyone, changes ask: the owner decides otherwise. */
  draft: PelagoCompanyToolDraft
  /** `user` and `keyGoes` hold a guess. */
  missing: ('user' | 'secret' | 'keyGoes')[]
}
export type PelagoToolReading = { is: 'tools'; tools: PelagoReadTool[] } | { is: 'unknown'; hasSecret: boolean }

type WebService = Extract<PelagoCompanyToolDraft, { kind: 'web_service' }>
type Method = WebService['method']

const METHODS: readonly Method[] = ['GET', 'POST', 'PUT', 'PATCH']
const STARTS_A_TOOL_SERVER =
  /^\s*(?:\$\s+)?(?:[A-Z_][A-Z0-9_]*=\S+\s+)*(?:npx|uvx|uv|pipx|bunx|pnpm|node|deno|python3?|docker|(?:claude|codex)\s+mcp\s+add(?:-json)?)\s/m
const TOOL_SERVER_ADDRESS = /^https?:\/\/\S*(?:[/.]mcp\b|\bmcp\.|\/sse\b)\S*$/i
/** Services that want the key in a header of their own. */
const OWN_HEADER: ReadonlyMap<string, string> = new Map([
  ['api.exa.ai', 'x-api-key'],
  ['api.anthropic.com', 'x-api-key'],
  ['api.search.brave.com', 'X-Subscription-Token'],
  ['google.serper.dev', 'X-API-KEY']
])
const BEARER_HOSTS: ReadonlySet<string> = new Set(['api.tavily.com', 'api.openai.com', 'api.github.com', 'api.notion.com', 'api.deepseek.com'])

const codesIn = (text: string): string[] => [...new Set(text.match(PELAGO_KEPT_SECRET_REFS_IN_TEXT))]

function parseJson(text: string): unknown {
  const errors: ParseError[] = []
  const source = text.trim()
  if (!/^[{["]/.test(source)) {
    return undefined
  }
  const value: unknown = parseJsonc(source.startsWith('"') ? `{${source}}` : source, errors, { allowTrailingComma: true })
  return errors.length === 0 && typeof value === 'object' && value !== null ? value : undefined
}

function plainUrl(raw: string): URL | null {
  try {
    const url = new URL(raw.replace(/[),.;\u3002\uff0c\uff1b]+$/, ''))
    return url.protocol === 'https:' || url.protocol === 'http:' ? url : null
  } catch {
    return null
  }
}

/** api.exa.ai -> Exa */
function serviceName(url: URL): string {
  const labels = url.hostname.split('.')
  const word = /^[\d.:[\]]+$/.test(url.hostname) || labels.length < 2 ? url.hostname : labels.at(-2)!
  return word.charAt(0).toUpperCase() + word.slice(1)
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
  if (json === undefined && !STARTS_A_TOOL_SERVER.test(text) && !TOOL_SERVER_ADDRESS.test(text.trim())) {
    return []
  }
  try {
    return parseMcpServersPaste(text, platform).map(toolServer)
  } catch {
    return []
  }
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
  const verb = METHODS.find((name) => name === (method || (body ? 'POST' : 'GET')))
  if (!url || !verb) {
    return null
  }
  const others = headers.filter(([, value]) => codesIn(value).length === 0).map(([name, value]) => `${name}: ${value}`)
  const sample = [`${verb} ${url.origin}${url.pathname}`, ...others, ...(body && codesIn(body).length === 0 ? [body] : [])].join('\n')
  return webService({ url, method: verb, headers, login, howToUse: sample.length <= 1_000 && (others.length > 0 || body) ? sample : undefined })
}

function webService(input: {
  url: URL
  method: Method
  headers: readonly [string, string][]
  login: string
  howToUse?: string
  code?: string
  headerSaid?: string
}): PelagoReadTool {
  const { url } = input
  const query = [...url.searchParams].find(([, value]) => codesIn(value).length > 0)
  const header = input.headers.find(([, value]) => codesIn(value).length > 0)
  const own = input.headerSaid ?? OWN_HEADER.get(url.hostname)
  const before = header?.[1].slice(0, header[1].search(PELAGO_KEPT_SECRET_REFS_IN_TEXT)) ?? ''
  const isBearer = header?.[0].toLowerCase() === 'authorization' && /^bearer\s+$/i.test(before)
  const keyGoes: WebService['keyGoes'] = header
    ? isBearer
      ? { as: 'bearer' }
      : { as: 'header', name: header[0], ...(before ? { prefix: before } : {}) }
    : query
      ? { as: 'query', name: query[0] }
      : codesIn(input.login).length > 0
        ? { as: 'basic', account: input.login.split(':')[0]! || 'user' }
        : own
          ? { as: 'header', name: own }
          : { as: 'bearer' }
  const secretRef = codesIn(header?.[1] ?? query?.[1] ?? input.login)[0] ?? input.code
  const isGuess = !header && !query && !codesIn(input.login).length && !own && !BEARER_HOSTS.has(url.hostname)
  return {
    draft: {
      kind: 'web_service',
      name: serviceName(url),
      forWhom: { who: 'everyone' },
      method: input.method,
      address: `${url.origin}${url.pathname}`,
      keyGoes,
      withoutAsking: false,
      ...(input.howToUse ? { howToUse: input.howToUse } : {}),
      ...(secretRef ? { secretRef } : {})
    },
    missing: [...(secretRef ? [] : (['secret'] as const)), ...(isGuess ? (['keyGoes'] as const) : [])]
  }
}

function readAddressWithKey(text: string, codes: readonly string[]): PelagoReadTool | null {
  const said = /(?<![A-Za-z])(GET|POST|PUT|PATCH)\s+(https?:\/\/[^\s"'<>\uff0c\u3002]+)/.exec(text)
  const url = plainUrl(said?.[2] ?? /https?:\/\/[^\s"'<>\uff0c\u3002]+/i.exec(text)?.[0] ?? '')
  if (!url || codes.length !== 1) {
    return null
  }
  const code = codes[0]!
  // "Token: <key>" is what the vendor calls it, "x-api-key: <key>" is a header.
  const headerSaid = new RegExp(`\\b(x-[a-z-]*(?:key|token|secret))["'\`]?\\s*[:=]?\\s*\\W{0,3}[^\\s:]{0,12}\\s*${code}`, 'i').exec(text)?.[1] ?? /\bx-api-key\b/i.exec(text)?.[0]
  const isBearer = new RegExp(`Bearer\\s+\\W?[^\\s:]{0,12}\\s*${code}`, 'i').test(text)
  return webService({
    url,
    method: METHODS.find((name) => name === said?.[1]) ?? 'GET',
    headers: isBearer ? [['Authorization', `Bearer ${code}`]] : [],
    login: '',
    code,
    headerSaid
  })
}

/** `privateKeys`: the codes that stand for private keys. */
export function readToolConfig(
  textWithCodes: string,
  platform: NodeJS.Platform,
  privateKeys: ReadonlySet<string> = new Set()
): PelagoToolReading {
  // The chat shows a code inside a sign: only the code counts here.
  const text = textWithCodes.replace(/\u3014[^\u3014\u3015]*?(k\d[0-9a-z]{6})\u3015/g, '$1')
  const codes = codesIn(text)
  const json = parseJson(text)
  const curl = json === undefined ? readCurl(text) : null
  const servers = curl ? [] : readServerLogins(text, json, codes, privateKeys)
  const tools = curl ? [curl] : servers.length > 0 ? servers : readToolServers(text, json, platform)
  if (tools.length > 0) {
    return { is: 'tools', tools }
  }
  const service = readAddressWithKey(text, codes)
  return service ? { is: 'tools', tools: [service] } : { is: 'unknown', hasSecret: codes.length > 0 }
}
