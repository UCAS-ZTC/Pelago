// When the old folders may go, and how. Only a click of the owner deletes them, into the recycle bin.
import { existsSync, readFileSync } from 'node:fs'
import { readFile, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { PELAGO_HOME_DIR_NAMES } from '../../shared/app-lifecycle/pelago-data-places'
import { replaceFileText } from './data-move-disk'
import { DATA_MOVE_RECORD_FOLDER, journalRoot, type DataMovePlan } from './data-move-plan'
import type { DataMoveReport } from './data-move-report'
import type { OldTerminals } from './data-move-terminals'
import type { OldFolderWatch } from './data-move-watch'

const KEPT_DAYS = 14
const KEPT_STARTS = 5
const DAY_MS = 24 * 60 * 60 * 1000

/** Why the button is not there. */
export type OldFolderNeeded =
  | 'too-early'
  | 'changed'
  | 'incomplete'
  | 'orca-installed'
  | 'named-by-programs'
  | 'terminals-open'

export function whyOldFolderStays(facts: {
  report: Pick<DataMoveReport, 'finishedAt' | 'remarks'>
  watch: OldFolderWatch | null
  now: Date
  orcaInstalled: boolean
  programs: readonly string[]
  terminals: OldTerminals
}): OldFolderNeeded | null {
  const { report, watch } = facts
  const age = facts.now.getTime() - Date.parse(report.finishedAt)
  if (!watch || !(age >= KEPT_DAYS * DAY_MS) || watch.starts < KEPT_STARTS) {
    return 'too-early'
  }
  if (watch.changes.length + watch.moreChanges > 0) {
    return 'changed'
  }
  const { notCopied, linksNotMade } = report.remarks
  if (notCopied.length + linksNotMade.length > 0) {
    return 'incomplete'
  }
  if (facts.orcaInstalled) {
    return 'orca-installed'
  }
  if (facts.programs.length > 0) {
    return 'named-by-programs'
  }
  return facts.terminals === 'none' ? null : 'terminals-open'
}

/**
 * The program Orca in its own places. It works with the old folders, and they are its data. Pelago up to
 * 0.2.24 had the same place and the same program name; the files beside the program tell them apart, as
 * in config/nsis/pelago-former-install.nsh.
 */
export function isOrcaInstalled(env: NodeJS.ProcessEnv, ownExecutable: string): boolean {
  const own = dirname(ownExecutable).toLowerCase()
  return [
    env.LOCALAPPDATA && join(env.LOCALAPPDATA, 'Programs', 'Orca'),
    env.ProgramFiles && join(env.ProgramFiles, 'Orca')
  ].some((folder) =>
    Boolean(
      folder &&
      folder.toLowerCase() !== own &&
      existsSync(join(folder, 'Orca.exe')) &&
      !isFormerPelago(folder)
    )
  )
}

function isFormerPelago(folder: string): boolean {
  if (existsSync(join(folder, 'resources', 'bin', 'pelago.exe'))) {
    return true
  }
  try {
    return /^repo:\s*Pelago\s*$/im.test(
      readFileSync(join(folder, 'resources', 'app-update.yml'), 'utf8')
    )
  } catch {
    return false
  }
}

/** Settings of other programs in which Pelago registers itself. */
const PROGRAM_FILES = [
  '.claude/settings.json',
  '.codex/hooks.json',
  '.codex/config.toml',
  '.cursor/hooks.json',
  '.cursor/mcp.json',
  '.gemini/settings.json',
  '.grok/config.toml',
  '.grok/hooks.json',
  '.factory/settings.json',
  '.factory/hooks.json',
  '.factory/mcp.json',
  '.qwen/settings.json',
  '.qoder/settings.json',
  '.codebuddy/settings.json',
  '.copilot/config.json',
  '.devin/hooks.json',
  '.kimi/config.toml',
  '.kiro/hooks.json',
  '.muse/hooks.json'
]

const OLD_HOME_NAME = PELAGO_HOME_DIR_NAMES.old.replace('.', String.raw`\.`)
const OLD_HOOK_RE = new RegExp(String.raw`[\\/]${OLD_HOME_NAME}[\\/]+agent-hooks`, 'i')
const ENCODED_RE = /[A-Za-z0-9+/]{80,}={0,2}/g

function startsFromOldFolder(text: string, oldDataFolder: string): boolean {
  if (OLD_HOOK_RE.test(text)) {
    return true
  }
  const plain = text.replace(/\\\\/g, '\\').toLowerCase()
  if (plain.includes('orca_user_data_path') && plain.includes(`${oldDataFolder.toLowerCase()}"`)) {
    return true
  }
  // Hooks of Windows are PowerShell commands in base64.
  return [...text.matchAll(ENCODED_RE)].some(([encoded]) =>
    OLD_HOOK_RE.test(Buffer.from(encoded, 'base64').toString('utf16le'))
  )
}

export async function programsNamingOldFolder(
  plan: DataMovePlan,
  homeDir: string
): Promise<string[]> {
  const found = await Promise.all(
    PROGRAM_FILES.map(async (name) => {
      const path = join(homeDir, ...name.split('/'))
      const text = await readFile(path, 'utf8').catch(() => '')
      return startsFromOldFolder(text, journalRoot(plan).from) ? [path] : []
    })
  )
  return found.flat()
}

let trash: ((path: string) => Promise<void>) | null = null

/** The desktop app has a recycle bin; a server has none. */
export function setOldFolderTrash(move: (path: string) => Promise<void>): void {
  trash = move
}

/** `too-big`: the recycle bin did not take it. Then the owner is asked once more. */
export async function deleteOldFolders(
  plan: DataMovePlan,
  watch: OldFolderWatch,
  forGood: boolean,
  now: Date
): Promise<'deleted' | 'too-big'> {
  for (const { from } of plan.roots) {
    if (!existsSync(from)) {
      continue
    }
    if (forGood) {
      // Links inside are taken away, never followed.
      await rm(from, { recursive: true, force: true, maxRetries: 3 })
    } else {
      try {
        await (trash ?? noTrash)(from)
      } catch {
        return 'too-big'
      }
    }
  }
  await replaceFileText(
    join(journalRoot(plan).to, DATA_MOVE_RECORD_FOLDER, 'watch.json'),
    `${JSON.stringify({ ...watch, deletedAt: now.toISOString() }, null, 2)}\n`
  )
  return 'deleted'
}

const noTrash = (): Promise<void> => Promise.reject(new Error('no recycle bin here'))
