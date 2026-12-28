// Unserved plain SSH workspace bridge using `ssh2` SFTP + quoted POSIX `execCommand`.
import { posix } from 'node:path'
import type { SFTPWrapper } from 'ssh2'
import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import type { SshConnection } from '../../ssh/connection/ssh-connection'
import { writeStringViaSftp } from '../../ssh/file-transfer/sftp/sftp-upload'
import { execCommand, isSshCommandExitError } from '../../ssh/remote-exec/remote-exec-command'
import { connectRegisteredSshTarget, getSshConnectionManager } from '../../ssh/targets/ssh-target-registry'
import { decodeDirectTextBuffer, MAX_DIRECT_READ_FILE_BYTES, MAX_DIRECT_WRITE_FILE_BYTES } from '../pelago-direct-file-io'
import { editRemoteHashlineFile } from '../pelago-direct-hashline-file-io'
import { PathSandboxError } from '../pelago-direct-path-primitives'
import {
  isApprovedSensitiveReadPath,
  isSensitiveWorkspaceSecretPath
} from '../pelago-direct-path-sandbox'
import type { DirectShellResult } from '../pelago-direct-shell-runner'
import {
  applyTextEditReplacement,
  assertProtectedRemoteWorkspacePath,
  computeBridgeDiff,
  normalizeRemotePosixRoot,
  resolveRemotePosixPath,
  type DirectBridgeGrepArgs,
  type DirectBridgeListArgs,
  type DirectBridgeReadOptions,
  type DirectBridgeRunCommandArgs,
  type DirectBridgeWriteOptions,
  type DirectWorkspaceBridge
} from './direct-workspace-bridge'
import {
  assertSftpContainment,
  readSftpStreamBounded,
  sftpLstat,
  sftpMkdir,
  sftpRealpath,
  sftpUnlink
} from './ssh-sftp-helpers'
import {
  systemSshAssertDirContained,
  systemSshDeleteFile,
  systemSshReadBinaryFile,
  systemSshWriteTextFile
} from './ssh-system-file-io'
import {
  assertNoRemoteControlChars,
  buildRemoteGrepScript,
  buildRemoteListFilesScript,
  formatRemoteGrepResult,
  formatRemoteListResult,
  formatRemoteShellFailure,
  formatRemoteShellSuccess,
  prepareRemoteRunCommand
} from './ssh-workspace-bridge-shell'

const SSH_OP_TIMEOUT_MS = 20_000
const MAX_LIST_RESULTS = 1_000
const DEFAULT_LIST_RESULTS = 200
const MAX_GREP_RESULTS = 500
const DEFAULT_GREP_RESULTS = 100

export class SshFallbackWorkspaceBridge implements DirectWorkspaceBridge {
  readonly kind = 'ssh' as const
  readonly rootPath: string

  constructor(private readonly options: { targetId: string; remoteRootPath: string }) {
    this.rootPath = normalizeRemotePosixRoot(options.remoteRootPath)
  }

  private async requireConnection(): Promise<SshConnection> {
    const manager = getSshConnectionManager()
    const existing = manager?.getConnection(this.options.targetId)
    if (existing && existing.getState().status === 'connected') { return existing }
    await connectRegisteredSshTarget(this.options.targetId, { automatic: true, plainFallback: true })
    const connected = getSshConnectionManager()?.getConnection(this.options.targetId)
    if (!connected || connected.getState().status !== 'connected') {
      throw new Error(`SSH connection "${this.options.targetId}" is not connected.`)
    }
    return connected
  }

  private async withSftp<T>(signal: AbortSignal | undefined, fn: (sftp: SFTPWrapper) => Promise<T>): Promise<T> {
    const conn = await this.requireConnection()
    if (conn.usesSystemSshTransport()) {
      throw new Error('SFTP channel is unavailable over system-ssh transport; connect with ssh2 SFTP or deploy Pelago remote server.')
    }
    const sftp = await conn.sftp({ signal })
    try { return await fn(sftp) } finally { sftp.end() }
  }

  async assertDirectoryExists(signal?: AbortSignal): Promise<void> {
    const conn = await this.requireConnection()
    if (!conn.usesSystemSshTransport()) {
      await this.withSftp(signal, async (sftp) => {
        const realRoot = normalizeRemotePosixRoot(await sftpRealpath(sftp, this.rootPath))
        const info = await sftpLstat(sftp, realRoot)
        if (!info.isDirectory()) { throw new Error(`Remote workspace is not a directory: ${this.rootPath}`) }
      })
      return
    }
    await execCommand(conn, `test -d ${quotePosixShell(this.rootPath)}`, { timeoutMs: SSH_OP_TIMEOUT_MS, signal })
  }

