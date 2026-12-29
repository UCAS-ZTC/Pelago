// Reads the login of a server (SSH) out of what a vendor hands out: an ssh command, `ssh://`, a config block, JSON,
// labelled lines, or one line of words. Codes stand in place of the passwords already.
import type { PelagoReadTool } from './pelago-tool-reading'

type Login = { name?: string; host?: string; port?: number; user?: string; password?: string; key?: string; passphrase?: string }

const IPV4 = /^(?:\d{1,3}\.){3}\d{1,3}$/
const HOST = /^(?:(?:\d{1,3}\.){3}\d{1,3}|(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,24}|\[?[0-9a-f]*:[0-9a-f:.]+\]?)$/i
const CODE = /^k\d[0-9a-z]{6}$/
const USER = /^[a-z_][\w.@\\-]{0,63}$/i

// host, server, address / public IP; port; user name, account; password; private key
const LABELS: Record<Exclude<keyof Login, 'name'>, string> = {
  host: '(?:host[-_ ]?name|host|(?:public[-_ ]?|server[-_ ]?)?ip(?:v4)?(?:[-_ ]?address)?|server(?:[-_ ]?address)?|address|(?:\\u516c\\u7f51|\\u670d\\u52a1\\u5668|\\u4f3a\\u670d\\u5668|\\u4e3b\\u673a|\\u4e3b\\u6a5f)?\\s*(?:IP\\s*(?:\\u5730\\u5740)?|\\u5730\\u5740)|\\u670d\\u52a1\\u5668|\\u4f3a\\u670d\\u5668|\\u4e3b\\u673a(?:\\u540d)?|\\u4e3b\\u6a5f)',
  port: '(?:(?:ssh[-_ ]?)?port|(?:SSH\\s*)?(?:\\u7aef\\u53e3|\\u9023\\u63a5\\u57e0|\\u57e0)(?:\\u53f7)?)',
  user: '(?:user[-_ ]?name|user|login|account|\\u7528\\u6237\\u540d?|\\u7528\\u6236\\u540d?|\\u4f7f\\u7528\\u8005(?:\\u540d\\u7a31)?|\\u8d26\\u53f7|\\u8d26\\u6237|\\u5e10\\u53f7|\\u5e33\\u865f)',
  password: '(?:password|passwd|pwd|pass|\\u5bc6\\u7801|\\u5bc6\\u78bc|\\u53e3\\u4ee4)',
  key: '(?:(?:ssh[-_ ]?)?private[-_ ]?key|identity|\\u79c1\\u94a5|\\u79c1\\u9470)',
  passphrase: '(?:(?:key[-_ ]?)?passphrase)'
}
const labelled = new Map(
  Object.entries(LABELS).map(([field, label]) => [
    field,
    // is; colon, equals sign, full-width colon. A config block has a space only.
    new RegExp(`(?<![A-Za-z])${label}["'\`]?(?:\\s*(?:[:=\\uff1a]|\\u662f|\\u4e3a|\\u70ba)\\s*|[ \\t]+)["'\`]?([^\\s"'\`,;\\uff0c\\uff1b\\u3002]+)`, 'gi')
  ])
)

const portOf = (value: unknown): number | undefined => {
  const port = Number(value)
  return Number.isInteger(port) && port > 0 && port < 65_536 ? port : undefined
}
const isHost = (value: string | undefined): value is string => value !== undefined && HOST.test(value)

function firstLabelled(text: string, field: keyof typeof LABELS, isOne: (value: string) => boolean): string | undefined {
  for (const match of text.matchAll(labelled.get(field)!)) {
    if (isOne(match[1]!)) {
      return match[1]
    }
  }
  return undefined
}

