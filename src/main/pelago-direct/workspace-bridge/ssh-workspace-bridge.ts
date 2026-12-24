// Unserved plain SSH workspace bridge using `ssh2` SFTP + quoted POSIX `execCommand`.
import { posix } from 'node:path'
import type { SFTPWrapper, Stats } from 'ssh2'
import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import type { SshConnection } from '../../ssh/connection/ssh-connection'
import { writeStringViaSftp } from '../../ssh/file-transfer/sftp/sftp-upload'
import { execCommand, isSshCommandExitError, isSshExecTimeout } from '../../ssh/remote-exec/remote-exec-command'
import { connectRegisteredSshTarget, getSshConnectionManager } from '../../ssh/targets/ssh-target-registry'
import { decodeDirectTextBuffer, MAX_DIRECT_READ_FILE_BYTES, MAX_DIRECT_WRITE_FILE_BYTES } from '../pelago-direct-file-io'
import { scrubDirectToolText } from '../pelago-direct-output-sanitizer'
import { PathSandboxError } from '../pelago-direct-path-primitives'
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

const SSH_OP_TIMEOUT_MS = 20_000
const MAX_LIST_RESULTS = 1_000
const DEFAULT_LIST_RESULTS = 200
const MAX_GREP_RESULTS = 500
const DEFAULT_GREP_RESULTS = 100
const MAX_GREP_LINE_CHARS = 1_000

const sftpRealpath = (sftp: SFTPWrapper, p: string): Promise<string> =>
  new Promise((res, rej) => sftp.realpath(p, (e, out) => (e ? rej(e) : res(out))))
const sftpLstat = (sftp: SFTPWrapper, p: string): Promise<Stats> =>
  new Promise((res, rej) => sftp.lstat(p, (e, st) => (e ? rej(e) : res(st))))
const sftpMkdir = (sftp: SFTPWrapper, p: string): Promise<void> =>
  new Promise((res, rej) => sftp.mkdir(p, (e) => (e ? rej(e) : res())))
const sftpUnlink = (sftp: SFTPWrapper, p: string): Promise<void> =>
  new Promise((res, rej) => sftp.unlink(p, (e) => (e ? rej(e) : res())))

function readSftpStreamBounded(sftp: SFTPWrapper, path: string, maxBytes: number, signal?: AbortSignal): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let total = 0
    let done = false
    const rs = sftp.createReadStream(path)
    const finish = (err?: unknown) => {
      if (done) { return }
      done = true
      signal?.removeEventListener('abort', onAbort)
      if (err) { rs.destroy(); reject(err) } else { resolve(Buffer.concat(chunks, total)) }
    }
    const onAbort = () => finish(signal?.reason ?? new Error('SFTP read aborted.'))
    if (signal?.aborted) { onAbort(); return }
    signal?.addEventListener('abort', onAbort, { once: true })
    rs.on('data', (chunk: Buffer) => {
      total += chunk.byteLength
      if (total > maxBytes) { finish(new Error(`File exceeds ${maxBytes} bytes limit.`)); return }
      chunks.push(chunk)
    })
    rs.once('error', (err) => finish(err))
    rs.once('end', () => finish())
  })
}