  async readBinaryFile(rawPath: string, opts?: DirectBridgeReadOptions) {
    assertNoRemoteControlChars(rawPath)
    const { targetPosix, displayPath } = resolveRemotePosixPath(this.rootPath, rawPath)
    if (displayPath === '.') { throw new PathSandboxError('Cannot read the workspace root directory as a file.') }
    if (
      isSensitiveWorkspaceSecretPath(displayPath) &&
      !isApprovedSensitiveReadPath([displayPath, targetPosix])
    ) {
      throw new PathSandboxError(
        `Refusing to read sensitive credential file "${displayPath}" without explicit approval.`
      )
    }
    const maxBytes = opts?.maxBytes ?? MAX_DIRECT_READ_FILE_BYTES
    const conn = await this.requireConnection()
    if (conn.usesSystemSshTransport()) {
      const buffer = await systemSshReadBinaryFile(conn, this.rootPath, displayPath, maxBytes, opts?.signal)
      return { buffer, displayPath, resolvedPath: targetPosix }
    }
    const buffer = await this.withSftp(opts?.signal, async (sftp) => {
      const { resolvedTarget } = await assertSftpContainment(sftp, this.rootPath, targetPosix, true)
      const info = await sftpLstat(sftp, resolvedTarget)
      if (info.isSymbolicLink() || !info.isFile()) { throw new PathSandboxError(`Path "${rawPath}" is not a regular file.`) }
      if (info.size > maxBytes) { throw new Error(`File "${displayPath}" exceeds ${maxBytes} bytes limit.`) }
      return readSftpStreamBounded(sftp, resolvedTarget, maxBytes, opts?.signal)
    })
    return { buffer, displayPath, resolvedPath: targetPosix }
  }

  async readTextFile(rawPath: string, opts?: DirectBridgeReadOptions) {
    const { buffer, displayPath, resolvedPath } = await this.readBinaryFile(rawPath, opts)
    return { text: decodeDirectTextBuffer(buffer, resolvedPath, displayPath), rawBytes: buffer, displayPath, resolvedPath }
  }

  async writeTextFile(rawPath: string, content: string, opts?: DirectBridgeWriteOptions) {
    assertNoRemoteControlChars(rawPath)
    const byteLength = Buffer.byteLength(content, 'utf8')
    if (byteLength > MAX_DIRECT_WRITE_FILE_BYTES) { throw new Error(`write_file content exceeds ${MAX_DIRECT_WRITE_FILE_BYTES} bytes limit.`) }
    const { targetPosix, displayPath } = resolveRemotePosixPath(this.rootPath, rawPath)
    assertProtectedRemoteWorkspacePath(displayPath)
    const conn = await this.requireConnection()
    if (conn.usesSystemSshTransport()) {
      let priorStatus: 'missing' | 'text' | 'opaque' = 'missing'
      let priorText = ''
      try {
        const priorBuf = await systemSshReadBinaryFile(conn, this.rootPath, displayPath, MAX_DIRECT_READ_FILE_BYTES, opts?.signal)
        priorText = decodeDirectTextBuffer(priorBuf, targetPosix, displayPath)
        priorStatus = 'text'
      } catch (err) {
        if (err instanceof PathSandboxError) { throw err }
        priorStatus = err instanceof Error && err.message.startsWith('File not found:') ? 'missing' : 'opaque'
      }
      opts?.signal?.throwIfAborted()
      const { created } = await systemSshWriteTextFile(conn, this.rootPath, displayPath, content, opts?.signal)
      const diff = priorStatus === 'opaque' ? undefined : this.computeDiff(displayPath, created ? '/dev/null' : `a/${displayPath}`, priorText, content)
      return { created, displayPath, byteLength, ...(diff ? { diff } : {}) }
    }
    return this.withSftp(opts?.signal, async (sftp) => {
      const { realRoot, resolvedTarget } = await assertSftpContainment(sftp, this.rootPath, targetPosix, false)
      let cur = realRoot
      for (const seg of posix.dirname(displayPath).split('/').filter((s) => s && s !== '.')) {
        cur = posix.join(cur, seg)
        const st = await sftpLstat(sftp, cur).catch(() => null)
        if (!st) { await sftpMkdir(sftp, cur).catch(() => undefined) }
        const verified = await sftpLstat(sftp, cur)
        if (verified.isSymbolicLink() || !verified.isDirectory()) {
          throw new PathSandboxError(`Refusing to traverse non-directory or symlink "${posix.relative(realRoot, cur)}".`)
        }
      }
      const existing = await sftpLstat(sftp, resolvedTarget).catch(() => null)
      if (existing?.isSymbolicLink() || existing?.isDirectory()) {
        throw new PathSandboxError(`Refusing write: "${displayPath}" is a symlink or directory.`)
      }
      let priorStatus: 'missing' | 'text' | 'opaque' = existing ? 'opaque' : 'missing'
      let priorText = ''
      if (existing && existing.size <= MAX_DIRECT_READ_FILE_BYTES) {
        try {
          priorText = decodeDirectTextBuffer(await readSftpStreamBounded(sftp, resolvedTarget, MAX_DIRECT_READ_FILE_BYTES, opts?.signal), resolvedTarget, displayPath)
          priorStatus = 'text'
        } catch { priorStatus = 'opaque' }
      }
      opts?.signal?.throwIfAborted()
      await writeStringViaSftp(sftp, resolvedTarget, content)
      const diff = priorStatus === 'opaque' ? undefined : this.computeDiff(displayPath, priorStatus === 'missing' ? '/dev/null' : `a/${displayPath}`, priorText, content)
      return { created: priorStatus === 'missing', displayPath, byteLength, ...(diff ? { diff } : {}) }
    })
  }

