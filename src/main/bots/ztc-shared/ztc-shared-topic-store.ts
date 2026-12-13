// Symlink/junction-safe atomic read/write/delete for `~/.orca/bots/_shared/memory/<topic>.md`.
import { randomUUID } from 'node:crypto'
import { constants as fsConstants } from 'node:fs'
import { lstat, open, realpath, rename, unlink } from 'node:fs/promises'
import { join, resolve, sep } from 'node:path'
import { isValidZtcSharedTopicName } from '../../../shared/ztc-bots/ztc-shared-bot-contract'
import { botsRootFolder, localBotHomeFilesystem, type BotHomeFilesystem } from '../bot-home'
import { ensureZtcSharedBotFolder, ztcSharedBotsFolder } from './ztc-shared-bot-store'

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

function isInsideTopicDir(dirReal: string, candidate: string): boolean {
  const a = process.platform === 'win32' ? dirReal.toLowerCase() : dirReal
  const b = process.platform === 'win32' ? candidate.toLowerCase() : candidate
  const prefix = a.endsWith(sep) ? a : `${a}${sep}`
  return b.startsWith(prefix)
}

async function resolveSafeTopicPath(
  folder: string,
  name: string
): Promise<{ dirReal: string; filePath: string }> {
  const memDir = join(folder, 'memory')
  const dirReal = resolve(await realpath(memDir))
  const filePath = join(dirReal, name)
  if (!isInsideTopicDir(dirReal, resolve(filePath))) {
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
  const { dirReal, filePath } = await resolveSafeTopicPath(folder, name)
  try {
    const st = await lstat(filePath)
    if (st.isSymbolicLink() || !st.isFile()) {
      throw new Error('Refusing to read symbolic link or non-file topic entry.')
    }
    const realFile = resolve(await realpath(filePath))
    if (!isInsideTopicDir(dirReal, realFile)) {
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
  const { dirReal, filePath } = await resolveSafeTopicPath(folder, name)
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

export async function deleteZtcSharedTopic(
  name: string,
  botsRoot: string = botsRootFolder()
): Promise<{ deleted: boolean }> {
  if (!isValidZtcSharedTopicName(name)) {
    throw new Error('Invalid shared memory topic filename.')
  }
  const memDir = join(ztcSharedBotsFolder(botsRoot), 'memory')
  const dirReal = await realpath(memDir).then(resolve, () => null)
  if (!dirReal) {
    return { deleted: false }
  }
  const filePath = join(dirReal, name)
  if (!isInsideTopicDir(dirReal, resolve(filePath))) {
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
