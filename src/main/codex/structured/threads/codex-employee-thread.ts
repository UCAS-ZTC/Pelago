// What the thread of an employee gets that the owner's own chats do not. Codex runs what a `.rules` file allows without
// asking and outside its sandbox, and the app-server has no switch against it. The strictest rule wins, so for the moment
// in which the thread opens (Codex reads the files only then) a file beside the employee's work says "ask" for every
// program the other files name. Nobody's own files are changed. A program is also never kept open for typing: what is
// typed into it would be asked about by nobody.
import { lstat, mkdir, readFile, readdir, realpath, rm, rmdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { readRecord, readString } from '../../app-server/codex-item-field-readers'
import type { CodexAppServerConnection } from '../../app-server/codex-app-server-connection-types'
import { getSystemCodexHomePath } from '../../configuration/homes/codex-home-paths'
import type { CodexStructuredPermissionPolicy } from '../../../../shared/agent-launch/permissions/codex-permission-policy'
import { codexRulesThatAsk, OWN_RULES_FILE } from './codex-rules-that-ask'

const LAYERS_TIMEOUT_MS = 10_000
/** What a `.codex` folder may hold for Pelago to let Codex read it; anything else may start programs. */
const HARMLESS_ENTRIES = new Set(['rules', 'skills'])

type Connection = Pick<CodexAppServerConnection, 'request'>
type ThreadLaunch = {
  cwd: string
  codexHome?: string | null
  permissionPolicy?: CodexStructuredPermissionPolicy
  threadConfig?: Record<string, unknown>
}
/** `asks`: Pelago decides in this thread. `ownerRules`: the files that would let commands pass were set aside. */
type EmployeeThread = { asks: boolean; ownerRules: 'none' | 'set-aside' | 'in-force' }

const threads = new WeakMap<Connection, EmployeeThread>()
const opening = new Map<string, Promise<unknown>>()

export const codexEmployeeThreadOf = (connection: Connection): EmployeeThread | undefined =>
  threads.get(connection)

/** Opens the thread of an employee. With full access, or on the owner's own Codex settings, all is as in any chat. */
export async function openCodexEmployeeThread<Launch extends ThreadLaunch, Opened>(
  connection: Connection,
  launch: Launch,
  open: (launch: Launch) => Promise<Opened>
): Promise<Opened> {
  const policy = launch.permissionPolicy
  if (!policy || policy.approvalPolicy === 'never') {
    threads.set(connection, { asks: false, ownerRules: 'in-force' })
    return open(launch)
  }
  const withConfig = (more: Record<string, unknown>): Launch => ({
    ...launch,
    threadConfig: { ...launch.threadConfig, 'features.unified_exec_tty': false, ...more }
  })
  return oneAfterTheOther(launch.cwd, async () => {
    const read = await readRules(connection, launch)
    if (read.texts.length === 0) {
      threads.set(connection, { asks: true, ownerRules: 'none' })
      return open(withConfig({}))
    }
    const remove = read.canAddOne
      ? await writeOwnFile(launch.cwd, codexRulesThatAsk(read.texts)).catch((error: unknown) => {
          console.warn('[codex] the rules of Codex could not be set aside for an employee', error)
          return null
        })
      : null
    threads.set(connection, { asks: true, ownerRules: remove ? 'set-aside' : 'in-force' })
    if (!remove) {
      console.warn('[codex] rules of Codex stay in force in this folder:', launch.cwd)
      return open(withConfig({}))
    }
    try {
      return await open(withConfig(read.isTrusted ? {} : { projects: await trusted(launch.cwd) }))
    } finally {
      await remove()
    }
  })
}

/** A chat of an employee that takes another mode opens its thread again where the thread was opened for the other. */
export function codexEmployeeThreadMustReopen(connection: Connection, mode: string): boolean {
  const thread = threads.get(connection)
  if (!thread || mode === 'own') {
    return false
  }
  return mode === 'full-access' ? thread.ownerRules === 'set-aside' : !thread.asks
}

async function oneAfterTheOther<T>(folder: string, work: () => Promise<T>): Promise<T> {
  const before = opening.get(folder)
  const mine = (before ?? Promise.resolve()).then(work, work)
  const settled = mine.catch(() => undefined)
  opening.set(folder, settled)
  try {
    return await mine
  } finally {
    if (opening.get(folder) === settled) {
      opening.delete(folder)
    }
  }
}

/** The rule files Codex reads for this folder, by its own list of settings folders. */
async function readRules(
  connection: Connection,
  { cwd, codexHome }: ThreadLaunch
): Promise<{ texts: string[]; canAddOne: boolean; isTrusted: boolean }> {
  const own = join(cwd, '.codex')
  const reply = await connection
    .request('config/read', { cwd, includeLayers: true }, { timeoutMs: LAYERS_TIMEOUT_MS })
    .catch(() => null)
  const { layers } = readRecord(reply)
  const folders = new Set([codexHome || getSystemCodexHomePath(), own])
  let isTrusted = false
  for (const layer of Array.isArray(layers) ? layers.map(readRecord) : []) {
    const name = readRecord(layer.name)
    const project = readString(name, 'dotCodexFolder')
    const file = readString(name, 'file')
    if (project) {
      folders.add(project)
      isTrusted ||= !readString(layer, 'disabledReason') && (await sameFolder(project, own))
    } else if (file && (name.type === 'user' || name.type === 'system')) {
      folders.add(dirname(file))
    }
  }
  const texts = (await Promise.all([...folders].map(rulesIn))).flat()
  // Trusting the folder makes Codex read everything in its `.codex`.
  return { texts, canAddOne: isTrusted || (await isHarmless(own)), isTrusted }
}

async function rulesIn(folder: string): Promise<string[]> {
  const rules = join(folder, 'rules')
  const names = await readdir(rules).catch(() => [])
  const texts = await Promise.all(
    names
      .filter((name) => name.endsWith('.rules') && name !== OWN_RULES_FILE)
      .map((name) => readFile(join(rules, name), 'utf8').catch(() => null))
  )
  // A file that cannot be read may say anything.
  return texts.map((text) => text ?? 'unreadable()').filter((text) => text.trim() !== '')
}

const sameFolder = async (one: string, other: string): Promise<boolean> => {
  const [a, b] = await Promise.all([one, other].map((path) => realpath(path).catch(() => path)))
  return process.platform === 'win32' ? a!.toLowerCase() === b!.toLowerCase() : a === b
}

async function isHarmless(folder: string): Promise<boolean> {
  const info = await lstat(folder).catch(() => null)
  return (
    !info ||
    (info.isDirectory() &&
      (await readdir(folder).catch(() => ['unreadable'])).every((name) => HARMLESS_ENTRIES.has(name)))
  )
}

/** Codex's own settings keep what they say about the folder; this is for the one thread. */
async function trusted(cwd: string): Promise<Record<string, { trust_level: 'trusted' }>> {
  const paths = [cwd, await realpath(cwd).catch(() => cwd)]
  // Codex on Windows also looks under the name in small letters, and a saved answer there would win.
  const names =
    process.platform === 'win32'
      ? [...paths, ...paths.map((path) => path.replace(/[A-Z]/g, (letter) => letter.toLowerCase()))]
      : paths
  return Object.fromEntries(names.map((name) => [name, { trust_level: 'trusted' as const }]))
}

/** Puts the file there; the answer takes it away again, with the folders that were not there before. */
async function writeOwnFile(cwd: string, text: string): Promise<() => Promise<void>> {
  const folders = [join(cwd, '.codex', 'rules'), join(cwd, '.codex')]
  const isThere = await Promise.all(
    folders.map((folder) => lstat(folder).then(() => true, () => false))
  )
  await mkdir(folders[0]!, { recursive: true })
  const file = join(folders[0]!, OWN_RULES_FILE)
  const remove = async (): Promise<void> => {
    await rm(file, { force: true }).catch((error: unknown) =>
      console.warn('[codex] a rules file of Pelago could not be removed', error)
    )
    for (const [at, folder] of folders.entries()) {
      if (!isThere[at]) {
        // Stays when somebody else put something there meanwhile.
        await rmdir(folder).catch(() => undefined)
      }
    }
  }
  await writeFile(file, text).catch(async (error: unknown) => {
    await remove()
    throw error
  })
  return remove
}
