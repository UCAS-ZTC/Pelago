// A command that does nothing but read public web pages and print what it finds: `curl -sL <address>`, or a small
// Python script around `urlopen`. It still needs an answer, since a script passes by the owner's web rules; but
// ten of them for one question are one matter. Anything it cannot recognize for certain stands alone.
import { assertPublicWebUrlSyntactic } from './pelago-direct-web-url-guard'

const QUOTED = String.raw`(?:"[^"$\x60]*"|'[^']*')`
const ADDRESS = String.raw`(?:"https?://[^"$\x60\s]+"|'https?://[^'\s]+'|https?://[^\s"'$\x60;&|<>(){}\\]+)`
/** Ways to cut the output short that open no file. */
const FILTER_RE = new RegExp(
  String.raw`\s*\|\s*(?:(?:head|tail)(?:\s+-(?:n\s*)?\d+)?|select-object\s+-(?:first|last)\s+\d+|out-string|` +
    String.raw`(?:select-string(?:\s+-pattern)?|grep(?:\s+-[ivnoEP]+)?|findstr(?:\s+/[in])*)\s+(?:"(?![-/])[^"$\x60]*"|'(?![-/])[^']*'|[\w@][\w.@-]*))\s*$`,
  'i'
)
/** Only options that send nothing of the owner's and write no file. */
const CURL_RE = new RegExp(
  String.raw`^curl(?:\.exe)?(?:\s+(?:-[sSLIfi]+|--(?:silent|show-error|location|head|fail|include|compressed)|` +
    String.raw`(?:-m|--max-time|--connect-timeout|--max-redirs)\s+\d+|(?:-A|--user-agent)\s+${QUOTED}|` +
    String.raw`-H\s+(?:"(?:user-agent|accept(?:-language)?):[^"$\x60]*"|'(?:user-agent|accept(?:-language)?):[^']*')|${ADDRESS}))+$`,
  'i'
)
const REQUEST_RE = new RegExp(
  String.raw`^(?:iwr|irm|invoke-webrequest|invoke-restmethod)(?:\s+(?:-usebasicparsing|-uri|-timeoutsec\s+\d+|${ADDRESS}))+$`,
  'i'
)

const PYTHON_RE =
  /^python(?:3)?(?:\.exe)?\s+-c\s+(?:@'\r?\n([\s\S]*?)\r?\n'@|@"\r?\n([^$\x60]*?)\r?\n"@|"((?:[^"\\$\x60]|\\.)*)"|'([^']*)')$/i
const READS_PAGE_RE = /\burlopen\s*\(|\b(?:requests|httpx)\.get\s*\(/
const MODULES = new Set([
  'urllib', 'urllib.request', 'urllib.parse', 'urllib.error', 're', 'json', 'html', 'html.parser', 'requests', 'httpx',
  'bs4', 'datetime', 'time', 'ssl', 'xml.etree.ElementTree', 'collections', 'textwrap', 'itertools'
])
const IMPORT_RE = /(?:^|[;\n])\s*(?:import\s+([^;\n]+)|from\s+([\w.]+)\s+import\b)/g
/** `opener.open(request)` is no file: no module that opens one through a dot may be imported.
 *  Sending, files, other programs, the system, and names built while it runs. */
const NOT_A_READ_RE =
  /\bdata\s*=|\bmethod\s*=|\bfiles\s*=|\bauth\s*=|\bcookies\s*=|\.(?:post|put|patch|delete|write\w*|urlretrieve|system|popen|run)\s*\(|(?<![.\w])open\s*\(|\b(?:exec|eval|compile|getattr|setattr|globals|locals|vars|input|breakpoint)\s*\(|\b(?:os|sys|io|socket|shutil|subprocess|pathlib|environ|getenv)\b|__\w+__|\bfile:|\bftp:|\bauthorization\b|\bcookie\b/i

function modulesOf(code: string): string[] {
  return [...code.matchAll(IMPORT_RE)].flatMap(([, list, from]) =>
    from ? [from] : (list ?? '').split(',').map((name) => name.trim().split(/\s+as\s+/)[0] ?? '')
  )
}

function scriptReadsPages(code: string): boolean {
  const imports = modulesOf(code)
  return (
    READS_PAGE_RE.test(code) &&
    !NOT_A_READ_RE.test(code) &&
    // Every `import` in the text is one that was read above.
    (code.match(/\bimport\b/g) ?? []).length === imports.length - extraNames(code) &&
    imports.every((name) => MODULES.has(name))
  )
}

/** `import re, json` is one word `import` for two modules. */
function extraNames(code: string): number {
  return [...code.matchAll(IMPORT_RE)].reduce(
    (sum, [, list]) => sum + (list ? list.split(',').length - 1 : 0),
    0
  )
}

function readsOnlyPublicAddresses(text: string): boolean {
  const addresses = text.match(/https?:\/\/[^\s"'<>\\)]+/gi) ?? []
  return (
    addresses.length > 0 &&
    addresses.every((address) => {
      try {
        assertPublicWebUrlSyntactic(address)
        return true
      } catch {
        return false
      }
    })
  )
}

/** The command without what only cuts its output short. */
export function withoutPlainFilters(raw: string): string {
  let command = raw.trim()
  for (let shorter = command.replace(FILTER_RE, ''); shorter !== command; ) {
    command = shorter
    shorter = command.replace(FILTER_RE, '')
  }
  return command
}

export function isWebPageRead(raw: string): boolean {
  const command = withoutPlainFilters(raw)
  if (!readsOnlyPublicAddresses(command)) {
    return false
  }
  if (CURL_RE.test(command) || REQUEST_RE.test(command)) {
    return true
  }
  const script = PYTHON_RE.exec(command)
  const code = script?.slice(1).find((part) => part !== undefined)
  return code !== undefined && scriptReadsPages(code)
}
