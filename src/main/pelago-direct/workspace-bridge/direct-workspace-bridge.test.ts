import { describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  getConnection: vi.fn(),
  connectRegisteredSshTarget: vi.fn(),
  execCommand: vi.fn(),
  writeStringViaSftp: vi.fn(),
  callRuntimeEnvironment: vi.fn()
}))

vi.mock('../../ssh/targets/ssh-target-registry', () => ({
  getSshConnectionManager: () => ({ getConnection: mocks.getConnection }),
  connectRegisteredSshTarget: mocks.connectRegisteredSshTarget
}))

vi.mock('../../ssh/remote-exec/remote-exec-command', () => ({
  execCommand: mocks.execCommand,
  isSshCommandExitError: (err: unknown) =>
    Boolean(err && typeof err === 'object' && 'exitCode' in err && 'stdout' in err),
  isSshExecTimeout: (err: unknown) =>
    Boolean(err && typeof err === 'object' && 'timedOut' in err)
}))

vi.mock('../../ssh/file-transfer/sftp/sftp-upload', () => ({
  writeStringViaSftp: mocks.writeStringViaSftp
}))

vi.mock('../../ipc/runtime-environments/requests/runtime-environment-transport-routing', () => ({
  callRuntimeEnvironment: mocks.callRuntimeEnvironment
}))

import {
  applyTextEditReplacement,
  assertProtectedRemoteWorkspacePath,
  normalizeRemotePosixRoot,
  resolveRemotePosixPath
} from './direct-workspace-bridge'
import { RuntimeEnvironmentWorkspaceBridge } from './runtime-workspace-bridge'
import { SshFallbackWorkspaceBridge } from './ssh-workspace-bridge'