function fromCommand(text: string): Login | null {
  const url = /\bssh:\/\/(?:([^\s:@/]+)(?::([^\s@/]+))?@)?([^\s:/]+)(?::(\d+))?/i.exec(text)
  if (url) {
    return { user: url[1], password: url[2], host: url[3], port: portOf(url[4]) }
  }
  for (const [, rest] of text.matchAll(/(?<![\w./-])ssh[ \t]+([^\n]+)/g)) {
    const words = rest!.replace(/["'`]/g, '').split(/[\s\uff0c\u3002]+/)
    const login: Login = {}
    for (let index = 0; index < words.length; index += 1) {
      const word = words[index]!
      const option = /^-([a-zA-Z])(.*)$/.exec(word)
      if (option && 'pliFJLRDowmcbeESWQIBO'.includes(option[1]!)) {
        const value = option[2] || words[++index] || ''
        if (option[1] === 'p') {
          login.port = portOf(value)
        } else if (option[1] === 'l') {
          login.user = value
        }
      } else if (!option && login.host === undefined) {
        const at = word.lastIndexOf('@')
        const [host, port] = IPV4.test(word.slice(at + 1).split(':')[0]!) ? word.slice(at + 1).split(':') : [word.slice(at + 1)]
        if (!isHost(host)) {
          break
        }
        login.host = host
        login.port ??= portOf(port)
        login.user = at > 0 ? word.slice(0, at).split(':')[0] : login.user
      }
    }
    if (login.host) {
      return login
    }
  }
  const bare = /(?<![\w./:@-])([a-z_][\w.-]*)(?::(k\d[0-9a-z]{6}))?@([A-Za-z0-9.-]+)(?::(\d+))?/i.exec(text)
  return bare && isHost(bare[3]) && (bare[2] || IPV4.test(bare[3]))
    ? { user: bare[1], password: bare[2], host: bare[3], port: portOf(bare[4]) }
    : null
}

/** `1.2.3.4 22 root k3f9a2b7`, also with `:`, `|`, `,` or `----` between. */
function fromWords(line: string): Login | null {
  const words = line.trim().split(/-{2,}|[\s|,:;\uff1a\uff0c]+/).filter(Boolean)
  const host = words.findIndex((word) => IPV4.test(word))
  const code = words.findIndex((word) => CODE.test(word))
  if (host === -1 || code < host || code - host > 3 || words.length > 6) {
    return null
  }
  const between = words.slice(host + 1, code)
  const user = between.find((word) => USER.test(word))
  return user ? { host: words[host], port: portOf(between.find((word) => /^\d+$/.test(word))), user, password: words[code] } : null
}

const textOf = (value: unknown): string | undefined =>
  typeof value === 'string' || typeof value === 'number' ? String(value).trim() || undefined : undefined

function fromObject(source: Record<string, unknown>): Login | null {
  // A server of tools may name a host in its environment.
  if ('mcpServers' in source || 'command' in source) {
    return null
  }
  const fields = new Map(Object.entries(source).map(([key, value]) => [key.toLowerCase().replace(/[-_ ]/g, ''), value]))
  const read = (...names: string[]): string | undefined =>
    names.map((name) => textOf(fields.get(name))).find((value) => value !== undefined)
  const host = read('host', 'hostname', 'ip', 'ipaddress', 'publicip', 'server', 'address', 'addr')
  const login: Login = {
    name: read('name', 'label', 'alias', 'title', 'remark'),
    host,
    port: portOf(read('port', 'sshport')),
    user: read('user', 'username', 'login', 'account'),
    password: read('password', 'passwd', 'pwd', 'pass'),
    key: read('privatekey', 'sshprivatekey', 'sshkey', 'identity', 'key'),
    passphrase: read('passphrase', 'keypassphrase')
  }
  if (isHost(host)) {
    return login.user || login.password || login.key ? login : null
  }
  for (const value of Object.values(source)) {
    const inner = typeof value === 'object' && value !== null && !Array.isArray(value) ? fromObject(Object.fromEntries(Object.entries(value))) : null
    if (inner) {
      return inner
    }
  }
  return null
}

function fromLabels(text: string): Login | null {
  const command = fromCommand(text)
  const isCode = (value: string): boolean => CODE.test(value)
  const login: Login = {
    host: command?.host ?? firstLabelled(text, 'host', (value) => isHost(value.split(':')[0])),
    user: command?.user ?? firstLabelled(text, 'user', (value) => USER.test(value) && !CODE.test(value)),
    port: command?.port ?? portOf(firstLabelled(text, 'port', (value) => portOf(value) !== undefined)),
    password: command?.password ?? firstLabelled(text, 'password', isCode),
    passphrase: firstLabelled(text, 'passphrase', isCode)
  }
  const [host, port] = login.host && !login.host.startsWith('[') && login.host.split(':').length === 2 ? login.host.split(':') : [login.host]
  login.host = host
  login.port ??= portOf(port)
  if (!login.host || !(command || login.user || login.password)) {
    return null
  }
  return login
}

function toolOf(login: Login, keys: ReadonlySet<string>, codes: readonly string[]): PelagoReadTool {
  // A private key says itself what it is; a lone password may stand without any label.
  const key = [login.key, ...codes].find((code) => code !== undefined && keys.has(code))
  const password = login.password ?? codes.find((code) => !keys.has(code))
  const secretRef = key ?? password
  const passphrase = key ? (login.passphrase ?? (login.password === key ? undefined : login.password)) : undefined
  return {
    draft: {
      kind: 'computer',
      name: (login.name ?? login.host!).slice(0, 80),
      forWhom: { who: 'everyone' },
      host: login.host!.replace(/^\[|\]$/g, ''),
      port: login.port ?? 22,
      user: login.user ?? 'root',
      signIn: key ? 'key' : 'password',
      use: 'ask',
      ...(secretRef && CODE.test(secretRef) ? { secretRef } : {}),
      ...(passphrase && CODE.test(passphrase) ? { passphraseRef: passphrase } : {})
    },
    missing: [...(login.user ? [] : (['user'] as const)), ...(secretRef && CODE.test(secretRef) ? [] : (['secret'] as const))]
  }
}

/** `keys`: the codes that stand for private keys. */
export function readServerLogins(
  text: string,
  json: unknown,
  codes: readonly string[],
  keys: ReadonlySet<string>
): PelagoReadTool[] {
  if (json !== undefined) {
    const rows = Array.isArray(json) ? json : [json]
    return rows.flatMap((row) => {
      const login = typeof row === 'object' && row !== null ? fromObject(Object.fromEntries(Object.entries(row))) : null
      return login ? [toolOf(login, keys, rows.length === 1 ? codes : [])] : []
    })
  }
  const lines = text.split('\n').flatMap((entry) => fromWords(entry) ?? [])
  if (lines.length > 0) {
    return lines.map((login) => toolOf(login, keys, []))
  }
  const blocks = text.split(/^(?=[ \t]*Host[ \t]+\S)/im).filter((block) => /^\s*HostName\s/im.test(block))
  if (blocks.length > 1) {
    return blocks.flatMap((block) => {
      const login = fromLabels(block)
      return login ? [toolOf({ ...login, name: /^\s*Host\s+(\S+)/im.exec(block)?.[1] }, keys, [])] : []
    })
  }
  const login = fromLabels(text)
  return login ? [toolOf({ ...login, name: /^\s*Host[ \t]+(\S+)[ \t]*$/m.exec(text)?.[1] }, keys, codes)] : []
}
