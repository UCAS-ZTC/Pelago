// The table of files: what the move does with each place of the two folders. The first rule that fits
// counts. A place nobody named is copied as it is: the list only ever leaves out what it names.
import { HISTORY_DATABASE_COPY_RE, isCompanyDatabaseName } from './data-move-database-table'
import type { DataMoveRole } from './data-move-plan'

export type DataMoveWay =
  /** Byte for byte. */
  | 'copy'
  /** With its unsaved pages, then opened, checked and rewritten. */
  | 'database'
  /** Copied, with every path into the old folders turned into the new one. */
  | 'text'
  /** Sealed for one folder; opened and sealed again for the new one. */
  | 'tool-keys'
  /** Does not travel; the report names it. */
  | 'left-out'

export type DataMoveRule = {
  where: DataMoveRole
  match: RegExp
  way: DataMoveWay
  /** What it is, for the report and for the next person who reads this table. */
  what: string
  /** Comes back by itself. Travels too, unless the disk is too small. */
  downloadable?: true
}

const rule = (
  where: DataMoveRole,
  way: DataMoveWay,
  what: string,
  match: RegExp,
  extra: Pick<DataMoveRule, 'downloadable'> = {}
): DataMoveRule => ({ where, way, what, match, ...extra })

const CHROMIUM_CACHES =
  'Cache|Code Cache|GPUCache|DawnCache|DawnGraphiteCache|DawnWebGPUCache|GrShaderCache|GraphiteDawnCache|ShaderCache'

/** Below `bots/`, but not the shared folders that start with an underscore. */
const EMPLOYEE = 'bots/(?!_)[^/]+'

const BOTH: readonly DataMoveRole[] = ['home', 'data']

