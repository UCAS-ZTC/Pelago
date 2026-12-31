// Content-verified `--file` inspector for `pelago event rules upsert --file <own-plain-json>`.
// Passes to host governance ONLY when the file is a symlink-free plain JSON file in the employee's own
// home folder whose routes are strictly `wake_bot` (never `run_command`, `notify_im`, or `run_pipeline`).
import { lstatSync, readFileSync, realpathSync } from 'node:fs'
import { posix } from 'node:path'
import { windowsFsPath } from '../wsl/filesystem/wsl-unc-drive-fs-path'
import { parseGovernedTokens } from './pelago-direct-command-tokenizer'
import { isPlainOwnHomeFile } from './pelago-direct-own-delete-parse'
import { pathInFolders } from './pelago-direct-path-in-folders'
import { type DirectReadScope, isEmployeeHome } from './pelago-direct-plain-read'

const CLI_BIN_RE = /^(?:pelago|orca|orca-dev)$/i
const MAX_RULE_FILE_BYTES = 65_536
const ALLOWED_VALUE_FLAGS = new Set(['--file', '--reason', '--cooldown'])
const ALLOWED_BOOL_FLAGS = new Set(['--json'])

function readOwnRegularJsonSync(absPosix: string, homePosix: string): unknown {
  const normHome = posix.normalize(homePosix).replace(/\/+$/, '')
  const normPath = posix.normalize(absPosix).replace(/\/+$/, '')
  if (!normPath.toLowerCase().startsWith(`${normHome.toLowerCase()}/`)) {
    return null
  }
  const rel = normPath.slice(normHome.length + 1)
  let cur = normHome
  const segs = rel.split('/').filter(Boolean)
  for (let i = 0; i < segs.length; i += 1) {
    cur = `${cur}/${segs[i]!}`
    try {
      const st = lstatSync(windowsFsPath(cur))
      if (st.isSymbolicLink()) {
        return null
      }
      if (i < segs.length - 1 ? !st.isDirectory() : !st.isFile() || st.size > MAX_RULE_FILE_BYTES) {
        return null
      }
    } catch {
      return null
    }
  }
  try {
    const realHome = posix.normalize(realpathSync(windowsFsPath(normHome)).replaceAll('\\', '/')).replace(/\/+$/, '')
    const realFile = posix.normalize(realpathSync(windowsFsPath(normPath)).replaceAll('\\', '/')).replace(/\/+$/, '')
    if (!realFile.toLowerCase().startsWith(`${realHome.toLowerCase()}/`)) {
      return null
    }
    return JSON.parse(readFileSync(windowsFsPath(normPath), 'utf8'))
  } catch {
    return null
  }
}

function isSafeWakeBotRulePayload(parsed: unknown): boolean {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return false
  }
  const rule = parsed as Record<string, unknown>
  const eventTypes = rule.eventTypes
  if (
    !Array.isArray(eventTypes) ||
    eventTypes.length === 0 ||
    eventTypes.length > 32 ||
    !eventTypes.every((t) => typeof t === 'string' && t.trim().length > 0)
  ) {
    return false
  }
  const routes = rule.routes
  if (!Array.isArray(routes) || routes.length === 0 || routes.length > 16) {
    return false
  }
  for (const route of routes) {
    if (!route || typeof route !== 'object' || Array.isArray(route)) {
      return false
    }
    const r = route as Record<string, unknown>
    const botTarget = typeof r.botId === 'string' ? r.botId.trim() : typeof r.target === 'string' ? r.target.trim() : ''
    if (r.kind !== 'wake_bot' || !botTarget || typeof r.promptTemplate !== 'string') {
      return false
    }
  }
  if (rule.conditions !== undefined) {
    if (!Array.isArray(rule.conditions) || rule.conditions.length > 32) {
      return false
    }
    for (const cond of rule.conditions) {
      if (!cond || typeof cond !== 'object' || Array.isArray(cond)) {
        return false
      }
      const c = cond as Record<string, unknown>
      if (typeof c.path !== 'string' || typeof c.op !== 'string') {
        return false
      }
    }
  }
  return true
}

/** Matches `pelago event rules upsert --file <own-plain-json>` when every route is a safe `wake_bot` route. */
export function matchGovernedEventRuleFileCommand(
  command: string,
  scope: DirectReadScope
): { opens: string[] } | null {
  if (scope.actsForOwner !== true || !scope.launchDirectory || !isEmployeeHome(scope.launchDirectory)) {
    return null
  }
  const tokens = parseGovernedTokens(command)
  if (!tokens || tokens.length < 5) {
    return null
  }
  if (
    tokens[0]!.wasQuoted ||
    !CLI_BIN_RE.test(tokens[0]!.text) ||
    tokens[1]!.wasQuoted ||
    tokens[1]!.text !== 'event' ||
    tokens[2]!.wasQuoted ||
    tokens[2]!.text !== 'rules' ||
    tokens[3]!.wasQuoted ||
    tokens[3]!.text !== 'upsert'
  ) {
    return null
  }
  let filePath: string | null = null
  for (let i = 4; i < tokens.length; i += 1) {
    const tok = tokens[i]!
    if (tok.wasQuoted) {
      return null
    }
    if (ALLOWED_BOOL_FLAGS.has(tok.text)) {
      continue
    }
    if (ALLOWED_VALUE_FLAGS.has(tok.text)) {
      const next = tokens[i + 1]
      if (!next || !next.text || (!next.wasQuoted && next.text.startsWith('--'))) {
        return null
      }
      if (tok.text === '--file') {
        if (filePath !== null) {
          return null
        }
        filePath = next.text
      }
      i += 1
      continue
    }
    const eqIdx = tok.text.indexOf('=')
    if (eqIdx > 0 && ALLOWED_VALUE_FLAGS.has(tok.text.slice(0, eqIdx))) {
      const flag = tok.text.slice(0, eqIdx)
      const val = tok.text.slice(eqIdx + 1)
      if (!val) {
        return null
      }
      if (flag === '--file') {
        if (filePath !== null) {
          return null
        }
        filePath = val
      }
      continue
    }
    return null
  }
  if (!filePath || filePath === '-' || filePath.startsWith('~') || !isPlainOwnHomeFile(filePath, scope)) {
    return null
  }
  const home = posix.normalize(scope.launchDirectory.trim().replaceAll('\\', '/')).replace(/\/+$/, '')
  const resolved = pathInFolders(filePath, scope.launchDirectory, [scope.launchDirectory])
  if (!resolved) {
    return null
  }
  const parsed = readOwnRegularJsonSync(resolved, home)
  if (!isSafeWakeBotRulePayload(parsed)) {
    return null
  }
  return { opens: [resolved] }
}
