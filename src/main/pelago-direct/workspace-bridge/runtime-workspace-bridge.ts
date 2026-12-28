// Managed OrcaRuntime RPC bridge (`files.*` + `workspace.exec`) for SSH orcad and WSL 2 orcad.
import { getAppEnvironment, hasAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import type { SearchResult } from '../../../shared/file-search/code-search-types'
import type { RuntimeFileListResult } from '../../../shared/file-listing/runtime-file-list'
import type { RuntimeFileReadChunkResult } from '../../../shared/file-content/runtime-file-read'
import { WORKSPACE_EXEC_METHOD_NAME, type WorkspaceExecResult } from '../../../shared/rpc-contract/workspaces/workspace-exec-params'
import { callRuntimeEnvironment } from '../../ipc/runtime-environments/requests/runtime-environment-transport-routing'
import { decodeDirectTextBuffer, MAX_DIRECT_READ_FILE_BYTES, MAX_DIRECT_WRITE_FILE_BYTES } from '../pelago-direct-file-io'
import { editRemoteHashlineFile } from '../pelago-direct-hashline-file-io'
import { scrubDirectToolText } from '../pelago-direct-output-sanitizer'
import { PathSandboxError } from '../pelago-direct-path-primitives'
import type { DirectShellResult } from '../pelago-direct-shell-runner'
import {
  applyTextEditReplacement,
  assertProtectedRemoteWorkspacePath,
  computeBridgeDiff,
  normalizeRuntimeWorkspaceRoot,
  resolveRuntimeWorkspacePath,
  type DirectBridgeGrepArgs,
  type DirectBridgeListArgs,
  type DirectBridgeReadOptions,
  type DirectBridgeRunCommandArgs,
  type DirectBridgeWriteOptions,
  type DirectWorkspaceBridge
} from './direct-workspace-bridge'

const RUNTIME_RPC_TIMEOUT_MS = 20_000
const RUNTIME_READ_CHUNK_BYTES = 256 * 1024
const DEFAULT_LIST_RESULTS = 200
const MAX_LIST_RESULTS = 1_000
const DEFAULT_GREP_RESULTS = 100
const MAX_GREP_RESULTS = 500
const MAX_GREP_LINE_CHARS = 1_000

type RuntimeStatResult = { size: number; isDirectory: boolean; mtime: number; ctime?: number }

export class RuntimeEnvironmentWorkspaceBridge implements DirectWorkspaceBridge {
  readonly kind = 'runtime' as const
  readonly rootPath: string
  private readonly worktreeSelector: string

  constructor(
    private readonly options: {
      environmentId: string
      workspaceId: string
      remoteRootPath: string
      userDataPath?: string
    }
  ) {
    this.rootPath = normalizeRuntimeWorkspaceRoot(options.remoteRootPath)
    this.worktreeSelector = options.workspaceId.startsWith('id:')
      ? options.workspaceId
      : `id:${options.workspaceId}`
  }

  private resolveUserDataPath(): string {
    if (this.options.userDataPath) { return this.options.userDataPath }
    if (hasAppEnvironment()) { return getAppEnvironment().getPath('userData') }
    throw new Error('RuntimeWorkspaceBridge requires userDataPath when AppEnvironment is absent.')
  }

  private async callRpc<T>(method: string, params: unknown, timeoutMs = RUNTIME_RPC_TIMEOUT_MS, signal?: AbortSignal): Promise<T> {
    const response = await callRuntimeEnvironment(
      this.resolveUserDataPath(),
      this.options.environmentId,
      method,
      params,
      timeoutMs,
      undefined,
      undefined,
      { signal, wake: true }
    )
    if (!response.ok) {
      throw new Error(response.error?.message || `Remote runtime RPC "${method}" failed.`)
    }
    return response.result as T
  }

  private async statRel(relativePath: string, signal?: AbortSignal): Promise<RuntimeStatResult | null> {
    try {
      return await this.callRpc<RuntimeStatResult>('files.stat', { worktree: this.worktreeSelector, relativePath }, RUNTIME_RPC_TIMEOUT_MS, signal)
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error)
      if (/ENOENT|no such file|not found/i.test(msg)) { return null }
      throw error
    }
  }

  async assertDirectoryExists(signal?: AbortSignal): Promise<void> {
    await this.callRpc<unknown>('files.readDir', { worktree: this.worktreeSelector, relativePath: '', limit: 1 }, RUNTIME_RPC_TIMEOUT_MS, signal)
  }

  async readBinaryFile(rawPath: string, opts?: DirectBridgeReadOptions) {
    const { targetPosix, displayPath } = resolveRuntimeWorkspacePath(this.rootPath, rawPath)
    if (displayPath === '.') { throw new PathSandboxError('Cannot read the workspace root directory as a file.') }
    const maxBytes = opts?.maxBytes ?? MAX_DIRECT_READ_FILE_BYTES
    const info = await this.statRel(displayPath, opts?.signal)
    if (!info) { throw new PathSandboxError(`File not found: "${displayPath}".`) }
    if (info.isDirectory) { throw new PathSandboxError(`Path "${rawPath}" is not a regular file.`) }
    if (info.size > maxBytes) { throw new Error(`File "${displayPath}" exceeds ${maxBytes} bytes limit (${info.size} bytes).`) }
    const chunks: Buffer[] = []
    let offset = 0
    while (offset < info.size || (info.size === 0 && offset === 0)) {
      opts?.signal?.throwIfAborted()
      const length = Math.min(RUNTIME_READ_CHUNK_BYTES, Math.max(1, maxBytes - offset + 1))
      const page = await this.callRpc<RuntimeFileReadChunkResult>(
        'files.readChunk',
        { worktree: this.worktreeSelector, relativePath: displayPath, offset, length },
        RUNTIME_RPC_TIMEOUT_MS,
        opts?.signal
      )
      const buf = Buffer.from(page.contentBase64, 'base64')
      if (offset + buf.byteLength > maxBytes) { throw new Error(`File "${displayPath}" exceeds ${maxBytes} bytes limit.`) }
      if (buf.byteLength > 0) {
        chunks.push(buf)
        offset += buf.byteLength
      }
      if (page.eof || buf.byteLength === 0) { break }
    }
    return { buffer: chunks.length === 1 ? chunks[0]! : Buffer.concat(chunks), displayPath, resolvedPath: targetPosix }
  }

  async readTextFile(rawPath: string, opts?: DirectBridgeReadOptions) {
    const { buffer, displayPath, resolvedPath } = await this.readBinaryFile(rawPath, opts)
    return { text: decodeDirectTextBuffer(buffer, resolvedPath, displayPath), rawBytes: buffer, displayPath, resolvedPath }
  }

  async writeTextFile(rawPath: string, content: string, opts?: DirectBridgeWriteOptions) {
    const byteLength = Buffer.byteLength(content, 'utf8')
    if (byteLength > MAX_DIRECT_WRITE_FILE_BYTES) {
      throw new Error(`write_file content exceeds ${MAX_DIRECT_WRITE_FILE_BYTES} bytes limit.`)
    }
    const { displayPath } = resolveRuntimeWorkspacePath(this.rootPath, rawPath)
    assertProtectedRemoteWorkspacePath(displayPath)
    const priorStat = await this.statRel(displayPath, opts?.signal)
    if (priorStat?.isDirectory) { throw new PathSandboxError(`Path "${rawPath}" is a directory, not a file.`) }
    let priorStatus: 'missing' | 'text' | 'opaque' = priorStat ? 'opaque' : 'missing'
    let priorText = ''
    if (priorStat && priorStat.size <= MAX_DIRECT_READ_FILE_BYTES) {
      try {
        priorText = (await this.readTextFile(rawPath, { signal: opts?.signal })).text
        priorStatus = 'text'
      } catch { priorStatus = 'opaque' }
    }
    opts?.signal?.throwIfAborted()
    await this.callRpc<unknown>('files.write', { worktree: this.worktreeSelector, relativePath: displayPath, content }, RUNTIME_RPC_TIMEOUT_MS, opts?.signal)
    const diff = priorStatus === 'opaque'
      ? undefined
      : this.computeDiff(displayPath, priorStatus === 'missing' ? '/dev/null' : `a/${displayPath}`, priorText, content)
    return { created: priorStatus === 'missing', displayPath, byteLength, ...(diff ? { diff } : {}) }
  }

  async editTextFile(rawPath: string, oldText: string, newText: string, replaceAll: boolean, opts?: DirectBridgeWriteOptions) {
    if (!oldText) { throw new Error('edit_file "old_text" must be non-empty.') }
    const { displayPath } = resolveRuntimeWorkspacePath(this.rootPath, rawPath)
    assertProtectedRemoteWorkspacePath(displayPath)
    const before = (await this.readTextFile(rawPath, { signal: opts?.signal })).text
    const replaced = applyTextEditReplacement(displayPath, before, oldText, newText, replaceAll)
    if ('errorText' in replaced) { return replaced }
    if (Buffer.byteLength(replaced.after, 'utf8') > MAX_DIRECT_WRITE_FILE_BYTES) {
      throw new Error(`edit_file result exceeds ${MAX_DIRECT_WRITE_FILE_BYTES} bytes limit.`)
    }
    opts?.signal?.throwIfAborted()
    await this.callRpc<unknown>('files.write', { worktree: this.worktreeSelector, relativePath: displayPath, content: replaced.after }, RUNTIME_RPC_TIMEOUT_MS, opts?.signal)
    const diff = this.computeDiff(displayPath, `a/${displayPath}`, before, replaced.after)
    return { replacements: replaced.count, after: replaced.after, displayPath, ...(diff ? { diff } : {}) }
  }

  async editHashlineFile(rawPath: string, rawEdits: readonly unknown[], opts?: DirectBridgeWriteOptions) {
    const { displayPath } = resolveRuntimeWorkspacePath(this.rootPath, rawPath)
    assertProtectedRemoteWorkspacePath(displayPath)
    return editRemoteHashlineFile({
      displayPath,
      rawEdits,
      signal: opts?.signal,
      read: () => this.readTextFile(rawPath, { signal: opts?.signal }),
      computeDiff: (dp, oldName, b, a) => this.computeDiff(dp, oldName, b, a),
      write: (content) =>
        this.callRpc<unknown>('files.write', { worktree: this.worktreeSelector, relativePath: displayPath, content }, RUNTIME_RPC_TIMEOUT_MS, opts?.signal).then(() => undefined)
    })
  }

  async deleteFile(rawPath: string, opts?: DirectBridgeWriteOptions) {
    const { displayPath } = resolveRuntimeWorkspacePath(this.rootPath, rawPath)
    assertProtectedRemoteWorkspacePath(displayPath)
    const info = await this.statRel(displayPath, opts?.signal)
    if (!info) { throw new PathSandboxError(`File not found: "${displayPath}".`) }
    if (info.isDirectory) { throw new PathSandboxError(`Path "${rawPath}" is not a regular file.`) }
    opts?.signal?.throwIfAborted()
    await this.callRpc<unknown>('files.delete', { worktree: this.worktreeSelector, relativePath: displayPath, recursive: false }, RUNTIME_RPC_TIMEOUT_MS, opts?.signal)
    return { displayPath }
  }

  async listFiles(args: DirectBridgeListArgs, opts?: DirectBridgeReadOptions) {
    const subDir = args.path ? resolveRuntimeWorkspacePath(this.rootPath, args.path).displayPath : '.'
    const prefix = subDir === '.' ? '' : `${subDir}/`
    const query = args.query?.trim().toLowerCase()
    const limit = Math.min(MAX_LIST_RESULTS, Math.max(1, args.maxResults ?? DEFAULT_LIST_RESULTS))
    const listed = await this.callRpc<RuntimeFileListResult>('files.list', { worktree: this.worktreeSelector }, RUNTIME_RPC_TIMEOUT_MS, opts?.signal)
    const all = listed.files
      .map((f) => f.relativePath.replaceAll('\\', '/'))
      .filter((rel) => (!prefix || rel.startsWith(prefix)) && (!query || rel.toLowerCase().includes(query)))
      .toSorted()
    const shown = all.slice(0, limit)
    if (shown.length === 0) {
      return { text: `No files found under ${subDir}. (Directory is currently empty; do not use run_shell ls/dir to re-check.)`, isError: false }
    }
    const extra = all.length > limit ? `\n… (${all.length - limit} more files omitted)` : ''
    return { text: `Files under ${subDir} (${shown.length}/${all.length}):\n${shown.join('\n')}${extra}`, isError: false }
  }

  async grep(args: DirectBridgeGrepArgs, opts?: DirectBridgeReadOptions) {
    const subDir = args.path ? resolveRuntimeWorkspacePath(this.rootPath, args.path).displayPath : '.'
    const prefix = subDir === '.' ? '' : `${subDir}/`
    const maxResults = Math.min(MAX_GREP_RESULTS, Math.max(1, args.maxResults ?? DEFAULT_GREP_RESULTS))
    const res = await this.callRpc<SearchResult>(
      'files.search',
      {
        worktree: this.worktreeSelector,
        query: args.pattern,
        caseSensitive: args.caseSensitive === true,
        useRegex: args.regex === true,
        ...(args.glob ? { includePattern: args.glob } : {}),
        maxResults
      },
      RUNTIME_RPC_TIMEOUT_MS,
      opts?.signal
    )
    const lines: string[] = []
    for (const file of res.files) {
      const rel = file.relativePath.replace(/^\.[\\/]/, '').replaceAll('\\', '/')
      if (prefix && !rel.startsWith(prefix)) { continue }
      for (const m of file.matches) {
        const content = m.lineContent.length > MAX_GREP_LINE_CHARS ? `${m.lineContent.slice(0, MAX_GREP_LINE_CHARS)}…` : m.lineContent
        lines.push(`${rel}:${m.line}:${m.column}: ${content}`)
      }
    }
    if (lines.length === 0) { return { text: `No matches found for "${args.pattern}".`, isError: false } }
    const tail = res.truncated ? `\n… (results truncated at ${maxResults} matches)` : ''
    return { text: `${lines.join('\n')}${tail}`, isError: false }
  }

  async runCommand(args: DirectBridgeRunCommandArgs): Promise<DirectShellResult> {
    const cwd = args.cwd ? resolveRuntimeWorkspacePath(this.rootPath, args.cwd).displayPath : undefined
    const timeoutMs = Math.max(500, Math.min(args.timeoutMs ?? 30_000, 300_000))
    const res = await this.callRpc<WorkspaceExecResult>(
      WORKSPACE_EXEC_METHOD_NAME,
      { worktree: this.worktreeSelector, command: args.command, ...(cwd && cwd !== '.' ? { cwd } : {}), timeoutMs },
      timeoutMs + 10_000,
      args.signal
    )
    const secrets = args.vaultSecrets ?? []
    return {
      exitCode: res.exitCode,
      signal: res.signal as NodeJS.Signals | null,
      timedOut: res.timedOut,
      outputTruncated: res.outputTruncated,
      stdout: scrubDirectToolText(res.stdout, secrets),
      stderr: scrubDirectToolText(res.stderr, secrets),
      combinedText: scrubDirectToolText(res.combinedText, secrets),
      isError: res.isError
    }
  }

  computeDiff(displayPath: string, oldName: string, oldStr: string, newStr: string) {
    return computeBridgeDiff(displayPath, oldName, oldStr, newStr)
  }
}
