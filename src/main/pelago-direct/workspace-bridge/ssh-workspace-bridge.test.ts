import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Readable } from 'node:stream'

const mockExecCommand = vi.hoisted(() => vi.fn())
const mockGetConnection = vi.hoisted(() => vi.fn())
const mockConnectTarget = vi.hoisted(() => vi.fn())

vi.mock('../../ssh/remote-exec/remote-exec-command', () => {
  class FakeExitError extends Error {
    readonly exitCode: number
    readonly stdout: string
    constructor(message: string, exitCode: number, stdout = '') {
      super(message)
      this.exitCode = exitCode
      this.stdout = stdout
    }
  }
  return {
    execCommand: mockExecCommand,
    isSshCommandExitError: (err: unknown) => err instanceof FakeExitError,
    isSshExecTimeout: () => false,
    __FakeExitError: FakeExitError
  }
})

vi.mock('../../ssh/targets/ssh-target-registry', () => ({
  getSshConnectionManager: () => ({ getConnection: mockGetConnection }),
  connectRegisteredSshTarget: mockConnectTarget
}))

import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import * as remoteExec from '../../ssh/remote-exec/remote-exec-command'
import { PathSandboxError } from '../pelago-direct-path-primitives'
import { buildRemoteGrepScript } from './ssh-workspace-bridge-shell'
import { SshFallbackWorkspaceBridge } from './ssh-workspace-bridge'

async function readStreamToString(stream?: Readable): Promise<string> {
  if (!stream) {
    return ''
  }
  const chunks: Buffer[] = []
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)))
  }
  return Buffer.concat(chunks).toString('utf8')
}

