// Reads the folder or text file an employee offers as a shared skill: only from places this employee may read, never
// through a link, never from an agent program's own skills folder, and only as much text as a skill needs.
import { readdir } from 'node:fs/promises'
import { basename, isAbsolute, join, relative } from 'node:path'
import { declaredSkillMetadata } from '../../../shared/skills/discovery/skill-metadata'
import {
  isValidSnapshotSkillName,
  isValidSnapshotSkillRelPath
} from '../../../shared/ztc-bots/pelago-company-snapshot-sections'
import {
  PELAGO_SHARED_SKILL_MAX_FILE_BYTES,
  PELAGO_SHARED_SKILL_MAX_FILES,
  PELAGO_SHARED_SKILL_MAX_TOTAL_BYTES
} from '../../../shared/ztc-bots/pelago-shared-skill-limits'
import { PELAGO_SUBORDINATE_SLUG_RE } from '../../../shared/ztc-bots/pelago-subordinate-rw-contract'
import { isENOENT } from '../../filesystem/local-file-io/filesystem-path-containment'
import {
  PathSandboxError,
  resolveSandboxedDirPath,
  resolveSandboxedReadPath
} from '../../pelago-direct/pelago-direct-path-sandbox'
import { InvalidArgumentError } from '../../runtime/rpc/core'
import type { IssuerSharedFileReadScope } from '../pelago-org/pelago-delegation-shared-files'
import { readRegularFileBytesSafe } from '../pelago-org/pelago-exec-snapshot-blobs'
import type { SharedSkillFile } from './pelago-shared-skill-pool'

const SKILL_FILE = 'SKILL.md'
const MAX_FOLDER_DEPTH = 6
const MAX_FOLDER_ENTRIES = 500
/** Skills and settings of the owner's agent programs, and of the same programs inside a project. */
const AGENT_PROGRAM_FOLDER_RE = /(?:^|[\\/])\.(?:claude|agents|codex|cursor)(?:[\\/. ]|$)/i

export type SharedSkillSource = {
  entry: string
  files: SharedSkillFile[]
  leftOut: string[]
}

function refuseAgentProgramFolder(path: string): void {
  if (AGENT_PROGRAM_FOLDER_RE.test(path)) {
    throw new InvalidArgumentError(
      'Skills in the folders .claude, .agents, .codex and .cursor belong to those programs and are not read. Copy the skill into your own work folder first, if it is meant for the company.'
    )
  }
}

function plainError(error: unknown, source: string): Error {
  if (isENOENT(error)) {
    return new InvalidArgumentError(`There is no file or folder at "${source}".`)
  }
  return error instanceof PathSandboxError ? new InvalidArgumentError(error.message) : (error as Error)
}

type Place =
  | { kind: 'folder'; folder: string }
  | { kind: 'file'; file: string }

async function resolvePlace(source: string, scope: IssuerSharedFileReadScope): Promise<Place> {
  if (!isAbsolute(source)) {
    throw new InvalidArgumentError('The source must be an absolute path.')
  }
  refuseAgentProgramFolder(source)
  const asFolder = await resolveSandboxedDirPath(scope.launchDirectory, source, scope).catch(
    () => null
  )
  if (asFolder) {
    refuseAgentProgramFolder(asFolder.dirPath)
    const isOwnHome =
      asFolder.isExternalReadonly !== true && relative(asFolder.realRoot, asFolder.dirPath) === ''
    if (isOwnHome) {
      throw new InvalidArgumentError(
        'This is your whole work folder. Name the folder inside it that holds the skill.'
      )
    }
    return { kind: 'folder', folder: asFolder.dirPath }
  }
  try {
    const { targetPath } = await resolveSandboxedReadPath(scope.launchDirectory, source, scope)
    refuseAgentProgramFolder(targetPath)
    return { kind: 'file', file: targetPath }
  } catch (error) {
    throw plainError(error, source)
  }
}

async function readText(
  file: string,
  label: string,
  scope: IssuerSharedFileReadScope
): Promise<string> {
  let target: string
  try {
    // Each file goes through the same rules as `read_file`: no link on the way, no protected file.
    target = (await resolveSandboxedReadPath(scope.launchDirectory, file, scope)).targetPath
  } catch (error) {
    throw plainError(error, label)
  }
  const read = await readRegularFileBytesSafe(target, PELAGO_SHARED_SKILL_MAX_FILE_BYTES)
  if (read.kind === 'missing') {
    throw new InvalidArgumentError(`The file "${label}" is gone.`)
  }
  if (read.kind === 'oversized') {
    throw new InvalidArgumentError(
      `The file "${label}" has ${read.byteLength} bytes; one file of a shared skill may have ${PELAGO_SHARED_SKILL_MAX_FILE_BYTES}.`
    )
  }
  const text = read.bytes.toString('utf8')
  if (read.bytes.includes(0) || !Buffer.from(text, 'utf8').equals(read.bytes)) {
    throw new InvalidArgumentError(
      `The file "${label}" is not UTF-8 text. A shared skill holds text files only.`
    )
  }
  return text
}

