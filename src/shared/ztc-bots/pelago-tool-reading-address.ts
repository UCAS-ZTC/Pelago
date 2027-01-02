// What an address in a pasted text leads to: a server of tools, a web service with its key, the page of a project, or
// the site of an online service. Codes stand in place of the keys already.
import { PELAGO_KEPT_SECRET_REFS_IN_TEXT, type PelagoCompanyToolDraft } from './pelago-company-tool'
import type { PelagoReadTool, PelagoUnreadReason } from './pelago-tool-reading'

type WebService = Extract<PelagoCompanyToolDraft, { kind: 'web_service' }>
export type WebMethod = WebService['method']
export const WEB_METHODS: readonly WebMethod[] = ['GET', 'POST', 'PUT', 'PATCH']

const ADDRESS = /https?:\/\/[^\s"'<>\uff0c\u3002]+/gi
const TOOL_SERVER_ADDRESS = /^https?:\/\/\S*(?:[/.]mcp\b|\bmcp\.|\/sse\b)\S*$/i
/** Where programs are published: a link there is a page to read, never the program itself. */
const PROJECT_HOSTS: ReadonlySet<string> = new Set([
  'github.com', 'gist.github.com', 'gitlab.com', 'bitbucket.org', 'gitee.com', 'npmjs.com', 'pypi.org'
])
/** Services that want the key in a header of their own. */
const OWN_HEADER: ReadonlyMap<string, string> = new Map([
  ['api.exa.ai', 'x-api-key'],
  ['api.anthropic.com', 'x-api-key'],
  ['api.search.brave.com', 'X-Subscription-Token'],
  ['google.serper.dev', 'X-API-KEY']
])
const BEARER_HOSTS: ReadonlySet<string> = new Set(['api.tavily.com', 'api.openai.com', 'api.github.com', 'api.notion.com', 'api.deepseek.com'])

export const codesIn = (text: string): string[] => [...new Set(text.match(PELAGO_KEPT_SECRET_REFS_IN_TEXT))]

export function plainUrl(raw: string): URL | null {
  try {
    const url = new URL(raw.replace(/[),.;\u3002\uff0c\uff1b]+$/, ''))
    return url.protocol === 'https:' || url.protocol === 'http:' ? url : null
  } catch {
    return null
  }
}

export const isToolServerAddress = (url: URL): boolean => TOOL_SERVER_ADDRESS.test(url.href) && !isProjectPage(url)

function isProjectPage(url: URL): boolean {
  return PROJECT_HOSTS.has(url.hostname.replace(/^www\./, '')) && url.pathname.length > 1 && !url.pathname.startsWith('/api/')
}

/** An address that is no tool by itself, and what it is instead. */
export function reasonOfAddress(url: URL): PelagoUnreadReason | null {
  if (isProjectPage(url)) {
    return { is: 'project_page', address: url.href }
  }
  const host = url.hostname
  if (host.endsWith('.atlassian.net') && !url.pathname.startsWith('/rest/')) {
    return { is: 'online_service', service: 'jira', address: url.origin }
  }
  if (host === 'linear.app') {
    return { is: 'online_service', service: 'linear', address: url.origin }
  }
  return host.startsWith('gitea.') && !url.pathname.startsWith('/api/')
    ? { is: 'online_service', service: 'gitea', address: url.origin }
    : null
}

/** api.exa.ai -> Exa */
function serviceName(url: URL): string {
  const labels = url.hostname.split('.')
  const word = /^[\d.:[\]]+$/.test(url.hostname) || labels.length < 2 ? url.hostname : labels.at(-2)!
  return word.charAt(0).toUpperCase() + word.slice(1)
}

/** "Name: Orders", or a few words alone on the first line above the address. */
function nameSaid(text: string): string | null {
  const labelled = /^[ \t]*(?:name|title|\u540d\u79f0|\u540d\u7a31|\u540d\u5b57)[ \t]*[:=\uff1a][ \t]*(\S[^\r\n]{0,59})$/im.exec(text)?.[1]
  const [first = '', ...rest] = text.trim().split(/\r?\n/)
  const line = labelled?.trim() ?? (rest.some((next) => next.trim()) ? first.trim() : '')
  const isName = line.length > 0 && line.length <= 40 && line.split(/\s+/).length <= 5 &&
    codesIn(line).length === 0 && !/:\/\/|[:=;,.!?\uff1a\uff1b\uff0c\u3002\uff01\uff1f{}[\]]/.test(line)
  return isName ? line : null
}

