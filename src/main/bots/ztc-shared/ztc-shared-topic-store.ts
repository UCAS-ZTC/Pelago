// Symlink/junction-safe atomic read/write/delete for `~/.pelago/bots/_shared/memory/<topic>.md`.
import { randomUUID } from 'node:crypto'
import { constants as fsConstants } from 'node:fs'
import { lstat, open, realpath, rename, unlink } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { getDiskBaselineSignature } from '../../../shared/file-write/disk-baseline-signature'
import { isValidZtcSharedTopicName } from '../../../shared/ztc-bots/ztc-shared-bot-contract'
import {
  checkLocalDiskWritePrecondition,
  runSerializedLocalFileWrite
} from '../../filesystem/local-file-io/local-disk-write-precondition'
import { botsRootFolder, localBotHomeFilesystem, type BotHomeFilesystem } from '../bot-home'
import { ensureZtcSharedBotFolder } from './ztc-shared-bot-store'
import { assertSafeZtcSharedMemorySubdir, isPathInsideDir } from './ztc-shared-safe-fs'

const topicOpChains = new Map<string, Promise<unknown>>()

/** Serializes read/write/delete operations per shared topic filename (case-insensitive). */
export async function serializedZtcTopicOp<T>(name: string, fn: () => Promise<T>): Promise<T> {
  const key = name.trim().toLowerCase()
  const prev = topicOpChains.get(key) ?? Promise.resolve()
  const next = prev.catch(() => undefined).then(fn)
  topicOpChains.set(key, next)
  try {
    return await next
  } finally {
    if (topicOpChains.get(key) === next) {
      topicOpChains.delete(key)
    }
  }
}

async function resolveSafeTopicPath(
  botsRoot: string,
  name: string
): Promise<{ dirReal: string; filePath: string }> {
  const dirReal = await assertSafeZtcSharedMemorySubdir(botsRoot)
  const filePath = join(dirReal, name)
  if (!isPathInsideDir(dirReal, resolve(filePath))) {
    throw new Error('Topic path escaped shared memory directory.')
  }
  return { dirReal, filePath }
}

export async function readZtcSharedTopic(
  name: string,
  fs: Pick<BotHomeFilesystem, 'readText' | 'makeDirectory' | 'writeText'> = localBotHomeFilesystem,
  botsRoot: string = botsRootFolder()
): Promise<string | null> {
  if (!isValidZtcSharedTopicName(name)) {
    throw new Error('Invalid shared memory topic filename.')
  }
  const folder = await ensureZtcSharedBotFolder(fs, botsRoot)
  if (fs !== localBotHomeFilesystem) {
    return fs.readText(join(folder, 'memory', name))
  }
  const { dirReal, filePath } = await resolveSafeTopicPath(botsRoot, name)
  try {
    const st = await lstat(filePath)
    if (st.isSymbolicLink() || !st.isFile()) {
      throw new Error('Refusing to read symbolic link or non-file topic entry.')
    }
    const realFile = resolve(await realpath(filePath))
    if (!isPathInsideDir(dirReal, realFile)) {
      throw new Error('Topic file resolved outside shared memory directory.')
    }
    let flags = fsConstants.O_RDONLY
    if (typeof fsConstants.O_NOFOLLOW === 'number') {
      flags |= fsConstants.O_NOFOLLOW
    }
    const handle = await open(realFile, flags)
    try {
      return await handle.readFile('utf8')
    } finally {
      await handle.close().catch(() => undefined)
    }
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
      return null
    }
    throw err
  }
}

async function writeTopicAtomicRename(
  dirReal: string,
  filePath: string,
  content: string
): Promise<void> {
  const tmpPath = join(dirReal, `.topic-${randomUUID().slice(0, 10)}.tmp`)
  let flags = fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL
  if (typeof fsConstants.O_NOFOLLOW === 'number') {
    flags |= fsConstants.O_NOFOLLOW
  }
  const handle = await open(tmpPath, flags, 0o600)
  try {
    await handle.writeFile(content, 'utf8')
  } finally {
    await handle.close().catch(() => undefined)
  }
  try {
    await rename(tmpPath, filePath)
  } catch (err) {
    await unlink(tmpPath).catch(() => undefined)
    throw err
  }
}

async function createTopicExclusively(filePath: string, content: string): Promise<boolean> {
  let flags = fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL
  if (typeof fsConstants.O_NOFOLLOW === 'number') {
    flags |= fsConstants.O_NOFOLLOW
  }
  try {
    const handle = await open(filePath, flags, 0o600)
    try {
      await handle.writeFile(content, 'utf8')
    } finally {
      await handle.close().catch(() => undefined)
    }
    return true
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === 'EEXIST') {
      return false
    }
    throw err
  }
}

export async function writeZtcSharedTopic(
  name: string,
  content: string,
  fs: Pick<BotHomeFilesystem, 'makeDirectory' | 'writeText'> = localBotHomeFilesystem,
  botsRoot: string = botsRootFolder()
): Promise<void> {
  if (!isValidZtcSharedTopicName(name)) {
    throw new Error('Invalid shared memory topic filename.')
  }
  const folder = await ensureZtcSharedBotFolder(fs, botsRoot)
  if (fs !== localBotHomeFilesystem) {
    await fs.writeText(join(folder, 'memory', name), content)
    return
  }
  const { dirReal, filePath } = await resolveSafeTopicPath(botsRoot, name)
  try {
    const st = await lstat(filePath)
    if (st.isSymbolicLink() || !st.isFile()) {
      throw new Error('Refusing to overwrite symbolic link or non-file topic entry.')
    }
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') {
      throw err
    }
  }
  await writeTopicAtomicRename(dirReal, filePath, content)
}