export const DATA_MOVE_FILE_RULES: readonly DataMoveRule[] = [
  ...BOTH.flatMap((where) => [
    rule(
      where,
      'left-out',
      'records of an earlier move',
      /^(?:data-move(?:\/|$)|pelago-home\.json$)/
    ),
    // Only at the top: below it, `uv.lock` or `poetry.lock` is somebody's work.
    rule(where, 'left-out', 'locks and half-written files', /^[^/]+\.(?:lock|tmp)$/),
    rule(where, 'left-out', 'locks and half-written files', /^orcad\.lock\.[^/]+$/)
  ]),
  rule('data', 'left-out', 'browser locks', /^(?:lockfile|Singleton(?:Lock|Cookie|Socket))$/),
  rule('data', 'left-out', 'browser cache', new RegExp(`^(?:${CHROMIUM_CACHES})(?:/|$)`)),
  rule(
    'data',
    'left-out',
    'browser cache',
    new RegExp(`^Partitions/[^/]+/(?:${CHROMIUM_CACHES})(?:/|$)`)
  ),
  // Says that Windows rights were given to this very folder; the new one needs its own.
  rule('data', 'left-out', 'rights of the old folder', /^windows-acl-grant\.json$/),
  rule('data', 'left-out', 'crash records', /^Crashpad(?:\/|$)/),
  rule('data', 'left-out', 'logs', /^(?:logs|hang-captures)(?:\/|$)/),
  rule('data', 'left-out', 'downloaded archives of skills', /^skill-installs\/downloads(?:\/|$)/),
  rule('data', 'left-out', 'search index, is built again', /^ai-vault(?:\/|$)/),
  rule('data', 'left-out', 'sockets of ended terminals', /^daemon(?:\/|$)/),
  rule('data', 'copy', 'speech models', /^speech-models(?:\/|$)/, { downloadable: true }),
  rule('data', 'copy', 'engines Pelago installed', /^agent-runtimes(?:\/|$)/, {
    downloadable: true
  }),

  rule('home', 'tool-keys', 'keys of tools', /^bot-tool-credentials\/[0-9a-f]{32}\.json$/),

  // An employee's own places. Everything else in the folder is work and stays as it is.
  rule(
    'home',
    'text',
    'who the employee is',
    new RegExp(`^${EMPLOYEE}/(?:SOUL|MEMORY|AGENTS|CLAUDE|GEMINI)\\.md$`)
  ),
  rule('home', 'text', 'memory', new RegExp(`^${EMPLOYEE}/memory/.*\\.md$`)),
  rule('home', 'text', 'settings of the employee', new RegExp(`^${EMPLOYEE}/bot\\.json$`)),
  rule(
    'home',
    'text',
    'tool list of the employee',
    new RegExp(`^${EMPLOYEE}/\\.(?:orca|pelago)/[^/]+\\.json$`)
  ),
  rule(
    'home',
    'text',
    'engine settings in the folder of the employee',
    new RegExp(
      `^${EMPLOYEE}/(?:\\.mcp\\.json|\\.claude/settings(?:\\.local)?\\.json|\\.codex/(?:config\\.toml|hooks\\.json)|\\.cursor/(?:mcp|hooks)\\.json|\\.gemini/settings\\.json|\\.agents/[^/]+\\.json)$`
    )
  ),
  rule('home', 'copy', 'work of the employee', new RegExp(`^${EMPLOYEE}(?:/|$)`)),
  rule(
    'home',
    'text',
    'shared memory',
    /^bots\/_(?:shared|departments)\/(?:[^/]+\/)*(?:MEMORY\.md|memory\/.*\.md)$/
  ),
  rule('home', 'text', 'shared settings', /^bots\/_shared\/[^/]+\.json$/),
  rule('home', 'text', 'settings of Pelago', /^(?:[^/]+|host-settings\/[^/]+)\.json$/),

  rule(
    'data',
    'copy',
    'identity of this installation',
    /^(?:orca-e2ee-keypair|orca-devices|host-installation|orca-host-instance)\.json$/
  ),
  rule('data', 'text', 'records of Pelago', /^(?:profiles\/[^/]+\/)?[^/]+\.json$/),
  // Holds the files of other programs word for word; the synchroniser takes the old entries out by it.
  rule(
    'data',
    'copy',
    'entries made in files of other programs',
    /^mcp-servers\/\.(?:orca|pelago)\/agent-files-ledger\.json$/
  ),
  // A memory line is put back or undone by its words, so both sides must name the same place.
  rule('data', 'text', 'history of memory', /^bot-memory-history\/[^/]+\.json$/),
  // What an undo reads first: from which folder a snapshot was taken and where its copies lie.
  rule(
    'data',
    'text',
    'records for undoing changes of files',
    /^(?:folder-snapshots\/[^/]+\/(?:pre-rollback-backup\/backup-)?|pelago-pipeline-snapshots\/[^/]+\/(?:pre-apply-backup\/backup-)?)manifest\.json$/
  ),
  rule('data', 'text', 'tool list of the company', /^mcp-servers\/(?:[^/]+\/)?[^/]+\.json$/),
  rule(
    'data',
    'text',
    'accounts of Codex',
    /^codex-(?:accounts\/[^/]+|runtime-home(?:\/active\/[^/]+)?)\/home\/(?:config\.toml|hooks\.json|\.orca-[^/]+\.json)$/
  ),
  rule(
    'data',
    'text',
    'records on Codex',
    /^codex-(?:runtime-home|account-history|session-backfill|accounts\/[^/]+)\/[^/]+\.(?:json|jsonl)$/
  ),
  rule('data', 'text', 'hooks of Codex', /^codex-real-home-hooks\/[^/]+\.json$/),
  rule(
    'data',
    'text',
    'accounts of Claude',
    /^claude-profiles\/(?:selected-host|[^/]+\/profile\.json|[^/]+\/home\/(?:\.claude\.json|(?:\.claude\/)?settings(?:\.local)?\.json|plugins\/[^/]+\.json))$/
  ),
  rule('data', 'text', 'hooks for Claude', /^claude-(?:hook-plugin|agent-view)\/.*\.json$/),
  rule(
    'data',
    'text',
    'Antigravity in Pelago',
    /^antigravity-[^/]+\/(?:[^/]+\/)*(?:settings|mcp_config|hooks|trustedFolders|projects|last_conversations)\.json$/
  ),
  rule(
    'data',
    'text',
    'records of installed skills',
    /^skill-installs\/(?:receipts|journals|removal-journals|placement-journals|delete-journals)\/[^/]+\.json$/
  ),
  rule('data', 'text', 'records on moves between profiles', /^profile-move-intents\/[^/]+\.json$/)
]

