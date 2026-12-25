// Low-level ssh2 SFTP containment & bounded stream primitives for SshFallbackWorkspaceBridge.
import { posix } from 'node:path'
import type { SFTPWrapper, Stats } from 'ssh2'
import { PathSandboxError } from '../pelago-direct-path-primitives'
import { normalizeRemotePosixRoot } from './direct-workspace-bridge'

export const sftpRealpath = (sftp: SFTPWrapper, p: string): Promise<string> =>
  new Promise((res, rej) => sftp.realpath(p, (e, out) => (e ? rej(e) : res(out))))

export const sftpLstat = (sftp: SFTPWrapper, p: string): Promise<Stats> =>
  new Promise((res, rej) => sftp.lstat(p, (e, st) => (e ? rej(e) : res(st))))

export const sftpMkdir = (sftp: SFTPWrapper, p: string): Promise<void> =>
  new Promise((res, rej) => sftp.mkdir(p, (e) => (e ? rej(e) : res())))

export const sftpUnlink = (sftp: SFTPWrapper, p: string): Promise<void> =>
  new Promise((res, rej) => sftp.unlink(p, (e) => (e ? rej(e) : res())))

export function readSftpStreamBounded(
  sftp: SFTPWrapper,
  path: string,
  maxBytes: number,
  signal?: AbortSignal
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let total = 0
    let done = false
    const rs = sftp.createReadStream(path)
    const finish = (err?: unknown) => {
      if (done) {
        return
      }
      done = true
      signal?.removeEventListener('abort', onAbort)
      if (err) {
        rs.destroy()
        reject(err)
      } else {
        resolve(Buffer.concat(chunks, total))
      }
    }
    const onAbort = () => finish(signal?.reason ?? new Error('SFTP read aborted.'))
    if (signal?.aborted) {
      onAbort()
      return
    }
    signal?.addEventListener('abort', onAbort, { once: true })
    rs.on('data', (chunk: Buffer) => {
      total += chunk.byteLength
      if (total > maxBytes) {
        finish(new Error(`File exceeds ${maxBytes} bytes limit.`))
        return
      }
      chunks.push(chunk)
    })
    rs.once('error', (err) => finish(err))
    rs.once('end', () => finish())
  })
}

export async function assertSftpContainment(
  sftp: SFTPWrapper,
  rootPosix: string,
  targetPosix: string,
  checkLeaf: boolean
): Promise<{ realRoot: string; resolvedTarget: string }> {
  const realRoot = normalizeRemotePosixRoot(await sftpRealpath(sftp, rootPosix))
  let candidatePosix = targetPosix
  const relFromReal = posix.relative(realRoot, candidatePosix)
  if (relFromReal === '..' || relFromReal.startsWith('../') || posix.isAbsolute(relFromReal)) {
    const relFromRoot = posix.relative(rootPosix, candidatePosix)
    if (
      relFromRoot === '' ||
      (relFromRoot !== '..' && !relFromRoot.startsWith('../') && !posix.isAbsolute(relFromRoot))
    ) {
      candidatePosix = relFromRoot ? posix.join(realRoot, relFromRoot) : realRoot
    }
  }
  const rel = posix.relative(realRoot, candidatePosix)
  if (rel === '..' || rel.startsWith('../') || posix.isAbsolute(rel)) {
    throw new PathSandboxError(`Path escapes workspace root "${rootPosix}".`)
  }
  const segs = rel === '' ? [] : rel.split('/').filter(Boolean)
  let cur = realRoot
  for (let i = 0; i < segs.length; i += 1) {
    cur = posix.join(cur, segs[i]!)
    const info = await sftpLstat(sftp, cur).catch(() => null)
    if (!info) {
      break
    }
    if (info.isSymbolicLink()) {
      throw new PathSandboxError(
        `Refusing operation through symbolic link "${posix.relative(realRoot, cur)}".`
      )
    }
    if (i < segs.length - 1 && !info.isDirectory()) {
      throw new PathSandboxError(
        `Path segment "${posix.relative(realRoot, cur)}" is not a directory.`
      )
    }
  }
  if (checkLeaf) {
    const realLeaf = normalizeRemotePosixRoot(await sftpRealpath(sftp, candidatePosix))
    const leafRel = posix.relative(realRoot, realLeaf)
    if (leafRel === '..' || leafRel.startsWith('../') || posix.isAbsolute(leafRel)) {
      throw new PathSandboxError(`Resolved target "${targetPosix}" escapes workspace root.`)
    }
  }
  return { realRoot, resolvedTarget: candidatePosix }
}