  async editTextFile(rawPath: string, oldText: string, newText: string, replaceAll: boolean, opts?: DirectBridgeWriteOptions) {
    assertNoRemoteControlChars(rawPath)
    if (!oldText) { throw new Error('edit_file "old_text" must be non-empty.') }
    const { targetPosix, displayPath } = resolveRemotePosixPath(this.rootPath, rawPath)
    assertProtectedRemoteWorkspacePath(displayPath)
    const before = (await this.readTextFile(rawPath, { signal: opts?.signal })).text
    const replaced = applyTextEditReplacement(displayPath, before, oldText, newText, replaceAll)
    if ('errorText' in replaced) { return replaced }
    if (Buffer.byteLength(replaced.after, 'utf8') > MAX_DIRECT_WRITE_FILE_BYTES) {
      throw new Error(`edit_file result exceeds ${MAX_DIRECT_WRITE_FILE_BYTES} bytes limit.`)
    }
    const conn = await this.requireConnection()
    await (conn.usesSystemSshTransport()
      ? systemSshWriteTextFile(conn, this.rootPath, displayPath, replaced.after, opts?.signal)
      : this.withSftp(opts?.signal, async (sftp) => {
          const { resolvedTarget } = await assertSftpContainment(sftp, this.rootPath, targetPosix, true)
          await writeStringViaSftp(sftp, resolvedTarget, replaced.after)
        }))
    const diff = this.computeDiff(displayPath, `a/${displayPath}`, before, replaced.after)
    return { replacements: replaced.count, after: replaced.after, displayPath, ...(diff ? { diff } : {}) }
  }

  async editHashlineFile(rawPath: string, rawEdits: readonly unknown[], opts?: DirectBridgeWriteOptions) {
    assertNoRemoteControlChars(rawPath)
    const { targetPosix, displayPath } = resolveRemotePosixPath(this.rootPath, rawPath)
    assertProtectedRemoteWorkspacePath(displayPath)
    return editRemoteHashlineFile({
      displayPath, rawEdits, signal: opts?.signal,
      read: () => this.readTextFile(rawPath, { signal: opts?.signal }),
      computeDiff: (dp, oldName, b, a) => this.computeDiff(dp, oldName, b, a),
      write: async (finalContent) => {
        const conn = await this.requireConnection()
        await (conn.usesSystemSshTransport()
          ? systemSshWriteTextFile(conn, this.rootPath, displayPath, finalContent, opts?.signal)
          : this.withSftp(opts?.signal, async (sftp) => {
              const { resolvedTarget } = await assertSftpContainment(sftp, this.rootPath, targetPosix, true)
              await writeStringViaSftp(sftp, resolvedTarget, finalContent)
            }))
      }
    })
  }

  async deleteFile(rawPath: string, opts?: DirectBridgeWriteOptions) {
    assertNoRemoteControlChars(rawPath)
    const { targetPosix, displayPath } = resolveRemotePosixPath(this.rootPath, rawPath)
    assertProtectedRemoteWorkspacePath(displayPath)
    const conn = await this.requireConnection()
    if (conn.usesSystemSshTransport()) {
      await systemSshDeleteFile(conn, this.rootPath, displayPath, opts?.signal)
      return { displayPath }
    }
    await this.withSftp(opts?.signal, async (sftp) => {
      const { resolvedTarget } = await assertSftpContainment(sftp, this.rootPath, targetPosix, true)
      const info = await sftpLstat(sftp, resolvedTarget)
      if (info.isSymbolicLink() || !info.isFile()) { throw new PathSandboxError(`Path "${rawPath}" is not a regular file.`) }
      await sftpUnlink(sftp, resolvedTarget)
    })
    return { displayPath }
  }