export type DataMoveTreatment = Pick<DataMoveRule, 'way' | 'what'> & { downloadable: boolean }

/**
 * The copy of an earlier moment that a program reads when the file itself is broken: `x.json.bak`, the
 * ring `x.json.bak.1`, `.claude.json.backup.<time>`, `x.json.previous`. It must lead to the same places
 * as the file. What was put aside as broken (`.bad-`, `.corrupt-`) is evidence and is never read.
 */
const SPARE_COPY_RE = /(?:\.\d+\.[0-9a-f]+)?\.(?:bak(?:\.\d+)?|backup(?:\.\d+)?|previous)$/
/** A whole state put aside as broken. */
const EVIDENCE_RE = /(?:^|\/)profile-state-corrupt-[^/]+\//

const AS_IS: DataMoveTreatment = { way: 'copy', what: 'other files', downloadable: false }

/** `path` is relative to the root, with `/`. */
export function treatmentOf(roles: readonly DataMoveRole[], path: string): DataMoveTreatment {
  if (EVIDENCE_RE.test(path)) {
    return { way: 'copy', what: 'states put aside as broken', downloadable: false }
  }
  const original = path
    .replace(SPARE_COPY_RE, '')
    // Claude keeps its spare copies in a folder of their own.
    .replace(/^(claude-profiles\/[^/]+\/home\/)backups\//, '$1')
  if (original !== path) {
    const treatment = treatmentOf(roles, original)
    if (treatment.way === 'text') {
      return treatment
    }
  }
  const name = path.slice(path.lastIndexOf('/') + 1)
  const inEmployeeFolder = new RegExp(`^${EMPLOYEE}/`).test(path)
  // A database of the company is one wherever it lies, but never inside an employee's own work.
  if (!inEmployeeFolder && isCompanyDatabaseName(name)) {
    const leftOut = DATA_MOVE_FILE_RULES.find(
      (row) => row.way === 'left-out' && roles.includes(row.where) && row.match.test(path)
    )
    if (!leftOut) {
      return { way: 'database', what: 'databases', downloadable: false }
    }
  }
  if (!inEmployeeFolder && HISTORY_DATABASE_COPY_RE.test(name)) {
    return { way: 'copy', what: 'backups of databases', downloadable: false }
  }
  const found = DATA_MOVE_FILE_RULES.find(
    (row) => roles.includes(row.where) && row.match.test(path)
  )
  return found
    ? { way: found.way, what: found.what, downloadable: found.downloadable === true }
    : AS_IS
}

const INNER_SETTINGS_RE = /^((?:bots\/[^/]+|mcp-servers)\/)\.(orca|pelago)(?=\/|$)/

/** The folder of settings inside an employee's folder, or null. */
export function innerSettingsFolder(
  path: string
): { parent: string; name: 'orca' | 'pelago' } | null {
  const found = INNER_SETTINGS_RE.exec(path)
  return found ? { parent: found[1], name: found[2] === 'orca' ? 'orca' : 'pelago' } : null
}

/** Files that other programs share with Pelago under a second name; both must stay one file. */
const SHARED_HISTORY_RE =
  /^(?:codex-(?:accounts\/[^/]+|runtime-home(?:\/active\/[^/]+)?)\/home\/(?:(?:archived_)?sessions\/|history\.jsonl$|session_index\.jsonl$)|claude-profiles\/[^/]+\/home\/(?:projects\/|history\.jsonl$))/

export const isSharedHistory = (roles: readonly DataMoveRole[], path: string): boolean =>
  roles.includes('data') && SHARED_HISTORY_RE.test(path)