/** What stands before each key on its line, for the owner to tell them apart. */
function keysOf(text: string, codes: readonly string[]): { ref: string; label: string }[] {
  return codes.map((ref) => {
    const before = text.slice(0, text.indexOf(ref)).split(/\r?\n/).at(-1)!
    return { ref, label: before.replace(PELAGO_KEPT_SECRET_REFS_IN_TEXT, '').replace(/[\s:=\uff1a"'`]+$/, '').trim().slice(-40) }
  })
}

export function webService(input: {
  url: URL
  method: WebMethod
  headers: readonly [string, string][]
  login: string
  name?: string | null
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
      name: input.name ?? serviceName(url),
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

/** A server of tools at an address, with its key in a header unless the address holds it. */
export function toolServerAt(url: URL, headers: Record<string, string>, name: string): PelagoReadTool {
  return {
    draft: {
      kind: 'tool_server',
      name,
      forWhom: { who: 'everyone' },
      run: { by: 'url', url: url.href, ...(Object.keys(headers).length > 0 ? { headers } : {}) }
    },
    missing: []
  }
}

/** The address, the name and the key, each in a place of its own. */
export function readAddress(text: string, codes: readonly string[]): PelagoReadTool | null {
  const said = /(?<![A-Za-z])(GET|POST|PUT|PATCH)\s+(https?:\/\/[^\s"'<>\uff0c\u3002]+)/.exec(text)
  const found = said?.[2] ?? text.match(ADDRESS)?.[0]
  const url = plainUrl(found ?? '')
  if (!url || !found) {
    return null
  }
  const name = nameSaid(text)
  // A code in the host or the account of an address is no key Pelago can send.
  const inAddress = codesIn(`${url.pathname}${url.search}`)
  const loose = codes.filter((code) => !inAddress.includes(code))
  // Nothing but the address and a name: whoever pasted that means the address, not a sentence around it.
  const isAlone = text.replace(found, '').replace(name ?? '', '').trim() === ''
  if (codes.length === 0 && !isAlone && !isToolServerAddress(url)) {
    return null
  }
  const code = loose[0]
  // "Token: <key>" is what the vendor calls it, "x-api-key: <key>" is a header.
  const headerSaid =
    (code && new RegExp(`\\b(x-[a-z-]*(?:key|token|secret))["'\`]?\\s*[:=]?\\s*\\W{0,3}[^\\s:]{0,12}\\s*${code}`, 'i').exec(text)?.[1]) ||
    /\bx-api-key\b/i.exec(text)?.[0]
  const isBearer = code !== undefined && new RegExp(`Bearer\\s+\\W?[^\\s:]{0,12}\\s*${code}`, 'i').test(text)
  const read = isToolServerAddress(url)
    ? toolServerAt(
        url,
        !code ? {} : headerSaid && !isBearer ? { [headerSaid]: code } : { Authorization: `Bearer ${code}` },
        name ?? serviceName(url)
      )
    : webService({
        url,
        method: WEB_METHODS.find((method) => method === said?.[1]) ?? 'GET',
        headers: isBearer ? [['Authorization', `Bearer ${code}`]] : [],
        login: '',
        name,
        code,
        headerSaid
      })
  return loose.length > 1 && inAddress.length === 0
    ? { ...read, missing: [...read.missing, 'whichKey'], keys: keysOf(text, loose) }
    : read
}

/** The same tool with another of the keys that stood in the text. */
export function withOtherKey(draft: PelagoCompanyToolDraft, ref: string): PelagoCompanyToolDraft {
  const [now] = codesIn(JSON.stringify(draft))
  return now ? (JSON.parse(JSON.stringify(draft).replaceAll(now, ref)) as PelagoCompanyToolDraft) : draft
}
