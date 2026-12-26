// Local filesystem & sandboxed shell implementation of DirectWorkspaceBridge (zero regression).
import { stat, unlink } from 'node:fs/promises'
import type { AgentSessionRecord } from '../../../shared/agent-session/lifecycle/agent-session-record'
import { parseExecutionHostId } from '../../../shared/execution-host/execution-host'
import { parseWslUncPath } from '../../../shared/file-access/wsl-paths'
import { writeFileDurable } from '../../filesystem/durable-file-write'
import { runWslProcess } from '../../wsl/execution/wsl-runner'
import {
  assertLocalWriteTargetIsRegularFile,
  openLocalRegularFile,
  readLocalFileBounded
} from '../../filesystem/local-file-io/local-regular-file-read'
import { windowsFsPath } from '../../wsl/filesystem/wsl-unc-drive-fs-path'
import {
  buildBoundedDirectDiff,
  buildDirectTmpWritePath,
  hasUtf8Bom,
  MAX_DIRECT_READ_FILE_BYTES,
  MAX_DIRECT_WRITE_FILE_BYTES,
  preserveUtf8Bom,
  readDirectPriorForWrite,
  readDirectRegularTextFileWithBytes,
  verifyDirectTargetBeforeMutate
} from '../pelago-direct-file-io'
import { editLocalHashlineFile } from '../pelago-direct-hashline-file-io'
import {
  ensureSandboxedParentDir,
  resolveSandboxedDeletePath,
  resolveSandboxedDirPath,
  resolveSandboxedReadPath,
  resolveSandboxedWritePath
} from '../pelago-direct-path-sandbox'
import { scrubDirectToolText } from '../pelago-direct-output-sanitizer'
import { applyPostScrubRtkFilterAndRecord } from '../pelago-direct-rtk-output-filter'
import { execDirectGrep, execDirectListFiles } from '../pelago-direct-search-tools'
import {
  DIRECT_SHELL_DEFAULT_TIMEOUT_MS,
  DIRECT_SHELL_MAX_TIMEOUT_MS,
  runDirectSandboxedShell
} from '../pelago-direct-shell-runner'
import {
  applyTextEditReplacement,
  type DirectBridgeGrepArgs,
  type DirectBridgeListArgs,
  type DirectBridgeReadOptions,
  type DirectBridgeRunCommandArgs,
  type DirectBridgeWriteOptions,
  type DirectWorkspaceBridge
} from './direct-workspace-bridge'
import { RuntimeEnvironmentWorkspaceBridge } from './runtime-workspace-bridge'
import { SshFallbackWorkspaceBridge } from './ssh-workspace-bridge'

export class LocalWorkspaceBridge implements DirectWorkspaceBridge {
  readonly kind = 'local' as const

  constructor(readonly rootPath: string) {}

  async assertDirectoryExists(): Promise<void> {
    const info = await stat(windowsFsPath(this.rootPath))
    if (!info.isDirectory()) { throw new Error(`Workspace path is not a directory: ${this.rootPath}`) }
  }

  async readTextFile(rawPath: string, opts?: DirectBridgeReadOptions) {
    const { targetPath, displayPath } = await resolveSandboxedReadPath(this.rootPath, rawPath, {
      readonlyAllowedDirs: opts?.readonlyAllowedDirs,
      readonlyAllowedFiles: opts?.readonlyAllowedFiles,
      writableAllowedDirs: opts?.writableAllowedDirs
    })
    const { text, rawBytes } = await readDirectRegularTextFileWithBytes(
      targetPath,
      displayPath,
      opts?.maxBytes ?? MAX_DIRECT_READ_FILE_BYTES
    )
    return { text, rawBytes, displayPath, resolvedPath: targetPath }
  }

  async readBinaryFile(rawPath: string, opts?: DirectBridgeReadOptions) {
    const { targetPath, displayPath } = await resolveSandboxedReadPath(this.rootPath, rawPath, {
      readonlyAllowedDirs: opts?.readonlyAllowedDirs,
      readonlyAllowedFiles: opts?.readonlyAllowedFiles,
      writableAllowedDirs: opts?.writableAllowedDirs
    })
    const { handle, stats } = await openLocalRegularFile(targetPath)
    try {
      const buffer = await readLocalFileBounded(
        handle,
        opts?.maxBytes ?? MAX_DIRECT_READ_FILE_BYTES,
        stats.size
      )
      return { buffer, displayPath, resolvedPath: targetPath }
    } finally {
      await handle.close()
    }
  }