describe('SshFallbackWorkspaceBridge system-ssh fallback (R1-27)', () => {
  const systemSshConn = {
    getState: () => ({ status: 'connected' }),
    usesSystemSshTransport: () => true
  }

  beforeEach(() => {
    vi.clearAllMocks()
    mockGetConnection.mockReturnValue(systemSshConn)
  })

  it('reads chunked files > 512 KiB and handles special-character filenames via system-ssh', async () => {
    const payload = Buffer.alloc(600 * 1024, 0x61)
    let callIdx = 0
    mockExecCommand.mockImplementation(async (_conn: unknown, cmd: string) => {
      expect(cmd).toContain(quotePosixShell("src/file's (1).txt"))
      const start = callIdx === 0 ? 0 : 512 * 1024
      const slice = payload.subarray(start, Math.min(payload.byteLength, start + 512 * 1024))
      callIdx += 1
      return `SIZE:${payload.byteLength}\n${slice.toString('base64')}`
    })

    const bridge = new SshFallbackWorkspaceBridge({ targetId: 'jump-box', remoteRootPath: '/srv/app' })
    const result = await bridge.readBinaryFile("src/file's (1).txt")
    expect(callIdx).toBe(2)
    expect(result.buffer.byteLength).toBe(600 * 1024)
    expect(result.buffer.equals(payload)).toBe(true)
  })

  it('writes, edits, and deletes files over system-ssh via stdin base64 without shell expansion', async () => {
    const FakeExitError = (remoteExec as unknown as { __FakeExitError: new (m: string, c: number) => Error })
      .__FakeExitError
    let storedText = ''

    mockExecCommand.mockImplementation(async (_conn: unknown, cmd: string, opts?: { stdin?: Readable }) => {
      if (opts?.stdin) {
        const b64 = await readStreamToString(opts.stdin)
        const existed = storedText.length > 0
        storedText = Buffer.from(b64, 'base64').toString('utf8')
        return existed ? 'UPDATED' : 'CREATED'
      }
      if (cmd.includes('os.unlink')) {
        storedText = ''
        return ''
      }
      if (!storedText) {
        throw new FakeExitError('PELAGO_ERR_NOT_FOUND', 44)
      }
      const buf = Buffer.from(storedText, 'utf8')
      return `SIZE:${buf.byteLength}\n${buf.toString('base64')}`
    })

    const bridge = new SshFallbackWorkspaceBridge({ targetId: 'jump-box', remoteRootPath: '/srv/app' })
    const written = await bridge.writeTextFile('notes/$HOME.txt', 'hello $(whoami)\nline 2\n')
    expect(written.created).toBe(true)
    expect(storedText).toBe('hello $(whoami)\nline 2\n')

    const edited = await bridge.editTextFile('notes/$HOME.txt', 'line 2', 'line two', false)
    expect('replacements' in edited && edited.replacements).toBe(1)
    expect(storedText).toBe('hello $(whoami)\nline two\n')

    const deleted = await bridge.deleteFile('notes/$HOME.txt')
    expect(deleted.displayPath).toBe('notes/$HOME.txt')
    expect(storedText).toBe('')
  })

  it('rejects path traversal, symlinks, oversize files, and missing remote tools clearly', async () => {
    const FakeExitError = (remoteExec as unknown as { __FakeExitError: new (m: string, c: number) => Error })
      .__FakeExitError
    const bridge = new SshFallbackWorkspaceBridge({ targetId: 'jump-box', remoteRootPath: '/srv/app' })

    await expect(bridge.readBinaryFile('../etc/passwd')).rejects.toBeInstanceOf(PathSandboxError)

    mockExecCommand.mockRejectedValueOnce(new FakeExitError('PELAGO_ERR_SYMLINK', 41))
    await expect(bridge.readBinaryFile('link.txt')).rejects.toBeInstanceOf(PathSandboxError)

    mockExecCommand.mockRejectedValueOnce(new FakeExitError('PELAGO_ERR_SIZE_LIMIT', 46))
    await expect(bridge.readBinaryFile('huge.bin', { maxBytes: 1024 })).rejects.toThrow(/exceeds 1024 bytes/i)

    mockExecCommand.mockRejectedValueOnce(new FakeExitError('PELAGO_ERR_NO_REMOTE_TOOL', 49))
    await expect(bridge.readBinaryFile('a.txt')).rejects.toThrow(/lacks python3, node, and base64/i)
  })

  it('[R2-02] blocks sensitive credential reads, filters listFiles/grep, and rewrites read-only git runCommand safely', async () => {
    const bridge = new SshFallbackWorkspaceBridge({ targetId: 'jump-box', remoteRootPath: '/srv/app' })

    for (const secret of ['.env', 'services/api/.ENV', '.git/refs/../config', '.git/FETCH_HEAD']) {
      await expect(bridge.readBinaryFile(secret)).rejects.toBeInstanceOf(PathSandboxError)
    }
    expect(mockExecCommand).not.toHaveBeenCalled()

    // Control characters in paths are refused before touching SSH
    await expect(bridge.readBinaryFile('src/ok\n.txt')).rejects.toBeInstanceOf(PathSandboxError)

    // listFiles filters out sensitive paths returned from remote listing
    mockExecCommand.mockResolvedValueOnce(
      ['src/app.ts', '.env', 'nested/prod.env', '.git/config', 'README.md'].join('\n')
    )
    const listed = await bridge.listFiles({})
    expect(listed.isError).toBe(false)
    expect(listed.text).toContain('src/app.ts')
    expect(listed.text).toContain('README.md')
    expect(listed.text).not.toContain('.env')
    expect(listed.text).not.toContain('.git/config')

    // grep filters out sensitive files from matched output lines
    mockExecCommand.mockResolvedValueOnce(
      [
        'src/app.ts:3:const token = "safe"',
        '.env:1:SECRET=leaked',
        'sub/.env.local:2:SECRET=leaked2',
        '.git/FETCH_HEAD:1:https://u:p@host/repo'
      ].join('\n')
    )
    const grepped = await bridge.grep({ pattern: 'SECRET' })
    expect(grepped.isError).toBe(false)
    expect(grepped.text).toContain('src/app.ts')
    expect(grepped.text).not.toContain('leaked')
    expect(grepped.text).not.toContain('FETCH_HEAD')

    // runCommand rewrites git show HEAD / git diff with recursive negative pathspecs and blocks git show HEAD:.env
    mockExecCommand.mockResolvedValueOnce('commit abc\n+safe line\n')
    const showRes = await bridge.runCommand({
      sessionId: 'sess-ssh-r2-02',
      command: 'git show HEAD',
      timeoutMs: 5000
    })
    expect(showRes.isError).toBe(false)
    const lastCmd = String(mockExecCommand.mock.calls.at(-1)?.[1] ?? '')
    expect(lastCmd).toContain(':(exclude,glob,icase)**/.env')

    const blockedRes = await bridge.runCommand({
      sessionId: 'sess-ssh-r2-02',
      command: 'git show HEAD:.env',
      timeoutMs: 5000
    })
    expect(blockedRes.isError).toBe(true)
    expect(blockedRes.combinedText).toMatch(/Refusing read-only Git/i)
  })

  it('[R3-02] enforces symlink/realpath directory containment on system-ssh listFiles, grep, and runCommand and keeps negative secret globs after user args.glob', async () => {
    const FakeExitError = (remoteExec as unknown as { __FakeExitError: new (m: string, c: number) => Error })
      .__FakeExitError
    const bridge = new SshFallbackWorkspaceBridge({ targetId: 'jump-box', remoteRootPath: '/srv/app' })

    // 1. listFiles rejects symlinked subdirectory BEFORE running rg/find
    mockExecCommand.mockRejectedValueOnce(new FakeExitError('PELAGO_ERR_SYMLINK', 41))
    await expect(bridge.listFiles({ path: 'escape-link' })).rejects.toBeInstanceOf(PathSandboxError)
    expect(mockExecCommand).toHaveBeenCalledTimes(1)
    expect(String(mockExecCommand.mock.calls[0]?.[1])).not.toContain('rg --no-config')

    // 2. grep rejects symlinked subdirectory BEFORE running rg/grep
    mockExecCommand.mockRejectedValueOnce(new FakeExitError('PELAGO_ERR_SYMLINK', 41))
    await expect(bridge.grep({ path: 'git-link', pattern: 'url' })).rejects.toBeInstanceOf(PathSandboxError)
    expect(mockExecCommand).toHaveBeenCalledTimes(2)
    expect(String(mockExecCommand.mock.calls[1]?.[1])).not.toContain('--line-number')

    // 3. runCommand rejects symlinked cwd BEFORE running shell command
    mockExecCommand.mockRejectedValueOnce(new FakeExitError('PELAGO_ERR_ESCAPE', 43))
    await expect(
      bridge.runCommand({ sessionId: 'sess-ssh-r3-02', cwd: 'outside-link', command: 'pwd', timeoutMs: 5000 })
    ).rejects.toBeInstanceOf(PathSandboxError)
    expect(mockExecCommand).toHaveBeenCalledTimes(3)
    expect(String(mockExecCommand.mock.calls[2]?.[1])).not.toContain('/bin/sh -c')

    // 4. Legitimate subdirectory passes containment check and proceeds to execute
    mockExecCommand.mockResolvedValueOnce('')
    mockExecCommand.mockResolvedValueOnce('index.ts:1:export const ok = true\n')
    const okGrep = await bridge.grep({ path: 'src', pattern: 'ok', glob: '*.ts' })
    expect(okGrep.isError).toBe(false)
    expect(okGrep.text).toContain('src/index.ts:1:')

    // 5. buildRemoteGrepScript ALWAYS places user args.glob BEFORE mandatory negative secret & .git exclusions
    const grepCmd = buildRemoteGrepScript('/srv/app', { pattern: 'SECRET', glob: '**/.env*' })
    const userGlobIdx = grepCmd.indexOf(quotePosixShell('**/.env*'))
    const negEnvIdx = grepCmd.indexOf(quotePosixShell('!**/.env'))
    const negEnvDotIdx = grepCmd.indexOf(quotePosixShell('!**/.env.*'))
    const negGitIdx = grepCmd.indexOf(quotePosixShell('!.git/**'))
    expect(userGlobIdx).toBeGreaterThan(-1)
    expect(negGitIdx).toBeGreaterThan(userGlobIdx)
    expect(negEnvIdx).toBeGreaterThan(userGlobIdx)
    expect(negEnvDotIdx).toBeGreaterThan(userGlobIdx)
    expect(grepCmd).toContain(quotePosixShell('--no-follow'))
  })
})
