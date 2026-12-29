// Finds passwords and keys in a text the owner pastes, so that they can be kept before the text goes anywhere.
// Wrong finds are cheap (the owner sees and undoes them), missed ones are not: vendors write logins in many ways.
import type { PelagoKeptSecretKind } from './pelago-company-tool'

export type PelagoSecretPart = { kind: PelagoKeptSecretKind; value: string }
/** The text cut into plain parts and secrets, in order; `hosts` are the hosts it names. A base64 blob that
 *  decodes to a config is given decoded. The same secret twice stands twice, with the same value. */
export type PelagoSecretFind = { parts: (string | PelagoSecretPart)[]; hosts: string[] }

type Span = { start: number; end: number; kind: PelagoKeptSecretKind }

const MAX_TEXT = 200_000
const ALREADY_KEPT = /^k\d[0-9a-z]{6}$/
/** The sign the chat shows for a code. */
const KEPT_SIGN = /\u3014[^\u3014\u3015\n]*?(k\d[0-9a-z]{6})\u3015/g
const PLACEHOLDER =
  /^(?:[*x\u2022.]{3,}|<.*>?|\$\{?\w.*|\{\{.*|%\w+%|(?:process|os|env|import\.meta)[.(].*|(?:your|my|the)[-_ ]?\w*(?:password|passwd|pass|key|token|secret)\w*|password|passwd|secret|token|null|none|undefined|true|false|changeme|redacted|\[redacted\])$/i

/** Password, passwd, pwd, passphrase; mi ma, kou ling. */
const PASSWORD_LABEL = '(?:password|passwd|passphrase|passcode|pwd|pass|\\u5bc6\\u7801|\\u5bc6\\u78bc|\\u53e3\\u4ee4)'
/** API key, token, secret; mi yao, ling pai. */
const KEY_LABEL =
  '(?:api[-_ ]?key|secret[-_ ]?access[-_ ]?key|access[-_ ]?key[-_ ]?secret|(?:client|app)[-_ ]?secret|secret[-_ ]?key|(?:access|auth|bearer|api|bot)[-_ ]?token|token|secret|\\u5bc6\\u94a5|\\u5bc6\\u9470|\\u79d8\\u94a5|\\u4ee4\\u724c)'
// is; colon, equals sign, full-width colon
const SAYS = '\\s*(?:[:=\\uff1a]|\\u662f|\\u4e3a|\\u70ba)\\s*'
const QUOTED = '"((?:[^"\\\\\\r\\n]|\\\\.)+)"|\'([^\'\\r\\n]+)\'|`([^`\\r\\n]+)`'
/** ASCII without spaces, up to a sign that ends the sentence. */
const BARE = '([\\x21-\\x7e]+)'

/** DB_PASSWORD, but not compass; exaApiKey as well as EXA_API_KEY. The limits keep a long text fast. */
const labelled = (label: string, before = '(?:[A-Za-z0-9]{1,40}[-_.]){0,8}'): RegExp =>
  new RegExp(`(?<![A-Za-z])${before}${label}["'\`]?${SAYS}(?:${QUOTED}|${BARE})`, 'gi')
const PASSWORD_SAID = labelled(PASSWORD_LABEL)
const KEY_SAID = labelled(KEY_LABEL, '[\\w.-]{0,40}?')
const KEY_ALONE = labelled('key')
/** "password Abc123!" without a sign between: only for a value that cannot be a word. */
const PASSWORD_BESIDE = new RegExp(`(?<![A-Za-z])${PASSWORD_LABEL}[ \\t]+${BARE}`, 'gi')
const KEY_BESIDE = new RegExp(`(?<![A-Za-z])${KEY_LABEL}[ \\t]+${BARE}`, 'gi')

const PRIVATE_KEY = new RegExp(
  `-----BEGIN ([A-Z0-9 ]*)PRIVATE ${'KEY'}-----[\\s\\S]*?-----END \\1PRIVATE ${'KEY'}-----`,
  'g'
)
const URL_LOGIN = /\b[a-z][a-z0-9+.-]{0,30}:\/\/[^\s:@/"'<>]*:([^\s@/"'<>]+)@/gi
const BARE_LOGIN = /(?<![\w./:@-])([a-z_][\w.-]{0,31}):([^\s:@/"'<>]{4,})@(?=[A-Za-z0-9.-]+)/g
const NOT_A_USER = /^(?:e?-?mail|mailto|contact|from|to|cc|bcc|https?|ssh|git)$/i
const SSHPASS = /\bsshpass\s+-p\s*(?:"([^"\r\n]+)"|'([^'\r\n]+)'|(\S+))/g
const CURL_LOGIN = /\s(?:-u|--user)[ =]*(?:"[^":\r\n]*:([^"\r\n]+)"|'[^':\r\n]*:([^'\r\n]+)'|[^\s:"']*:(\S+))/g
const AUTH_HEADER = /\b(?:Bearer|Basic|ApiKey|Token)\s+([A-Za-z0-9._~+/=-]{12,})/g
const URL_KEY = /[?&][\w-]*(?:key|token|secret|sig|password)=([^\s&#"'<>]{8,})/gi
const KEY_HEADER = /\b(?:x-[a-z-]*(?:key|token|secret)|authorization)\s*:\s*([\x21-\x7e]{8,})/gi
/** Keys that say themselves what they are. */
const KNOWN_KEYS =
  /\b(sk-[A-Za-z0-9_-]{16,}|AIza[\w-]{30,}|gh[pousr]_[A-Za-z0-9]{30,}|github_pat_\w{30,}|glpat-[\w-]{16,}|xox[abprs]-[\w-]{16,}|hf_[A-Za-z0-9]{24,}|tvly-[\w-]{16,}|eyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]{10,})/g

const IPV4 = '(?:\\d{1,3}\\.){3}\\d{1,3}'
const COMMON_USER = /^(?:root|admin|administrator|ubuntu|debian|centos|fedora|opc|ec2-user|user|agent|deploy)$/i

/** `1.2.3.4:22:zhang:Abc123!`, `1.2.3.4----root----Abc123!`, `vps.example.com|22|root|Abc123!`, also inside a sentence. */
const LISTED_LOGIN = new RegExp(
  `(?<![\\w.-])(?:${IPV4}|(?:[a-z0-9-]{1,63}\\.)+[a-z]{2,24})(:|\\uff1a|\\||-{2,})(?:\\d{1,5}\\1)?([\\w.@-]{1,32}?)\\1([\\x21-\\x7e]{4,})`,
  'gi'
)

const trimEnd = (value: string): string => value.replace(/[,;.)\]}>"'`]+$/, '')
const looksMixed = (value: string): boolean =>
  value.length >= 6 && /[A-Za-z]/.test(value) && /[\d!@#$%^&*+=?~]/.test(value)

function isSecretValue(value: string, least: number): boolean {
  return value.length >= least && !ALREADY_KEPT.test(value.trim()) && !PLACEHOLDER.test(value)
}

function collect(text: string): Span[] {
  const spans: Span[] = []
  const add = (
    pattern: RegExp,
    kind: PelagoKeptSecretKind,
    isOne: (value: string, match: RegExpMatchArray) => boolean,
    /** The group that ends at a space, so a sign that ends the sentence may hang on it. */
    bareGroup = -1
  ): void => {
    for (const match of text.matchAll(pattern)) {
      const group = match.findLastIndex((value, index) => index > 0 && value !== undefined)
      if (group < 1) {
        continue
      }
      const raw = match[group]!
      const value = group === bareGroup ? trimEnd(raw) : raw
      const start = match.index! + match[0].lastIndexOf(raw)
      if (isOne(value, match)) {
        spans.push({ start, end: start + value.length, kind })
      }
    }
  }
  const isKey = (value: string): boolean =>
    isSecretValue(value, 8) && !value.includes('://') && (/\d/.test(value) || value.length >= 16)
  for (const match of text.matchAll(PRIVATE_KEY)) {
    spans.push({ start: match.index, end: match.index + match[0].length, kind: 'private_key' })
  }
  add(URL_LOGIN, 'password', (value) => isSecretValue(value, 1))
  add(BARE_LOGIN, 'password', (value, match) => isSecretValue(value, 4) && !NOT_A_USER.test(match[1]!))
  add(PASSWORD_SAID, 'password', (value) => isSecretValue(value, 4) && !value.includes('://'), 4)
  add(PASSWORD_BESIDE, 'password', (value) => isSecretValue(value, 6) && looksMixed(value), 1)
  add(
    LISTED_LOGIN,
    'password',
    (value, match) =>
      isSecretValue(value, 4) &&
      !value.includes('://') &&
      (looksMixed(value) || (COMMON_USER.test(match[2]!) && !/^\d{1,5}$/.test(value))),
    3
  )
  add(SSHPASS, 'password', (value) => isSecretValue(value, 1))
  add(CURL_LOGIN, 'password', (value) => isSecretValue(value, 1))
  add(KEY_SAID, 'key', isKey, 4)
  add(KEY_ALONE, 'key', (value) => isSecretValue(value, 20) && looksMixed(value) && !value.includes('://'), 4)
  add(KEY_BESIDE, 'key', (value) => isSecretValue(value, 12) && looksMixed(value), 1)
  add(AUTH_HEADER, 'key', (value) => isSecretValue(value, 12) && /\d/.test(value))
  add(URL_KEY, 'key', isKey)
  add(KEY_HEADER, 'key', isKey, 1)
  add(KNOWN_KEYS, 'key', () => true)
  return [...spans, ...loginLines(text)]
}

/** `1.2.3.4 22 root Abc123!`, `1.2.3.4:22:root:Abc123!`, `1.2.3.4----root----Abc123!`, and a password alone on the
 *  line below an ssh command. */
function loginLines(text: string): Span[] {
  const spans: Span[] = []
  let offset = 0
  let afterSsh = false
  for (const line of text.split('\n')) {
    const words = [...line.replace(/-{2,}/g, (dashes) => ' '.repeat(dashes.length)).matchAll(/[^\s|,:;\uff1a\uff0c]+/g)]
    const host = words.findIndex((word) => new RegExp(`^${IPV4}$`).test(word[0]))
    const user = words.findIndex((word, index) => index > host && COMMON_USER.test(word[0]))
    if (host !== -1 && user !== -1 && words[user + 1]) {
      const start = offset + words[user + 1]!.index
      const rest = text.slice(start, offset + line.length).trimEnd()
      const word = /^[\x21-\x7e]*/.exec(rest)![0]
      // Where the sentence goes on, only a value that cannot be a word.
      const isAlone = word === rest
      const value = isAlone ? word : trimEnd(word)
      if (isSecretValue(value, 4) && !/^\d{1,5}$/.test(value) && (isAlone || looksMixed(value))) {
        spans.push({ start, end: start + value.length, kind: 'password' })
      }
    }
    const alone = line.trim()
    if (afterSsh && /^[\x21-\x7e]{6,64}$/.test(alone) && looksMixed(alone) && isSecretValue(alone, 6) && !/^\w+:\/\/|^-----|@[\w.-]+\.\w+$/.test(alone)) {
      const start = offset + line.indexOf(alone)
      spans.push({ start, end: start + alone.length, kind: 'password' })
    }
    if (alone) {
      afterSsh = /\bssh\s.*@/.test(line)
    }
    offset += line.length + 1
  }
  return spans
}

/** Every place where a found value stands again, as in a sentence that repeats the password. */
function repeats(text: string, spans: readonly Span[]): Span[] {
  return spans.flatMap(({ start, end, kind }) => {
    const value = text.slice(start, end)
    const more: Span[] = []
    for (let at = value.length >= 6 ? text.indexOf(value) : -1; at !== -1; at = text.indexOf(value, at + value.length)) {
      more.push({ start: at, end: at + value.length, kind })
    }
    return more
  })
}

function hostsIn(text: string): string[] {
  const found = text.matchAll(
    new RegExp(`(?<![\\w.@-])(?:${IPV4}|(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\\.)+[a-z]{2,24})(?![\\w-])|(?<=@)[a-z0-9.-]*[a-z0-9]`, 'gi')
  )
  return [...new Set([...found].map((match) => match[0].toLowerCase()))].slice(0, 20)
}

const LOOKS_LIKE_CONFIG = /\bhost(?:name)?\b|\bssh\b|\bserver\b|\burl\b|\bpassword\b|\bapi[-_]?key\b|mcpServers|:\/\//i

/** Vendors hand out a whole config as one base64 word. */
function withBlobsDecoded(text: string): string {
  return text.replace(/(?<![\w+/=.-])[A-Za-z0-9+/_-]{32,}={0,2}(?![\w+/=.-])/g, (blob) => {
    try {
      const bytes = Uint8Array.from(atob(blob.replace(/-/g, '+').replace(/_/g, '/')), (sign) => sign.charCodeAt(0))
      const decoded = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
      return !/[^\P{Cc}\n\r\t]/u.test(decoded) && LOOKS_LIKE_CONFIG.test(decoded) ? decoded : blob
    } catch {
      return blob
    }
  })
}

export function findSecrets(source: string): PelagoSecretFind {
  if (source.length > MAX_TEXT) {
    return { parts: [source], hosts: [] }
  }
  const text = withBlobsDecoded(source)
  // Read as the bare code, in the same length so that every place stays where it is.
  const first = collect(text.replace(KEPT_SIGN, (sign, code: string) => code.padEnd(sign.length)))
  const spans = [...first, ...repeats(text, first)].sort((a, b) => a.start - b.start || b.end - a.end)
  const parts: PelagoSecretFind['parts'] = []
  let at = 0
  for (const span of spans) {
    if (span.start < at) {
      continue
    }
    if (span.start > at) {
      parts.push(text.slice(at, span.start))
    }
    const value = text.slice(span.start, span.end)
    // Out of JSON a key comes with its line ends written out.
    parts.push({ kind: span.kind, value: span.kind === 'private_key' ? value.replace(/\\r?\\n|\\n/g, '\n') : value })
    at = span.end
  }
  if (at < text.length || parts.length === 0) {
    parts.push(text.slice(at))
  }
  return { parts, hosts: hostsIn(parts.map((part) => (typeof part === 'string' ? part : ' ')).join('')) }
}