async function assertSftpContainment(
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
    if (relFromRoot === '' || (relFromRoot !== '..' && !relFromRoot.startsWith('../') && !posix.isAbsolute(relFromRoot))) {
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
    if (!info) { break }
    if (info.isSymbolicLink()) {
      throw new PathSandboxError(`Refusing operation through symbolic link "${posix.relative(realRoot, cur)}".`)
    }
    if (i < segs.length - 1 && !info.isDirectory()) {
      throw new PathSandboxError(`Path segment "${posix.relative(realRoot, cur)}" is not a directory.`)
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
    const { targetPosix, displayPath } = resolveRemotePosixPath(this.rootPath, rawPath)
    if (displayPath === '.') { throw new PathSandboxError('Cannot read the workspace root directory as a file.') }
    const maxBytes = opts?.maxBytes ?? MAX_DIRECT_READ_FILE_BYTES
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
    const byteLength = Buffer.byteLength(content, 'utf8')
    if (byteLength > MAX_DIRECT_WRITE_FILE_BYTES) { throw new Error(`write_file content exceeds ${MAX_DIRECT_WRITE_FILE_BYTES} bytes limit.`) }
    const { targetPosix, displayPath } = resolveRemotePosixPath(this.rootPath, rawPath)
    assertProtectedRemoteWorkspacePath(displayPath)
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
    if (!oldText) { throw new Error('edit_file "old_text" must be non-empty.') }
    const { targetPosix, displayPath } = resolveRemotePosixPath(this.rootPath, rawPath)
    assertProtectedRemoteWorkspacePath(displayPath)
    const before = (await this.readTextFile(rawPath, { signal: opts?.signal })).text
    const replaced = applyTextEditReplacement(displayPath, before, oldText, newText, replaceAll)
    if ('errorText' in replaced) { return replaced }
    if (Buffer.byteLength(replaced.after, 'utf8') > MAX_DIRECT_WRITE_FILE_BYTES) {
      throw new Error(`edit_file result exceeds ${MAX_DIRECT_WRITE_FILE_BYTES} bytes limit.`)
    }
    await this.withSftp(opts?.signal, async (sftp) => {
      const { resolvedTarget } = await assertSftpContainment(sftp, this.rootPath, targetPosix, true)
      await writeStringViaSftp(sftp, resolvedTarget, replaced.after)
    })
    const diff = this.computeDiff(displayPath, `a/${displayPath}`, before, replaced.after)
    return { replacements: replaced.count, displayPath, ...(diff ? { diff } : {}) }
  }

  async deleteFile(rawPath: string, opts?: DirectBridgeWriteOptions) {
    const { targetPosix, displayPath } = resolveRemotePosixPath(this.rootPath, rawPath)
    assertProtectedRemoteWorkspacePath(displayPath)
    await this.withSftp(opts?.signal, async (sftp) => {
      const { resolvedTarget } = await assertSftpContainment(sftp, this.rootPath, targetPosix, true)
      const info = await sftpLstat(sftp, resolvedTarget)
      if (info.isSymbolicLink() || !info.isFile()) { throw new PathSandboxError(`Path "${rawPath}" is not a regular file.`) }
      await sftpUnlink(sftp, resolvedTarget)
    })
    return { displayPath }
  }

  async listFiles(args: DirectBridgeListArgs, opts?: DirectBridgeReadOptions) {
    const { targetPosix, displayPath } = args.path ? resolveRemotePosixPath(this.rootPath, args.path) : { targetPosix: this.rootPath, displayPath: '.' }
    const conn = await this.requireConnection()
    if (!conn.usesSystemSshTransport() && args.path) {
      await this.withSftp(opts?.signal, (sftp) => assertSftpContainment(sftp, this.rootPath, targetPosix, true))
    }
    const limit = Math.min(MAX_LIST_RESULTS, Math.max(1, args.maxResults ?? DEFAULT_LIST_RESULTS))
    const query = args.query?.trim().toLowerCase()
    const script =
      `cd ${quotePosixShell(targetPosix)} && ` +
      `(command -v rg >/dev/null 2>&1 && rg --no-config --files --hidden --glob '!.git' --color=never --no-follow . || find . -maxdepth 8 -type f -not -path '*/.git/*' -not -name '.git')`
    const out = await execCommand(conn, script, { timeoutMs: SSH_OP_TIMEOUT_MS, signal: opts?.signal })
    const prefix = displayPath === '.' ? '' : `${displayPath}/`
    const all = out.split(/\r?\n/).map((l) => l.trim().replace(/^\.\//, '')).filter(Boolean).map((l) => `${prefix}${l}`).filter((l) => !query || l.toLowerCase().includes(query)).toSorted()
    const shown = all.slice(0, limit)
    if (shown.length === 0) { return { text: `No files found under ${displayPath}.`, isError: false } }
    const extra = all.length > limit ? `\n… (${all.length - limit} more files omitted)` : ''
    return { text: `Files under ${displayPath} (${shown.length}/${all.length}):\n${shown.join('\n')}${extra}`, isError: false }
  }

  async grep(args: DirectBridgeGrepArgs, opts?: DirectBridgeReadOptions) {
    const { targetPosix, displayPath } = args.path ? resolveRemotePosixPath(this.rootPath, args.path) : { targetPosix: this.rootPath, displayPath: '.' }
    const conn = await this.requireConnection()
    if (!conn.usesSystemSshTransport() && args.path) {
      await this.withSftp(opts?.signal, (sftp) => assertSftpContainment(sftp, this.rootPath, targetPosix, true))
    }
    const maxResults = Math.min(MAX_GREP_RESULTS, Math.max(1, args.maxResults ?? DEFAULT_GREP_RESULTS))
    const rgFlags = ['--no-config', '--line-number', '--column', '--no-heading', '--color=never', ...(args.caseSensitive ? [] : ['--ignore-case']), ...(args.regex ? [] : ['--fixed-strings']), ...(args.glob ? ['--glob', args.glob] : [])]
    const grepFlags = ['-rnI', ...(args.caseSensitive ? [] : ['-i']), ...(args.regex ? ['-E'] : ['-F'])]
    const script =
      `cd ${quotePosixShell(targetPosix)} && ` +
      `(if command -v rg >/dev/null 2>&1; then rg ${rgFlags.map(quotePosixShell).join(' ')} -- ${quotePosixShell(args.pattern)} .; else grep ${grepFlags.map(quotePosixShell).join(' ')} --exclude-dir=.git -- ${quotePosixShell(args.pattern)} .; fi)`
    let raw = ''
    try {
      raw = await execCommand(conn, script, { timeoutMs: SSH_OP_TIMEOUT_MS, signal: opts?.signal })
    } catch (err) {
      if (isSshCommandExitError(err) && err.exitCode === 1 && !err.stdout.trim()) {
        return { text: `No matches found for "${args.pattern}".`, isError: false }
      }
      throw err
    }
    const prefix = displayPath === '.' ? '' : `${displayPath}/`
    const lines = raw.split(/\r?\n/).filter(Boolean).slice(0, maxResults).map((l) => `${prefix}${l.replace(/^\.\//, '')}`.slice(0, MAX_GREP_LINE_CHARS))
    if (lines.length === 0) { return { text: `No matches found for "${args.pattern}".`, isError: false } }
    return { text: lines.join('\n'), isError: false }
  }

  async runCommand(args: DirectBridgeRunCommandArgs): Promise<DirectShellResult> {
    const { targetPosix } = args.cwd ? resolveRemotePosixPath(this.rootPath, args.cwd) : { targetPosix: this.rootPath }
    const conn = await this.requireConnection()
    if (!conn.usesSystemSshTransport() && args.cwd) {
      await this.withSftp(args.signal, (sftp) => assertSftpContainment(sftp, this.rootPath, targetPosix, true))
    }
    const timeoutMs = Math.max(500, Math.min(args.timeoutMs ?? 30_000, 300_000))
    const secrets = args.vaultSecrets ?? []
    const unsetVars = 'API_KEY ANTHROPIC_API_KEY OPENAI_API_KEY GEMINI_API_KEY GOOGLE_API_KEY DEEPSEEK_API_KEY OPENROUTER_API_KEY ORCA_BOT_TOOLS_TOKEN ORCA_MCP_TOKEN ORCA_MODEL_FABRIC_TOKEN PELAGO_MODEL_FABRIC_TOKEN ORCA_PAIRING_CODE ORCA_REMOTE_PAIRING ORCA_USER_DATA_PATH'
    const stripDyn = 'for _k in $(env | awk -F= \'/^(API_KEY|.*_API_KEY|.*_AUTH_TOKEN|.*_SECRET|.*_SECRET_KEY|OPENAI_.*|ANTHROPIC_.*|GEMINI_.*|DEEPSEEK_API_KEY|OPENROUTER_API_KEY|PELAGO_.*|ORCA_.*)=/{print $1}\'); do unset "$_k" 2>/dev/null || true; done'
    const cmd = `cd ${quotePosixShell(targetPosix)} && unset ${unsetVars} 2>/dev/null || true; ${stripDyn}; /bin/sh -c ${quotePosixShell(args.command)}`
    let stderrAcc = ''
    try {
      const stdoutRaw = await execCommand(conn, cmd, { timeoutMs, signal: args.signal, onStderr: (chunk) => { stderrAcc += chunk } })
      const stdout = scrubDirectToolText(stdoutRaw, secrets)
      const stderr = scrubDirectToolText(stderrAcc, secrets)
      const parts = [...(stdout.trim() ? [stdout.trimEnd()] : []), ...(stderr.trim() ? [`[stderr]\n${stderr.trimEnd()}`] : []), 'exit_code=0']
      return { exitCode: 0, signal: null, timedOut: false, outputTruncated: false, stdout, stderr, combinedText: parts.join('\n'), isError: false }
    } catch (err) {
      const timedOut = isSshExecTimeout(err)
      const exitCode = isSshCommandExitError(err) ? err.exitCode : null
      const stdout = scrubDirectToolText(isSshCommandExitError(err) ? err.stdout : '', secrets)
      const errMsg = scrubDirectToolText(stderrAcc || (err instanceof Error ? err.message : String(err)), secrets)
      const parts = [...(timedOut ? [`[Timed out after ${timeoutMs}ms]`] : []), ...(stdout.trim() ? [stdout.trimEnd()] : []), ...(errMsg.trim() ? [`[stderr]\n${errMsg.trimEnd()}`] : []), `exit_code=${exitCode === null ? 'null' : String(exitCode)}`]
      return { exitCode, signal: null, timedOut, outputTruncated: false, stdout, stderr: errMsg, combinedText: parts.join('\n'), isError: true }
    }
  }

  computeDiff(displayPath: string, oldName: string, oldStr: string, newStr: string) {
    return computeBridgeDiff(displayPath, oldName, oldStr, newStr)
  }
}