  async writeTextFile(rawPath: string, content: string, opts?: DirectBridgeWriteOptions) {
    const byteLen = Buffer.byteLength(content, 'utf8')
    if (byteLen > MAX_DIRECT_WRITE_FILE_BYTES) {
      throw new Error(`write_file content exceeds ${MAX_DIRECT_WRITE_FILE_BYTES} bytes limit.`)
    }
    const { realRoot, targetPath, displayPath } = await resolveSandboxedWritePath(
      this.rootPath,
      rawPath,
      opts?.writableAllowedDirs?.length ? { writableAllowedDirs: opts.writableAllowedDirs } : undefined
    )
    const fsTarget = windowsFsPath(targetPath)
    await ensureSandboxedParentDir(realRoot, fsTarget)
    await assertLocalWriteTargetIsRegularFile(fsTarget)
    const prior = await readDirectPriorForWrite(fsTarget, displayPath)
    opts?.signal?.throwIfAborted()
    await verifyDirectTargetBeforeMutate(realRoot, fsTarget)
    await writeFileDurable(buildDirectTmpWritePath(fsTarget), fsTarget, content)
    const diff =
      prior.status === 'opaque'
        ? undefined
        : buildBoundedDirectDiff(
            displayPath,
            prior.status === 'missing' ? '/dev/null' : `a/${displayPath}`,
            prior.status === 'text' ? prior.text : '',
            content
          )
    return {
      created: prior.status === 'missing',
      displayPath,
      byteLength: byteLen,
      ...(diff ? { diff } : {})
    }
  }

  async editTextFile(
    rawPath: string,
    oldText: string,
    newText: string,
    replaceAll: boolean,
    opts?: DirectBridgeWriteOptions
  ) {
    if (!oldText) { throw new Error('edit_file "old_text" must be non-empty.') }
    const { realRoot, targetPath, displayPath } = await resolveSandboxedWritePath(
      this.rootPath,
      rawPath,
      opts?.writableAllowedDirs?.length ? { writableAllowedDirs: opts.writableAllowedDirs } : undefined
    )
    const fsTarget = windowsFsPath(targetPath)
    const { text: before, rawBytes } = await readDirectRegularTextFileWithBytes(fsTarget, displayPath)
    const replaced = applyTextEditReplacement(displayPath, before, oldText, newText, replaceAll)
    if ('errorText' in replaced) { return replaced }
    const finalContent = preserveUtf8Bom(replaced.after, hasUtf8Bom(rawBytes))
    if (Buffer.byteLength(finalContent, 'utf8') > MAX_DIRECT_WRITE_FILE_BYTES) {
      throw new Error(`edit_file result exceeds ${MAX_DIRECT_WRITE_FILE_BYTES} bytes limit.`)
    }
    opts?.signal?.throwIfAborted()
    await assertLocalWriteTargetIsRegularFile(fsTarget)
    await verifyDirectTargetBeforeMutate(realRoot, fsTarget)
    await writeFileDurable(buildDirectTmpWritePath(fsTarget), fsTarget, finalContent)
    const diff = buildBoundedDirectDiff(displayPath, `a/${displayPath}`, before, replaced.after)
    return { replacements: replaced.count, displayPath, ...(diff ? { diff } : {}) }
  }

  editHashlineFile(rawPath: string, rawEdits: readonly unknown[], opts?: DirectBridgeWriteOptions) {
    return editLocalHashlineFile(this.rootPath, rawPath, rawEdits, opts)
  }

  async deleteFile(rawPath: string, opts?: DirectBridgeWriteOptions) {
    const { realRoot, targetPath, displayPath } = await resolveSandboxedDeletePath(
      this.rootPath,
      rawPath,
      opts?.writableAllowedDirs?.length ? { writableAllowedDirs: opts.writableAllowedDirs } : undefined
    )
    const fsTarget = windowsFsPath(targetPath)
    opts?.signal?.throwIfAborted()
    await verifyDirectTargetBeforeMutate(realRoot, fsTarget)
    await unlink(fsTarget)
    return { displayPath }
  }

  listFiles(args: DirectBridgeListArgs, opts?: DirectBridgeReadOptions) {
    return execDirectListFiles(
      {
        ...(args.path !== undefined ? { path: args.path } : {}),
        ...(args.query !== undefined ? { query: args.query } : {}),
        ...(args.maxResults !== undefined ? { max_results: args.maxResults } : {})
      },
      {
        launchDirectory: this.rootPath,
        readonlyAllowedDirs: opts?.readonlyAllowedDirs,
        writableAllowedDirs: opts?.writableAllowedDirs,
        signal: opts?.signal,
        forceLocal: true
      }
    )
  }

  grep(args: DirectBridgeGrepArgs, opts?: DirectBridgeReadOptions) {
    return execDirectGrep(
      {
        pattern: args.pattern,
        ...(args.path !== undefined ? { path: args.path } : {}),
        ...(args.glob !== undefined ? { glob: args.glob } : {}),
        ...(args.caseSensitive !== undefined ? { case_sensitive: args.caseSensitive } : {}),
        ...(args.regex !== undefined ? { regex: args.regex } : {}),
        ...(args.maxResults !== undefined ? { max_results: args.maxResults } : {})
      },
      {
        launchDirectory: this.rootPath,
        readonlyAllowedDirs: opts?.readonlyAllowedDirs,
        writableAllowedDirs: opts?.writableAllowedDirs,
        signal: opts?.signal,
        forceLocal: true
      }
    )
  }