describe('DirectWorkspaceBridge (R4-1A remote WSL 2 & SSH contract)', () => {
  it('enforces POSIX workspace containment and protected path guards', () => {
    expect(normalizeRemotePosixRoot('/home/dev/app/')).toBe('/home/dev/app')
    expect(() => normalizeRemotePosixRoot('relative/path')).toThrow(/absolute POSIX path/)

    const ok = resolveRemotePosixPath('/home/dev/app', 'src/index.ts')
    expect(ok).toEqual({
      rootPosix: '/home/dev/app',
      targetPosix: '/home/dev/app/src/index.ts',
      displayPath: 'src/index.ts'
    })

    expect(() => resolveRemotePosixPath('/home/dev/app', '../../etc/passwd')).toThrow(
      /escapes workspace/
    )
    expect(() => assertProtectedRemoteWorkspacePath('.git/config')).toThrow(/protected git/i)
    expect(() => assertProtectedRemoteWorkspacePath('.orca/state.json')).toThrow(/protected Pelago/i)

    const edited = applyTextEditReplacement('a.ts', 'const x = 1\n', 'const x = 1', 'const x = 2', false)
    expect(edited).toEqual({ after: 'const x = 2\n', count: 1 })
  })

  it('reads, edits, lists, greps, and runs scrubbed shell commands over SshFallbackWorkspaceBridge', async () => {
    mocks.execCommand.mockReset()
    mocks.writeStringViaSftp.mockReset()

    const files = new Map<string, string>([['/srv/app/src/main.ts', 'export const v = 1\n']])
    const fakeSftp = {
      realpath: (p: string, cb: (err: Error | null, out?: string) => void) => cb(null, p),
      lstat: (p: string, cb: (err: Error | null, st?: unknown) => void) => {
        if (p === '/srv/app' || p === '/srv/app/src') {
          cb(null, { isSymbolicLink: () => false, isDirectory: () => true, isFile: () => false, size: 0 })
          return
        }
        const content = files.get(p)
        if (content !== undefined) {
          cb(null, {
            isSymbolicLink: () => false,
            isDirectory: () => false,
            isFile: () => true,
            size: Buffer.byteLength(content, 'utf8')
          })
          return
        }
        cb(new Error('ENOENT'))
      },
      mkdir: (_p: string, cb: (err: Error | null) => void) => cb(null),
      unlink: (p: string, cb: (err: Error | null) => void) => {
        files.delete(p)
        cb(null)
      },
      createReadStream: (p: string) => {
        const handlers = new Map<string, ((...args: unknown[]) => void)[]>()
        queueMicrotask(() => {
          const buf = Buffer.from(files.get(p) ?? '', 'utf8')
          for (const fn of handlers.get('data') ?? []) {
            fn(buf)
          }
          for (const fn of handlers.get('end') ?? []) {
            fn()
          }
        })
        return {
          on(ev: string, fn: (...args: unknown[]) => void) {
            const list = handlers.get(ev) ?? []
            list.push(fn)
            handlers.set(ev, list)
            return this
          },
          once(ev: string, fn: (...args: unknown[]) => void) {
            return this.on(ev, fn)
          },
          destroy: () => undefined
        }
      },
      end: () => undefined
    }

    mocks.writeStringViaSftp.mockImplementation(async (_sftp: unknown, p: string, content: string) => {
      files.set(p, content)
    })
    mocks.getConnection.mockReturnValue({
      getState: () => ({ status: 'connected' }),
      usesSystemSshTransport: () => false,
      sftp: async () => fakeSftp
    })

    const bridge = new SshFallbackWorkspaceBridge({
      targetId: 'prod-box',
      remoteRootPath: '/srv/app'
    })

    const readRes = await bridge.readTextFile('src/main.ts')
    expect(readRes.text).toBe('export const v = 1\n')

    const editRes = await bridge.editTextFile('src/main.ts', 'const v = 1', 'const v = 2', false)
    expect('replacements' in editRes && editRes.replacements).toBe(1)
    expect('diff' in editRes && editRes.diff?.patch).toContain('+export const v = 2')

    mocks.execCommand.mockResolvedValueOnce('src/main.ts\n')
    const listed = await bridge.listFiles({})
    expect(listed.text).toContain('src/main.ts')

    mocks.execCommand.mockResolvedValueOnce('ok sk-secret-123\n')
    const shell = await bridge.runCommand({
      command: 'echo ok',
      sessionId: 'sess-1',
      vaultSecrets: ['sk-secret-123']
    })
    expect(shell.exitCode).toBe(0)
    expect(shell.stdout).not.toContain('sk-secret-123')
    const sentCmd = String(mocks.execCommand.mock.calls.at(-1)?.[1] ?? '')
    expect(sentCmd).toContain('unset ')
    expect(sentCmd).toContain('ORCA_BOT_TOOLS_TOKEN')
    expect(sentCmd).toContain('API_KEY')
  })

  it('delegates file reads, edits, and workspace.exec to RuntimeEnvironmentWorkspaceBridge', async () => {
    mocks.callRuntimeEnvironment.mockReset()
    const content = 'hello wsl2\n'
    const encoded = Buffer.from(content, 'utf8').toString('base64')

    mocks.callRuntimeEnvironment.mockImplementation(async (_ud, _envId, method) => {
      if (method === 'files.stat') {
        return { ok: true, result: { size: Buffer.byteLength(content), isDirectory: false, mtime: 1 } }
      }
      if (method === 'files.readChunk') {
        return { ok: true, result: { contentBase64: encoded, eof: true } }
      }
      if (method === 'files.write') {
        return { ok: true, result: { written: true } }
      }
      if (method === 'workspace.exec') {
        return {
          ok: true,
          result: {
            exitCode: 0,
            signal: null,
            timedOut: false,
            outputTruncated: false,
            stdout: 'tests passed sk-leak\n',
            stderr: '',
            combinedText: 'tests passed sk-leak\n\nexit_code=0',
            isError: false
          }
        }
      }
      return { ok: true, result: {} }
    })

    const bridge = new RuntimeEnvironmentWorkspaceBridge({
      environmentId: 'wsl:Ubuntu',
      workspaceId: 'wt-wsl-1',
      remoteRootPath: '/home/dev/repo',
      userDataPath: '/tmp/userData'
    })

    const editRes = await bridge.editTextFile('README.md', 'hello wsl2', 'hello pelago', false)
    expect('replacements' in editRes && editRes.replacements).toBe(1)
    expect('diff' in editRes && editRes.diff?.patch).toContain('+hello pelago')

    const execRes = await bridge.runCommand({
      command: 'npm test',
      sessionId: 'sess-wsl',
      vaultSecrets: ['sk-leak']
    })
    expect(execRes.exitCode).toBe(0)
    expect(execRes.stdout).not.toContain('sk-leak')
  })
})