  private async assertDirContained(conn: SshConnection, targetPosix: string, displayPath: string, signal?: AbortSignal): Promise<void> {
    if (displayPath === '.') { return }
    if (conn.usesSystemSshTransport()) {
      await systemSshAssertDirContained(conn, this.rootPath, displayPath, signal)
      return
    }
    await this.withSftp(signal, (sftp) => assertSftpContainment(sftp, this.rootPath, targetPosix, true))
  }

  async listFiles(args: DirectBridgeListArgs, opts?: DirectBridgeReadOptions) {
    if (args.path) { assertNoRemoteControlChars(args.path) }
    const { targetPosix, displayPath } = args.path ? resolveRemotePosixPath(this.rootPath, args.path) : { targetPosix: this.rootPath, displayPath: '.' }
    if (displayPath !== '.' && isSensitiveWorkspaceSecretPath(displayPath)) {
      return { text: `No files found under ${displayPath}.`, isError: false }
    }
    const conn = await this.requireConnection()
    await this.assertDirContained(conn, targetPosix, displayPath, opts?.signal)
    const limit = Math.min(MAX_LIST_RESULTS, Math.max(1, args.maxResults ?? DEFAULT_LIST_RESULTS))
    const query = args.query?.trim().toLowerCase()
    const out = await execCommand(conn, buildRemoteListFilesScript(targetPosix), { timeoutMs: SSH_OP_TIMEOUT_MS, signal: opts?.signal })
    return formatRemoteListResult(out, displayPath, limit, query)
  }

  async grep(args: DirectBridgeGrepArgs, opts?: DirectBridgeReadOptions) {
    if (args.path) { assertNoRemoteControlChars(args.path) }
    const { targetPosix, displayPath } = args.path ? resolveRemotePosixPath(this.rootPath, args.path) : { targetPosix: this.rootPath, displayPath: '.' }
    if (displayPath !== '.' && isSensitiveWorkspaceSecretPath(displayPath)) {
      return { text: `No matches found for "${args.pattern}".`, isError: false }
    }
    const conn = await this.requireConnection()
    await this.assertDirContained(conn, targetPosix, displayPath, opts?.signal)
    const maxResults = Math.min(MAX_GREP_RESULTS, Math.max(1, args.maxResults ?? DEFAULT_GREP_RESULTS))
    let raw = ''
    try {
      raw = await execCommand(conn, buildRemoteGrepScript(targetPosix, args), { timeoutMs: SSH_OP_TIMEOUT_MS, signal: opts?.signal })
    } catch (err) {
      if (isSshCommandExitError(err) && err.exitCode === 1 && !err.stdout.trim()) {
        return { text: `No matches found for "${args.pattern}".`, isError: false }
      }
      throw err
    }
    return formatRemoteGrepResult(raw, displayPath, args.pattern, maxResults)
  }

  async runCommand(args: DirectBridgeRunCommandArgs): Promise<DirectShellResult> {
    if (args.cwd) { assertNoRemoteControlChars(args.cwd) }
    const { targetPosix, displayPath } = args.cwd ? resolveRemotePosixPath(this.rootPath, args.cwd) : { targetPosix: this.rootPath, displayPath: '.' }
    const conn = await this.requireConnection()
    await this.assertDirContained(conn, targetPosix, displayPath, args.signal)
    const timeoutMs = Math.max(500, Math.min(args.timeoutMs ?? 30_000, 300_000))
    const secrets = args.vaultSecrets ?? []
    const prepared = prepareRemoteRunCommand(targetPosix, args.command)
    if ('refused' in prepared) { return prepared.refused }
    const { cmd } = prepared
    let stderrAcc = ''
    try {
      const stdoutRaw = await execCommand(conn, cmd, {
        timeoutMs, signal: args.signal, onStderr: (chunk) => { stderrAcc += chunk }
      })
      return formatRemoteShellSuccess(stdoutRaw, stderrAcc, secrets)
    } catch (err) {
      return formatRemoteShellFailure(err, stderrAcc, timeoutMs, secrets)
    }
  }

  computeDiff(displayPath: string, oldName: string, oldStr: string, newStr: string) {
    return computeBridgeDiff(displayPath, oldName, oldStr, newStr)
  }
}
