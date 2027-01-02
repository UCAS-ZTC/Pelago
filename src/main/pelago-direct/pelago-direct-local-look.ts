// A command that opens one address on this computer and shows the answer: `curl -s http://127.0.0.1:8000/a.html`,
// `(Invoke-WebRequest http://localhost:8000/).StatusCode`. Anything that sends, changes or names another computer is none.
import { withoutPlainFilters } from './pelago-direct-web-page-read'

export type LocalLook = {
  url: string
  port: number
  /** It goes on to wherever the answer sends it. */
  followsRedirects: boolean
  /** It also puts the answer into a file. */
  savesFile: boolean
}

/** What one word of the command does; `null` for a word nobody expects there. */
type Effect = 'plain' | 'follows' | 'stays' | 'saves' | 'shows' | null
type Reader = {
  effectOf: (word: string, value: string) => Effect
  /** Options whose value is the next word. */
  takesValue: RegExp
  /** Whether it follows a redirect, or saves the answer, unless an option says otherwise. */
  follows: boolean
  saves: boolean
}

// Written out as one of these: a name or a number that only leads here is another matter.
const ADDRESS_RE = /^(?:https?:\/\/)?(?:127\.0\.0\.1|localhost|\[::1\])(?::\d{1,5})?(?:[/?](?!\/)[\w./%=&,+~:@?-]*)?$/i
const WORD_RE = /\s*("[^"$\x60]*"|'[^']*'|\$null|[^\s"'$\x60;|&<>()]+)(?=\s|$)/gy
const NOWHERE_RE = /^(?:NUL|\/dev\/null|\$null)$/i
/** Waiting until the page is up. */
const WAIT_RE = /^(?:sleep|start-sleep(?:\s+-(?:s|seconds))?)\s+\d{1,2}\s*(?:;|&&)\s*/i
const PROPERTY_RE = /^\(\s*([^()]*?)\s*\)\.(?:StatusCode|StatusDescription|Content|RawContent|Headers)$/i
const NUMBER_RE = /^\d+$/

const CURL: Reader = {
  takesValue: /^(?:-[sSfiIk]*o|--output|-m|--max-time|--connect-timeout|--retry|--retry-delay|--max-redirs|-w|--write-out|-X|--request|--noproxy)$/,
  follows: false,
  saves: false,
  effectOf: (word, value) => {
    if (/^(?:-[sSfiIkv]+|--(?:silent|show-error|fail|include|head|verbose|compressed|retry-connrefused))$/.test(word)) {
      return 'plain'
    }
    if (/^(?:-[sSfiIkv]*L[sSfiIkv]*|--location)$/.test(word)) {
      return 'follows'
    }
    if (/^(?:-[sSfiIk]*O|--remote-name)$/.test(word)) {
      return 'saves'
    }
    if (/^(?:-[sSfiIk]*o|--output)$/.test(word)) {
      return NOWHERE_RE.test(value) ? 'plain' : 'saves'
    }
    if (/^(?:-X|--request)$/.test(word)) {
      return /^(?:GET|HEAD)$/.test(value) ? 'plain' : null
    }
    if (/^(?:-w|--write-out)$/.test(word)) {
      // `%output{x}` writes a file and `@x` reads one.
      return /^@|%output/i.test(value) ? null : 'plain'
    }
    if (word === '--noproxy') {
      return 'plain'
    }
    return CURL.takesValue.test(word) && NUMBER_RE.test(value) ? 'plain' : null
  }
}
const REQUEST: Reader = {
  takesValue: /^-(?:method|timeoutsec|erroraction|maximumredirection|outfile)$/i,
  follows: true,
  saves: false,
  effectOf: (word, value) => {
    switch (word.toLowerCase()) {
      case '-usebasicparsing':
      case '-skiphttperrorcheck':
      case '-uri':
        return 'plain'
      case '-method':
        return /^(?:get|head)$/i.test(value) ? 'plain' : null
      case '-timeoutsec':
        return NUMBER_RE.test(value) ? 'plain' : null
      case '-erroraction':
        return /^[a-z]+$/i.test(value) ? 'plain' : null
      case '-maximumredirection':
        return value === '0' ? 'stays' : null
      case '-outfile':
        return 'saves'
      default:
        return null
    }
  }
}
const WGET: Reader = {
  takesValue: /^-(?:q?O|[Tt])$/,
  follows: true,
  saves: true,
  effectOf: (word, value) => {
    if (/^(?:-q|-nv|-S|--quiet|--server-response)$/.test(word)) {
      return 'plain'
    }
    if (word === '-qO-' || word === '-O-' || word === '--spider') {
      return 'shows'
    }
    if (/^-q?O$/.test(word)) {
      return value === '-' || NOWHERE_RE.test(value) ? 'shows' : 'saves'
    }
    if (word === '--max-redirect=0') {
      return 'stays'
    }
    return /^-[Tt]$/.test(word) && NUMBER_RE.test(value) ? 'plain' : null
  }
}
const READERS: Readonly<Record<string, Reader>> = {
  curl: CURL,
  iwr: REQUEST,
  irm: REQUEST,
  'invoke-webrequest': REQUEST,
  'invoke-restmethod': REQUEST,
  wget: WGET
}

/** Every word with its quotes taken off; null when the line holds more than plain words. */
function wordsOf(line: string): string[] | null {
  const words: string[] = []
  let end = 0
  for (const found of line.matchAll(WORD_RE)) {
    words.push(found[1]!.replace(/^(["'])(.*)\1$/s, '$2'))
    end = found.index + found[0].length
  }
  return end === line.trimEnd().length ? words : null
}

export function localLookOf(raw: string, platform: NodeJS.Platform = process.platform): LocalLook | null {
  const shown = withoutPlainFilters(raw.trim().replace(WAIT_RE, ''))
  const [program = '', ...words] = wordsOf(PROPERTY_RE.exec(shown)?.[1] ?? shown) ?? []
  const name = program.toLowerCase().replace(/\.exe$/, '')
  const reader = Object.hasOwn(READERS, name) ? READERS[name]! : null
  if (!reader) {
    return null
  }
  // Windows PowerShell has a `curl` of its own, which is Invoke-WebRequest; it knows none of curl's options.
  const isOtherCurl = platform === 'win32' && name === 'curl' && !/\.exe$/i.test(program) && words.length === 1
  const look = { followsRedirects: reader.follows || isOtherCurl, savesFile: reader.saves }
  let address: string | null = null
  for (let index = 0; index < words.length; index += 1) {
    const word = words[index]!
    if (!word.startsWith('-')) {
      if (address !== null || !ADDRESS_RE.test(word)) {
        return null
      }
      address = word
      continue
    }
    const value = reader.takesValue.test(word) ? (words[(index += 1)] ?? '') : ''
    switch (reader.effectOf(word, value)) {
      case null:
        return null
      case 'follows':
        look.followsRedirects = true
        break
      case 'stays':
        look.followsRedirects = false
        break
      case 'saves':
        look.savesFile = true
        break
      case 'shows':
        look.savesFile = false
        break
      case 'plain':
        break
    }
  }
  if (address === null) {
    return null
  }
  const url = new URL(/^https?:/i.test(address) ? address : `http://${address}`)
  return { ...look, url: url.toString(), port: Number(url.port) || (url.protocol === 'https:' ? 443 : 80) }
}