  async runCommand(args: DirectBridgeRunCommandArgs) {
    const wslTarget = process.platform === 'win32' ? parseWslUncPath(this.rootPath) : null
    if (wslTarget) {
      const { dirPath } = await resolveSandboxedDirPath(this.rootPath, args.cwd)
      const guestDir = parseWslUncPath(dirPath) ?? wslTarget
      const rawTimeout = args.timeoutMs ?? DIRECT_SHELL_DEFAULT_TIMEOUT_MS
      const timeoutMs = Math.max(
        500,
        Math.min(Number.isFinite(rawTimeout) ? Math.floor(rawTimeout) : DIRECT_SHELL_DEFAULT_TIMEOUT_MS, DIRECT_SHELL_MAX_TIMEOUT_MS)
      )
      const res = await runWslProcess({
        distro: guestDir.distro,
        loginPath: 'preferred',
        cwd: guestDir.linuxPath,
        script: args.command,
        timeoutMs,
        maxOutputBytes: 512 * 1024,
        signal: args.signal
      })
      const secrets = args.vaultSecrets ?? []
      const scrubbedStdout = scrubDirectToolText(res.stdout, secrets)
      const scrubbedStderr = scrubDirectToolText(res.stderr, secrets)
      // Tension B invariant: post-policy & post-DLP RTK compression + FinOps recording on WSL branch too.
      const filtered = applyPostScrubRtkFilterAndRecord({
        originalCommand: args.command,
        scrubbedStdout,
        scrubbedStderr,
        enabled: args.rtkOutputCompression === true,
        ledger: args.rtkFinopsLedger,
        sessionId: args.sessionId,
        botId: args.botId
      })
      const stdout = filtered.stdout
      const stderr = filtered.stderr
      const sections: string[] = []
      if (res.timedOut) { sections.push(`[Timed out after ${timeoutMs}ms]`) }
      if (stdout.trim()) { sections.push(stdout.trimEnd()) }
      if (stderr.trim()) { sections.push(`[stderr]\n${stderr.trimEnd()}`) }
      if (res.outputTruncated) { sections.push('[Note: process output exceeded capture limit; tail shown.]') }
      if (filtered.footerLine) { sections.push(filtered.footerLine) }
      sections.push(`exit_code=${res.code === null ? 'null' : String(res.code)}`)
      return {
        exitCode: res.code,
        signal: null,
        timedOut: res.timedOut,
        outputTruncated: Boolean(res.outputTruncated),
        stdout,
        stderr,
        combinedText: sections.join('\n'),
        isError: res.timedOut || res.code !== 0 || Boolean(args.signal?.aborted),
        ...(filtered.metrics.applied ? { rtkCompression: filtered.metrics } : {})
      }
    }
    return runDirectSandboxedShell({
      launchDirectory: this.rootPath,
      sessionId: args.sessionId,
      spawnToken: args.spawnToken,
      botToolsToken: args.botToolsToken,
      stripAmbientOrcaAuth: args.stripAmbientOrcaAuth,
      command: args.command,
      cwd: args.cwd,
      timeoutMs: args.timeoutMs,
      signal: args.signal,
      baseEnv: args.baseEnv,
      vaultSecrets: args.vaultSecrets,
      rtkOutputCompression: args.rtkOutputCompression,
      rtkFinopsLedger: args.rtkFinopsLedger,
      botId: args.botId
    })
  }

  computeDiff(displayPath: string, oldName: string, oldStr: string, newStr: string) {
    return buildBoundedDirectDiff(displayPath, oldName, oldStr, newStr)
  }
}

export function createDirectWorkspaceBridgeForRecord(
  record: Pick<AgentSessionRecord, 'location' | 'workspaceTarget'> | null | undefined,
  launchDirectory: string
): DirectWorkspaceBridge {
  const wt = record?.workspaceTarget
  if (wt) {
    const parsed = parseExecutionHostId(wt.executionHostId)
    if (parsed?.kind === 'runtime') {
      return new RuntimeEnvironmentWorkspaceBridge({
        environmentId: wt.runtimeEnvironmentId ?? parsed.environmentId,
        workspaceId: wt.workspaceId,
        remoteRootPath: wt.remoteRootPath || launchDirectory
      })
    }
    if (parsed?.kind === 'ssh') {
      return new SshFallbackWorkspaceBridge({
        targetId: wt.sshTargetId ?? parsed.targetId,
        remoteRootPath: wt.remoteRootPath || launchDirectory
      })
    }
    return new LocalWorkspaceBridge(wt.remoteRootPath || launchDirectory)
  }
  const locHost = record ? parseExecutionHostId(record.location.executionHostId) : null
  if (locHost?.kind === 'runtime') {
    return new RuntimeEnvironmentWorkspaceBridge({
      environmentId: locHost.environmentId,
      workspaceId: record!.location.workspaceId,
      remoteRootPath: launchDirectory
    })
  }
  if (locHost?.kind === 'ssh') {
    return new SshFallbackWorkspaceBridge({
      targetId: locHost.targetId,
      remoteRootPath: launchDirectory
    })
  }
  return new LocalWorkspaceBridge(launchDirectory)
}