export type WriteZtcSharedTopicResult =
  | { ok: true; signature: string }
  | { ok: false; conflict: true; content: string; signature: string }

async function readLatestTopicConflict(
  name: string,
  fs: Pick<BotHomeFilesystem, 'readText' | 'makeDirectory' | 'writeText'>,
  botsRoot: string
): Promise<{ ok: false; conflict: true; content: string; signature: string }> {
  const latest = (await readZtcSharedTopic(name, fs, botsRoot)) ?? ''
  return { ok: false, conflict: true, content: latest, signature: getDiskBaselineSignature(latest) }
}

export async function writeZtcSharedTopicChecked(
  name: string,
  content: string,
  expectedSignature?: string,
  fs: Pick<BotHomeFilesystem, 'readText' | 'makeDirectory' | 'writeText'> &
    Partial<Pick<BotHomeFilesystem, 'replaceText'>> = localBotHomeFilesystem,
  botsRoot: string = botsRootFolder()
): Promise<WriteZtcSharedTopicResult> {
  if (!isValidZtcSharedTopicName(name)) {
    throw new Error('Invalid shared memory topic filename.')
  }
  const currentRaw = await readZtcSharedTopic(name, fs, botsRoot)
  const currentContent = currentRaw ?? ''
  const currentSignature = getDiskBaselineSignature(currentContent)
  if (expectedSignature !== undefined && expectedSignature !== currentSignature) {
    return { ok: false, conflict: true, content: currentContent, signature: currentSignature }
  }
  if (expectedSignature !== undefined) {
    const folder = await ensureZtcSharedBotFolder(fs, botsRoot)
    if (currentRaw === null) {
      if (fs === localBotHomeFilesystem) {
        const { filePath } = await resolveSafeTopicPath(botsRoot, name)
        const created = await createTopicExclusively(filePath, content)
        return created
          ? { ok: true, signature: getDiskBaselineSignature(content) }
          : readLatestTopicConflict(name, fs, botsRoot)
      }
      const created = await fs.writeText(join(folder, 'memory', name), content, { exclusive: true })
      return created
        ? { ok: true, signature: getDiskBaselineSignature(content) }
        : readLatestTopicConflict(name, fs, botsRoot)
    }
    if (fs === localBotHomeFilesystem) {
      const { dirReal, filePath } = await resolveSafeTopicPath(botsRoot, name)
      return runSerializedLocalFileWrite<WriteZtcSharedTopicResult>(
        filePath,
        async () => {
          try {
            const st = await lstat(filePath)
            if (st.isSymbolicLink() || !st.isFile()) {
              throw new Error('Refusing to overwrite symbolic link or non-file topic entry.')
            }
          } catch (err) {
            if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
              return { ok: false, conflict: true, content: '', signature: getDiskBaselineSignature('') }
            }
            throw err
          }
          const diskConflict = await checkLocalDiskWritePrecondition(
            filePath,
            { expectedSignature },
            content
          )
          if (diskConflict === 'identical') {
            return { ok: true, signature: getDiskBaselineSignature(content) }
          }
          if (diskConflict) {
            return readLatestTopicConflict(name, fs, botsRoot)
          }
          await writeTopicAtomicRename(dirReal, filePath, content)
          return { ok: true, signature: getDiskBaselineSignature(content) }
        },
        () => ({ ok: false, conflict: true, content: currentContent, signature: currentSignature })
      )
    }
    if (fs.replaceText) {
      const replaced = await fs.replaceText(join(folder, 'memory', name), currentRaw, content)
      return replaced
        ? { ok: true, signature: getDiskBaselineSignature(content) }
        : readLatestTopicConflict(name, fs, botsRoot)
    }
  }
  await writeZtcSharedTopic(name, content, fs, botsRoot)
  return { ok: true, signature: getDiskBaselineSignature(content) }
}

export async function deleteZtcSharedTopic(
  name: string,
  botsRoot: string = botsRootFolder()
): Promise<{ deleted: boolean }> {
  if (!isValidZtcSharedTopicName(name)) {
    throw new Error('Invalid shared memory topic filename.')
  }
  let dirReal: string
  try {
    dirReal = await assertSafeZtcSharedMemorySubdir(botsRoot)
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
      return { deleted: false }
    }
    throw err
  }
  const filePath = join(dirReal, name)
  if (!isPathInsideDir(dirReal, resolve(filePath))) {
    throw new Error('Topic path escaped shared memory directory.')
  }
  try {
    const st = await lstat(filePath)
    if (st.isSymbolicLink() || !st.isFile()) {
      throw new Error('Refusing to delete symbolic link or non-file topic entry.')
    }
    await unlink(filePath)
    return { deleted: true }
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
      return { deleted: false }
    }
    throw err
  }
}
