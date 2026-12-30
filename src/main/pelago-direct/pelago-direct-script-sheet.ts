// What an approval sheet knows about a script that was found to delete, send or start something: which boundary its
// text crosses, and whether one yes may hold for the very same script for the rest of the matter.
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { basename, dirname, extname } from 'node:path'
import type { PelagoApprovalBoundary } from '../../shared/ztc-bots/pelago-approval-boundary'
import { windowsFsPath } from '../wsl/filesystem/wsl-unc-drive-fs-path'
import type { DirectReadScope } from './pelago-direct-plain-read'
import { inspectCommandScripts } from './pelago-direct-script-inspect'
import { INLINE_DELETE_RE, INLINE_NET_RE } from './pelago-direct-shell-boundary-words'
import type { InspectedCommandScript } from './pelago-direct-shell-script-boundary'

const MAX_NEIGHBOURS = 200
const SCRIPT_EXTENSIONS = new Set(['.py', '.js', '.mjs', '.cjs', '.ts', '.sh', '.ps1', '.psm1', '.bat', '.cmd'])

/** Whether the script names a file or folder beside it that it could load. The yes for this script would not cover
 *  that one, so such a script is asked about each time. Unreadable counts as yes. */
function mayLoadNeighbour(path: string, text: string): boolean {
  let names: string[]
  try {
    names = readdirSync(windowsFsPath(dirname(path)), { withFileTypes: true })
      .filter((entry) => entry.isDirectory() || SCRIPT_EXTENSIONS.has(extname(entry.name).toLowerCase()))
      .map((entry) => (entry.isDirectory() ? entry.name : basename(entry.name, extname(entry.name))))
  } catch {
    return true
  }
  if (names.length > MAX_NEIGHBOURS) {
    return true
  }
  const own = basename(path, extname(path)).toLowerCase()
  const words = new Set(text.toLowerCase().split(/[^\p{L}\p{N}_-]+/u))
  return names.some((name) => name.toLowerCase() !== own && words.has(name.toLowerCase()))
}

/** A script that touches passwords is asked about every time. */
const SECRET_TEXT_RE =
  /\.env\b|\bid_(?:rsa|ed25519)\b|\.ssh\b|secret|passw(?:or)?d|credential|private_?key|api_?key|\btoken\b|\benviron\b|process\.env/i

function boundaryOfText(text: string): PelagoApprovalBoundary {
  if (SECRET_TEXT_RE.test(text)) {
    return 'secret'
  }
  const deletes = INLINE_DELETE_RE.test(text)
  const sends = INLINE_NET_RE.test(text)
  return deletes === sends ? 'unclear' : deletes ? 'lasting_delete' : 'outward'
}

export function inspectScriptsForSheet(
  command: string,
  context: { scope: DirectReadScope; cwd?: string }
): readonly InspectedCommandScript[] {
  const found = inspectCommandScripts(command, context.scope, context.cwd)
  if (found.status !== 'sensitive') {
    return []
  }
  const [pin] = found.pins
  if (!pin || found.pins.length > 1) {
    return [{ sensitive: true }]
  }
  let bytes: Buffer
  try {
    bytes = readFileSync(windowsFsPath(pin.absPath))
  } catch {
    return [{ sensitive: true, path: pin.displayPath }]
  }
  const text = bytes.toString('utf8')
  const isSameFile = createHash('sha256').update(bytes).digest('hex') === pin.sha256
  return [
    {
      sensitive: true,
      path: pin.displayPath,
      boundary: boundaryOfText(text),
      // What the script is started with decides what it does as well.
      sha256:
        isSameFile && !mayLoadNeighbour(pin.absPath, text)
          ? createHash('sha256').update(`${pin.sha256}\n${command.trim()}`).digest('hex')
          : null
    }
  ]
}
