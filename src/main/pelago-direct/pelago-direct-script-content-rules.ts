// Comment/string-aware Python and JS/TS source sensitivity & local-import checks for script inspection.
import { allLookFolders, type DirectReadScope } from './pelago-direct-plain-read'
import { findMatchedRootFolder, isSensitiveOrOutsidePathText, type ScriptContentCheckResult } from './pelago-direct-script-boundary'
import { hasExistingDiskSymlinkEscape, resolveContainedPath } from './pelago-direct-script-io'
import { extractBalancedJsCalls, foldJsModuleExpr, lexJsSource, lexPythonSource } from './pelago-direct-script-lex'

export const PYTHON_SENSITIVE_MODULES = new Set([
  'subprocess', 'pty', 'ctypes', 'cffi', 'webbrowser', 'runpy', 'importlib', 'socket', 'ssl',
  'http', 'urllib3', 'requests', 'httpx', 'aiohttp', 'pycurl', 'smtplib', 'poplib', 'imaplib',
  'ftplib', 'telnetlib', 'paramiko', 'fabric', 'boto3', 'botocore', 'stripe', 'xmlrpc',
  'websockets', 'websocket', 'grpc', 'scapy', 'winreg', 'curl_cffi',
  'win32com', 'comtypes', 'pythoncom', 'wmi', 'win32api', 'win32process', 'win32security',
  'win32service', 'win32gui', 'pyautogui', 'pywinauto', 'pynput'
])
const PYTHON_OS_SENSITIVE_MEMBERS = new Set([
  'remove', 'unlink', 'rmdir', 'removedirs', 'system', 'popen', 'execl', 'execle', 'execlp',
  'execlpe', 'execv', 'execve', 'execvp', 'execvpe', 'spawnl', 'spawnle', 'spawnlp', 'spawnlpe',
  'spawnv', 'spawnve', 'spawnvp', 'spawnvpe', 'posix_spawn', 'posix_spawnp', 'kill', 'killpg',
  'chmod', 'chown', 'lchown', 'symlink', 'link', 'putenv', 'unsetenv', 'fork', 'forkpty',
  'startfile'
])
const PYTHON_SHUTIL_SENSITIVE_MEMBERS = new Set(['rmtree', 'chown'])
const PYTHON_SENSITIVE_ATTRS = new Set([
  ...PYTHON_OS_SENSITIVE_MEMBERS,
  ...PYTHON_SHUTIL_SENSITIVE_MEMBERS,
  'eval', 'exec', '__import__', 'compile', 'urlopen', 'urlretrieve', 'environ', 'getenv',
  'Popen', 'run', 'call', 'check_call', 'check_output', 'getoutput', 'getstatusoutput',
  'modules', 'builtins', '__builtins__', '__subclasses__', '__globals__', '__class__', '__dict__'
])
const PYTHON_DYNAMIC_RE =
  /(?<![.\w])(?:eval|exec|__import__|compile)\s*\(|__builtins__|__subclasses__|__globals__|\.__class__\b|\bbuiltins\b|\.__dict__\s*\[|\bsys\.modules\b/
const PYTHON_PATHLIB_MUTATE_RE = /\.(?:unlink|rmdir|symlink_to|hardlink_to|chmod)\s*\(/
const SECRET_ENV_NAME_RE = /(?:api_?key|token|secret|passw(?:or)?d|credential|private_?key|auth|cookie)/i
const SAFE_ENV_LITERAL_RE =
  /^(?:CI|LANG|LC_ALL|LC_CTYPE|TZ|TERM|NO_COLOR|FORCE_COLOR|PYTHONUTF8|PYTHONIOENCODING|NODE_ENV|DEBUG|COLUMNS|LINES|TMPDIR|TEMP|TMP|PATH|PORT|HOST)$/i

const JS_SENSITIVE_MODULES = new Set([
  'child_process', 'net', 'tls', 'dgram', 'http', 'https', 'http2', 'dns', 'vm', 'inspector',
  'worker_threads', 'cluster', 'nodemailer', 'axios', 'got', 'undici', 'node-fetch', 'ws',
  'ssh2', 'shelljs', 'execa', 'rimraf'
])
const JS_FS_SENSITIVE_MEMBERS = new Set([
  'unlink', 'unlinkSync', 'rm', 'rmSync', 'rmdir', 'rmdirSync', 'chmod', 'chmodSync',
  'chown', 'chownSync', 'lchown', 'lchownSync', 'symlink', 'symlinkSync', 'link', 'linkSync',
  'truncate', 'truncateSync'
])
const JS_DYNAMIC_RE =
  /(?<![.\w])(?:fetch|eval|Function)\s*\(|\bnew\s+(?:WebSocket|Function)\s*\(|\bXMLHttpRequest\b|\b(?:globalThis|global|window|self)\s*\[|\bprocess\.(?:mainModule|binding|_linkedBinding|dlopen|kill)\b|\bmodule\.constructor\b|\brequire\.main\b|\bconstructor\s*\.\s*constructor\b|\bReflect\.construct\s*\(\s*Function\b/

function escapeRe(name: string): string {
  return name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function sensitive(reason: string): ScriptContentCheckResult {
  return { status: 'sensitive', reason, localImports: [], relativeImports: [], hasDynamicImport: false }
}

function hasSensitiveOrSymlinkLiteralPath(raw: string, cwd: string, scope: DirectReadScope): boolean {
  if (isSensitiveOrOutsidePathText(raw, cwd, scope, { writeOnly: false, strictPathArg: false })) { return true }
  const trimmed = raw.trim()
  if (!trimmed || trimmed.length > 260 || /[\r\n\0]/.test(trimmed)) { return false }
  const allowed = allLookFolders(scope)
  const resolved = resolveContainedPath(trimmed, cwd, allowed)
  if (!resolved) { return false }
  const root = findMatchedRootFolder(resolved, allowed)
  return Boolean(root && hasExistingDiskSymlinkEscape(root, resolved))
}

export function inspectPythonSourceContent(
  source: string,
  cwd: string,
  scope: DirectReadScope
): ScriptContentCheckResult {
  const { code, strings, foldedStrings } = lexPythonSource(source)
  if (PYTHON_DYNAMIC_RE.test(code) || PYTHON_PATHLIB_MUTATE_RE.test(code)) {
    return sensitive('python_dynamic_or_delete')
  }
  const osAliases = new Set<string>(['os'])
  const shutilAliases = new Set<string>(['shutil'])
  const sysAliases = new Set<string>(['sys'])
  const getenvAliases = new Set<string>()
  const localImports: string[] = []
  const relativeImports: string[] = []
  let hasDynamicImport = false

  const flat = code.replace(/\(([^()]*)\)/g, (_, inner: string) => inner.replace(/\s+/g, ' '))
  for (const rawLine of flat.split(/[\r\n;]+/)) {
    const line = rawLine.trim()
    const imp = /^import\s+(.+)$/.exec(line)
    if (imp) {
      for (const part of imp[1]!.split(',')) {
        const m = /^([A-Za-z_][\w.]*)(?:\s+as\s+([A-Za-z_]\w*))?$/.exec(part.trim())
        if (!m) { continue }
        const full = m[1]!
        const rootMod = full.split('.')[0]!
        const alias = m[2] ?? rootMod
        if (full === 'urllib.parse') { continue }
        if (PYTHON_SENSITIVE_MODULES.has(rootMod) || full === 'urllib' || full.startsWith('urllib.')) {
          return sensitive(`python_import:${full}`)
        }
        if (full === 'os') { osAliases.add(alias) }
        if (full === 'shutil') { shutilAliases.add(alias) }
        if (full === 'sys') { sysAliases.add(alias) }
        localImports.push(full)
      }
      continue
    }
    const fromImp = /^from\s+(\.+[A-Za-z_.\w]*|[A-Za-z_][\w.]*)\s+import\s+(.+)$/.exec(line)
    if (fromImp) {
      const mod = fromImp[1]!
      const items = fromImp[2]!
      if (mod.startsWith('.')) {
        relativeImports.push(mod)
        for (const item of items.split(',')) {
          const name = item.trim().split(/\s+as\s+/)[0]?.trim()
          if (name && name !== '*' && /^\w+$/.test(name) && /^\.+$/.test(mod)) {
            relativeImports.push(`${mod}${name}`)
          }
        }
        continue
      }
      const rootMod = mod.split('.')[0]!
      if (mod === 'urllib.parse') { continue }
      if (PYTHON_SENSITIVE_MODULES.has(rootMod) || (rootMod === 'urllib' && mod !== 'urllib.parse')) {
        return sensitive(`python_from:${mod}`)
      }
      for (const item of items.split(',')) {
        const m = /^(\*|[A-Za-z_]\w*)(?:\s+as\s+([A-Za-z_]\w*))?$/.exec(item.trim())
        if (!m) { continue }
        const member = m[1]!
        if (mod === 'os' && (member === '*' || PYTHON_OS_SENSITIVE_MEMBERS.has(member) || member === 'environ')) {
          return sensitive(`python_os:${member}`)
        }
        if (mod === 'os' && member === 'getenv') { getenvAliases.add(m[2] ?? 'getenv') }
        if (mod === 'shutil' && (member === '*' || PYTHON_SHUTIL_SENSITIVE_MEMBERS.has(member))) {
          return sensitive(`python_shutil:${member}`)
        }
      }
      localImports.push(mod)
    }
  }

  for (const alias of osAliases) {
    const a = escapeRe(alias)
    const memberRe = new RegExp(`\\b${a}\\.(?:${[...PYTHON_OS_SENSITIVE_MEMBERS].join('|')})\\b`)
    if (memberRe.test(code) || new RegExp(`\\bgetattr\\s*\\(\\s*${a}\\b`).test(code)) {
      return sensitive('python_os_call')
    }
    if (new RegExp(`\\b${a}\\.environ\\b`).test(code)) {
      return sensitive('python_os_environ')
    }
    if (new RegExp(`\\b${a}\\.getenv\\s*\\(`).test(code)) {
      if (strings.some((s) => SECRET_ENV_NAME_RE.test(s)) || !strings.some((s) => SAFE_ENV_LITERAL_RE.test(s))) {
        return sensitive('python_os_getenv')
      }
    }
  }
  for (const gAlias of getenvAliases) {
    if (new RegExp(`\\b${escapeRe(gAlias)}\\s*\\(`).test(code)) {
      if (strings.some((s) => SECRET_ENV_NAME_RE.test(s)) || !strings.some((s) => SAFE_ENV_LITERAL_RE.test(s))) {
        return sensitive('python_os_getenv')
      }
    }
  }
  for (const alias of shutilAliases) {
    const a = escapeRe(alias)
    if (new RegExp(`\\b${a}\\.(?:rmtree|chown)\\b|\\bgetattr\\s*\\(\\s*${a}\\b`).test(code)) {
      return sensitive('python_shutil_call')
    }
  }
  for (const alias of [...osAliases, ...shutilAliases, ...sysAliases]) {
    const a = escapeRe(alias)
    if (new RegExp(`\\b${a}\\.__dict__\\b`).test(code)) { return sensitive('python_dict_access') }
  }
  for (const alias of sysAliases) {
    if (new RegExp(`\\b${escapeRe(alias)}\\.modules\\b`).test(code)) { return sensitive('python_sys_modules') }
  }
  // Inspect every `getattr(obj, attr)` call: block dangerous receivers, dangerous member names, and non-literal/concatenated attr names.
  for (const gm of code.matchAll(/\bgetattr\s*\(\s*([^,()]+?)\s*,\s*([^,)]+)/g)) {
    const recv = gm[1]!.trim()
    const attrExpr = gm[2]!.trim()
    if (
      osAliases.has(recv) ||
      shutilAliases.has(recv) ||
      sysAliases.has(recv) ||
      /^(?:globals|locals|vars|__import__|builtins|__builtins__)\b/.test(recv)
    ) {
      return sensitive('python_dynamic_getattr')
    }
    const lit = /^"([^"]*)"$/.exec(attrExpr)
    if (!lit || PYTHON_SENSITIVE_ATTRS.has(lit[1]!)) {
      return sensitive('python_dynamic_getattr')
    }
  }
  for (const s of [...strings, ...foldedStrings]) {
    if (hasSensitiveOrSymlinkLiteralPath(s, cwd, scope)) {
      return sensitive('python_sensitive_path')
    }
  }
  if (/\b__import__\b|\bimport_module\b/.test(code)) { hasDynamicImport = true }
  return { status: hasDynamicImport ? 'opaque' : 'clean', localImports, relativeImports, hasDynamicImport }
}

export function inspectJsSourceContent(
  source: string,
  cwd: string,
  scope: DirectReadScope
): ScriptContentCheckResult {
  const { code, strings } = lexJsSource(source)
  if (JS_DYNAMIC_RE.test(code)) { return sensitive('js_dynamic_or_net') }
  const fsAliases = new Set<string>()
  const relativeImports: string[] = []
  let hasDynamicImport = false

  const checkSpecifier = (spec: string, bindingClause: string): string | null => {
    const bare = spec.replace(/^node:/, '')
    if (spec.startsWith('./') || spec.startsWith('../')) {
      relativeImports.push(spec)
      return null
    }
    if (JS_SENSITIVE_MODULES.has(bare) || JS_SENSITIVE_MODULES.has(bare.split('/')[0]!)) {
      return `js_import:${spec}`
    }
    if (bare === 'fs' || bare === 'fs/promises') {
      const destructured = /\{([^}]*)\}/.exec(bindingClause)
      if (destructured) {
        for (const item of destructured[1]!.split(',')) {
          const orig = item.trim().split(/\s*(?:as|:)\s*/)[0]?.trim()
          if (orig && JS_FS_SENSITIVE_MEMBERS.has(orig)) { return `js_fs:${orig}` }
        }
      }
      const ns = /\*\s+as\s+([A-Za-z_$][\w$]*)/.exec(bindingClause)
      if (ns) { fsAliases.add(ns[1]!) }
      const def = /^(?:const|let|var)?\s*([A-Za-z_$][\w$]*)\s*(?:=|,|$)/.exec(bindingClause.trim())
      if (def && !/^(?:import|export|from|type)$/.test(def[1]!)) { fsAliases.add(def[1]!) }
    }
    return null
  }

  for (const m of code.matchAll(/\b(?:import|export)\s+([\s\S]*?)\s+from\s+"([^"]+)"/g)) {
    const err = checkSpecifier(m[2]!, m[1]!)
    if (err) { return sensitive(err) }
  }
  for (const m of code.matchAll(/\bimport\s+"([^"]+)"/g)) {
    const err = checkSpecifier(m[1]!, '')
    if (err) { return sensitive(err) }
  }
  const checkDynamicJsSpecifier = (rawExpr: string): string | null => {
    const folded = foldJsModuleExpr(rawExpr)
    const candidates = folded ? [folded] : []
    // Also check concatenated quoted fragments in arbitrary expressions (e.g. `foo("child_" + "process")`).
    const joinedQuoted = [...rawExpr.matchAll(/"([^"]*)"/g)].map((p) => p[1]!).join('')
    if (joinedQuoted && !candidates.includes(joinedQuoted)) { candidates.push(joinedQuoted) }
    for (const cand of candidates) {
      const bare = cand.replace(/^node:/, '')
      if (
        JS_SENSITIVE_MODULES.has(bare) ||
        JS_SENSITIVE_MODULES.has(bare.split('/')[0]!) ||
        bare === 'fs' ||
        bare === 'fs/promises'
      ) {
        return `js_dynamic_import:${cand}`
      }
    }
    return null
  }
  for (const { binding, arg } of extractBalancedJsCalls(
    code,
    /(?:(?:const|let|var)\s+([^=;\n]+?)\s*=\s*)?(?<![.\w])require\s*\(/g
  )) {
    const lit = /^"([^"]+)"$/.exec(arg.trim())
    if (!lit) {
      const dynErr = checkDynamicJsSpecifier(arg)
      if (dynErr) { return sensitive(dynErr) }
      hasDynamicImport = true
      continue
    }
    const err = checkSpecifier(lit[1]!, binding)
    if (err) { return sensitive(err) }
  }
  if (/\brequire\s*\(\s*"(?:node:)?fs(?:\/promises)?"\s*\)\s*\.\s*(?:promises\s*\.\s*)?(?:unlink|unlinkSync|rm|rmSync|rmdir|rmdirSync|chmod|chmodSync|chown|chownSync|symlink|symlinkSync|link|linkSync|truncate|truncateSync)\b/.test(code)) {
    return sensitive('js_fs_direct')
  }
  for (const { arg } of extractBalancedJsCalls(code, /(?<![.\w])import\s*\(/g)) {
    const lit = /^"([^"]+)"$/.exec(arg.trim())
    if (!lit) {
      const dynErr = checkDynamicJsSpecifier(arg)
      if (dynErr) { return sensitive(dynErr) }
      hasDynamicImport = true
    } else {
      const err = checkSpecifier(lit[1]!, '')
      if (err) { return sensitive(err) }
    }
  }
  for (const alias of fsAliases) {
    const a = escapeRe(alias)
    const mem = [...JS_FS_SENSITIVE_MEMBERS].join('|')
    if (new RegExp(`\\b${a}\\s*(?:\\.\\s*promises\\s*)?\\.\\s*(?:${mem})\\b|\\b${a}\\s*\\[`).test(code)) {
      return sensitive('js_fs_alias')
    }
  }
  for (const m of code.matchAll(/\bprocess\.env(?:\s*\.\s*([A-Za-z_$][\w$]*)|\s*\[\s*"([^"]*)"\s*\])?/g)) {
    const key = m[1] ?? m[2]
    if (!key || SECRET_ENV_NAME_RE.test(key) || !SAFE_ENV_LITERAL_RE.test(key)) {
      return sensitive('js_process_env')
    }
  }
  for (const s of strings) {
    if (hasSensitiveOrSymlinkLiteralPath(s, cwd, scope)) {
      return sensitive('js_sensitive_path')
    }
  }
  return { status: hasDynamicImport ? 'opaque' : 'clean', localImports: [], relativeImports, hasDynamicImport }
}