async function collectPaths(folder: string): Promise<{ paths: string[]; leftOut: string[] }> {
  const paths: string[] = []
  const leftOut: string[] = []
  let seen = 0
  const walk = async (current: string, prefix: string, depth: number): Promise<void> => {
    if (depth > MAX_FOLDER_DEPTH) {
      throw new InvalidArgumentError(
        `The folder "${prefix}" is too deep: a shared skill may have ${MAX_FOLDER_DEPTH} levels of folders.`
      )
    }
    for (const entry of await readdir(current, { withFileTypes: true })) {
      const path = prefix ? `${prefix}/${entry.name}` : entry.name
      seen += 1
      if (seen > MAX_FOLDER_ENTRIES) {
        throw new InvalidArgumentError(
          `The folder holds more than ${MAX_FOLDER_ENTRIES} files and folders. Name the folder of one skill.`
        )
      }
      if (entry.name.startsWith('.')) {
        leftOut.push(path)
        continue
      }
      if (entry.isSymbolicLink()) {
        throw new InvalidArgumentError(
          `"${path}" is a link. A shared skill holds real files only.`
        )
      }
      if (entry.isDirectory()) {
        await walk(join(current, entry.name), path, depth + 1)
        continue
      }
      if (!entry.isFile() || !isValidSnapshotSkillRelPath(path)) {
        throw new InvalidArgumentError(`The file name "${path}" cannot be used in a shared skill.`)
      }
      paths.push(path)
      if (paths.length > PELAGO_SHARED_SKILL_MAX_FILES) {
        throw new InvalidArgumentError(
          `The folder holds more than ${PELAGO_SHARED_SKILL_MAX_FILES} files, which is the limit for a shared skill.`
        )
      }
    }
  }
  await walk(folder, '', 0)
  return { paths: paths.sort((a, b) => a.localeCompare(b)), leftOut: leftOut.sort() }
}

/** A name that is safe as a folder on every system and for every agent program. */
function entryName(given: string | undefined, place: Place): string {
  const from =
    place.kind === 'folder'
      ? basename(place.folder)
      : basename(place.file).replace(/\.[^.]*$/, '')
  const name = (given ?? (from.toLowerCase() === 'skill' ? '' : from)).trim().toLowerCase()
  if (!PELAGO_SUBORDINATE_SLUG_RE.test(name) || !isValidSnapshotSkillName(name)) {
    throw new InvalidArgumentError(
      given === undefined
        ? `The skill needs a short name of a-z, 0-9, "-" and "_". Pass it with --name, for example --name daily-report.`
        : `The skill name "${given}" cannot be used: use a-z, 0-9, "-" and "_", at most 64 characters, for example daily-report.`
    )
  }
  return name
}

function assertSkillFile(text: string): void {
  const declared = declaredSkillMetadata(text)
  if (!declared?.name.trim() || !declared.description.trim()) {
    throw new InvalidArgumentError(
      'SKILL.md must begin with its name and description, so that employees know when to use it:\n---\nname: Daily report\ndescription: Write the daily report when the owner asks for it.\n---'
    )
  }
}

export async function readSharedSkillSource(input: {
  source: string
  name?: string
  scope: IssuerSharedFileReadScope
}): Promise<SharedSkillSource> {
  const { scope } = input
  const place = await resolvePlace(input.source, scope)
  const entry = entryName(input.name, place)
  if (place.kind === 'file') {
    const content = await readText(place.file, basename(place.file), scope)
    assertSkillFile(content)
    return { entry, files: [{ path: SKILL_FILE, content }], leftOut: [] }
  }
  const { paths, leftOut } = await collectPaths(place.folder)
  if (!paths.includes(SKILL_FILE)) {
    throw new InvalidArgumentError('The folder has no SKILL.md directly inside it.')
  }
  const files: SharedSkillFile[] = []
  let total = 0
  for (const path of paths) {
    const content = await readText(join(place.folder, ...path.split('/')), path, scope)
    total += Buffer.byteLength(content, 'utf8')
    if (total > PELAGO_SHARED_SKILL_MAX_TOTAL_BYTES) {
      throw new InvalidArgumentError(
        `The files of the skill have more than ${PELAGO_SHARED_SKILL_MAX_TOTAL_BYTES} bytes together, which is the limit for a shared skill.`
      )
    }
    files.push({ path, content })
  }
  assertSkillFile(files.find((file) => file.path === SKILL_FILE)!.content)
  return { entry, files, leftOut }
}
