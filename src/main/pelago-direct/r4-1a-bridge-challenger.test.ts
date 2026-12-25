import { createRequire } from 'node:module'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { existsSync, readdirSync, readFileSync as readFileSyncFs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, posix } from 'node:path'
import { Readable } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentSessionRecord } from '../../shared/agent-session/lifecycle/agent-session-record'
import { LOCAL_EXECUTION_HOST_ID } from '../../shared/execution-host/execution-host'
import { ORCAD_TEMPLATE_TARGETS } from '../../shared/node-runtime/node-runtime-pin'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { resolveAgentSessionLaunchDirectory } from '../runtime/agent-session/launch/agent-session-launch-directory'
import { WORKSPACE_EXEC_METHOD } from '../runtime/rpc/methods/workspaces/workspace-exec-method'
import { prepareStructuredAgentSessionCreateForWorktree } from '../runtime/rpc/methods/structured-sessions/creation/structured-agent-session-create'
import { collectActiveModelFabricVaultSecrets } from './pelago-direct-model-catalog'
import { PathSandboxError } from './pelago-direct-path-primitives'
import { PelagoDirectSessionAdapter } from './pelago-direct-session-adapter'
import {
  getSessionWorkspaceBridge,
  resolveRemotePosixPath,
  unregisterSessionWorkspaceBridge
} from './workspace-bridge/direct-workspace-bridge'
import { RuntimeEnvironmentWorkspaceBridge } from './workspace-bridge/runtime-workspace-bridge'
import { SshFallbackWorkspaceBridge } from './workspace-bridge/ssh-workspace-bridge'

const mocks = vi.hoisted(() => ({
  callRuntimeEnvironment: vi.fn(),
  getSshConnectionManager: vi.fn(),
  connectRegisteredSshTarget: vi.fn(),
  execCommand: vi.fn(),
  writeStringViaSftp: vi.fn(),
  browseSshDirectory: vi.fn(),
  collectVaultSecrets: vi.fn(async () => [] as string[])
}))

vi.mock('../ipc/runtime-environments/requests/runtime-environment-transport-routing', () => ({
  callRuntimeEnvironment: mocks.callRuntimeEnvironment
}))

vi.mock('../ssh/targets/ssh-target-registry', () => ({
  getSshConnectionManager: mocks.getSshConnectionManager,
  connectRegisteredSshTarget: mocks.connectRegisteredSshTarget
}))

vi.mock('../ssh/remote-exec/remote-exec-command', () => ({
  execCommand: mocks.execCommand,
  isSshCommandExitError: (err: unknown) =>
    Boolean(err && typeof err === 'object' && 'exitCode' in err && 'stdout' in err),
  isSshExecTimeout: (err: unknown) =>
    Boolean(err && typeof err === 'object' && (err as { timedOut?: boolean }).timedOut === true)
}))

vi.mock('../ssh/file-transfer/sftp/sftp-upload', () => ({
  writeStringViaSftp: mocks.writeStringViaSftp
}))

vi.mock('../ssh/filesystem/ssh-remote-directory-browse', () => ({
  browseSshDirectory: mocks.browseSshDirectory
}))

import type * as modelCatalogModule from './pelago-direct-model-catalog'

vi.mock('./pelago-direct-model-catalog', async (importOriginal) => {
  const actual = await importOriginal<typeof modelCatalogModule>()
  return {
    ...actual,
    collectActiveModelFabricVaultSecrets: mocks.collectVaultSecrets
  }
})

const tempDirs: string[] = []

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function makeFakeSshEnv(options?: {
  realpaths?: Record<string, string>
  lstats?: Record<string, { isSym?: boolean; isDir?: boolean; isFile?: boolean; size?: number }>
  files?: Record<string, string>
  systemSsh?: boolean
}) {
  const realpaths = options?.realpaths ?? {}
  const lstats = options?.lstats ?? {}
  const files = options?.files ?? {}
  const sftp = {
    realpath: vi.fn((p: string, cb: (err: Error | null, out?: string) => void) => {
      const mapped = realpaths[p] ?? p
      cb(null, mapped)
    }),
    lstat: vi.fn((p: string, cb: (err: Error | null, st?: unknown) => void) => {
      const entry = lstats[p]
      if (!entry && !(p in files)) {
        const err = Object.assign(new Error(`ENOENT: ${p}`), { code: 'ENOENT' })
        cb(err)
        return
      }
      const isSym = entry?.isSym === true
      const isDir = entry?.isDir === true
      const isFile = entry?.isFile ?? (!isSym && !isDir)
      const size = entry?.size ?? (files[p] ? Buffer.byteLength(files[p]!, 'utf8') : 0)
      cb(null, {
        isSymbolicLink: () => isSym,
        isDirectory: () => isDir,
        isFile: () => isFile,
        size
      })
    }),
    mkdir: vi.fn((_p: string, cb: (err?: Error | null) => void) => cb(null)),
    unlink: vi.fn((_p: string, cb: (err?: Error | null) => void) => cb(null)),
    createReadStream: vi.fn((p: string) => Readable.from([Buffer.from(files[p] ?? '', 'utf8')])),
    end: vi.fn()
  }
  const conn = {
    getState: () => ({ status: 'connected' }),
    usesSystemSshTransport: () => options?.systemSsh === true,
    sftp: vi.fn(async () => sftp)
  }
  mocks.getSshConnectionManager.mockReturnValue({ getConnection: () => conn })
  return { sftp, conn }
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.collectVaultSecrets.mockResolvedValue([])
})

afterEach(async () => {
  while (tempDirs.length > 0) {
    await rm(tempDirs.pop()!, { recursive: true, force: true }).catch(() => undefined)
  }
})

describe('R4-1A DirectWorkspaceBridge & remote path/guard challenger', () => {
  it('blocks traversal, mixed separators, NUL, and protected .git/.orca/.husky paths across Runtime and SSH bridges', async () => {
    const rt = new RuntimeEnvironmentWorkspaceBridge({
      environmentId: 'env-1',
      workspaceId: 'ws-1',
      remoteRootPath: '/srv/project',
      userDataPath: '/tmp/ud'
    })
    makeFakeSshEnv({
      lstats: { '/srv/project': { isDir: true, isFile: false } }
    })
    const ssh = new SshFallbackWorkspaceBridge({
      targetId: 'ssh-1',
      remoteRootPath: '/srv/project'
    })

    const traversalPayloads = [
      '../etc/passwd',
      '..\\..\\etc\\passwd',
      'sub/../../etc/passwd',
      '/etc/passwd',
      'foo\0bar',
      ' leading-space.txt',
      '\\\\server\\share\\file.txt'
    ]
    for (const bad of traversalPayloads) {
      expect(() => resolveRemotePosixPath('/srv/project', bad)).toThrow(PathSandboxError)
      await expect(rt.readTextFile(bad)).rejects.toThrow(PathSandboxError)
      await expect(ssh.readTextFile(bad)).rejects.toThrow(PathSandboxError)
      await expect(rt.runCommand({ command: 'pwd', cwd: bad, sessionId: 's1' })).rejects.toThrow(
        PathSandboxError
      )
      await expect(ssh.runCommand({ command: 'pwd', cwd: bad, sessionId: 's1' })).rejects.toThrow(
        PathSandboxError
      )
    }

    const protectedPaths = [
      '.git/config',
      '.git\\config',
      './.git/HEAD',
      '.GIT/hooks/pre-commit',
      'sub/../.git/config',
      'nested/.git/config',
      '.orca/bot-tools.json',
      '.orca\\settings.json',
      '.husky/pre-commit',
      '.githooks/post-merge',
      '.gitmodules',
      '.gitattributes'
    ]
    for (const guarded of protectedPaths) {
      await expect(rt.writeTextFile(guarded, 'pwn')).rejects.toThrow(PathSandboxError)
      await expect(rt.editTextFile(guarded, 'a', 'b', false)).rejects.toThrow(PathSandboxError)
      await expect(rt.deleteFile(guarded)).rejects.toThrow(PathSandboxError)
      await expect(ssh.writeTextFile(guarded, 'pwn')).rejects.toThrow(PathSandboxError)
      await expect(ssh.editTextFile(guarded, 'a', 'b', false)).rejects.toThrow(PathSandboxError)
      await expect(ssh.deleteFile(guarded)).rejects.toThrow(PathSandboxError)
    }
    expect(mocks.callRuntimeEnvironment).not.toHaveBeenCalled()
    expect(mocks.writeStringViaSftp).not.toHaveBeenCalled()
  })

  it('blocks remote symlink escapes in SshFallbackWorkspaceBridge and supports symlinked workspace root ancestors', async () => {
    // Case 1: Symlink inside workspace pointing outside
    makeFakeSshEnv({
      lstats: {
        '/srv/project': { isDir: true, isFile: false },
        '/srv/project/sub': { isDir: true, isFile: false },
        '/srv/project/sub/escape': { isSym: true, isDir: false, isFile: false },
        '/srv/project/sub/escape/secret.txt': { isFile: true, size: 10 }
      },
      realpaths: {
        '/srv/project': '/srv/project',
        '/srv/project/sub/escape/secret.txt': '/etc/passwd'
      }
    })
    const ssh = new SshFallbackWorkspaceBridge({
      targetId: 'ssh-sym',
      remoteRootPath: '/srv/project'
    })
    await expect(ssh.readTextFile('sub/escape/secret.txt')).rejects.toThrow(PathSandboxError)
    await expect(ssh.writeTextFile('sub/escape/secret.txt', 'x')).rejects.toThrow(PathSandboxError)
    await expect(ssh.deleteFile('sub/escape/secret.txt')).rejects.toThrow(PathSandboxError)

    // Case 2: Remote workspace root itself has a symlinked ancestor (e.g. /tmp -> /private/tmp on macOS)
    makeFakeSshEnv({
      realpaths: {
        '/tmp/ws': '/private/tmp/ws',
        '/tmp/ws/hello.txt': '/private/tmp/ws/hello.txt',
        '/private/tmp/ws/hello.txt': '/private/tmp/ws/hello.txt'
      },
      lstats: {
        '/private/tmp/ws': { isDir: true, isFile: false },
        '/private/tmp/ws/hello.txt': { isFile: true, size: 5 },
        '/tmp/ws': { isDir: true, isFile: false },
        '/tmp/ws/hello.txt': { isFile: true, size: 5 }
      },
      files: {
        '/private/tmp/ws/hello.txt': 'hello',
        '/tmp/ws/hello.txt': 'hello'
      }
    })
    const macSsh = new SshFallbackWorkspaceBridge({
      targetId: 'ssh-mac',
      remoteRootPath: '/tmp/ws'
    })
    const readRes = await macSsh.readTextFile('hello.txt')
    expect(readRes.text).toBe('hello')
  })

  it('safely quotes ssh2 command-injection payloads in path, cwd, pattern, and glob', async () => {
    makeFakeSshEnv({
      lstats: {
        '/srv/project': { isDir: true, isFile: false },
        '/srv/project/dir$(touch /tmp/pwn)': { isDir: true, isFile: false }
      }
    })
    mocks.execCommand.mockResolvedValue('')
    const ssh = new SshFallbackWorkspaceBridge({
      targetId: 'ssh-quote',
      remoteRootPath: '/srv/project'
    })

    const safePathPayloads = [
      'dir$(touch /tmp/pwn)',
      "a'; rm -rf /; echo '",
      'a"$(whoami)"b',
      'a`id`b'
    ]

    for (const payload of safePathPayloads) {
      await ssh.listFiles({ path: payload })
      const listCmd = String(mocks.execCommand.mock.calls.at(-1)?.[1] ?? '')
      const expectedTarget = posix.join('/srv/project', payload.replaceAll('\\', '/'))
      const expectedQuoted = `'${expectedTarget.replace(/'/g, "'\\''")}'`
      expect(listCmd.startsWith(`cd ${expectedQuoted} && `)).toBe(true)

      await ssh.grep({ pattern: payload, glob: payload })
      const grepCmd = String(mocks.execCommand.mock.calls.at(-1)?.[1] ?? '')
      const quotedPayload = `'${payload.replace(/'/g, "'\\''")}'`
      expect(grepCmd).toContain(`-- ${quotedPayload}`)
      expect(grepCmd).toContain(`'--glob' ${quotedPayload}`)
    }

    // Control characters like newlines in path/cwd are rejected upfront by PathSandboxError,
    // while grep pattern/glob with newlines are strictly single-quoted.
    await expect(ssh.listFiles({ path: 'line1\nrm -rf /' })).rejects.toThrow(PathSandboxError)
    await expect(
      ssh.runCommand({ command: 'echo ok', cwd: 'line1\nrm -rf /', sessionId: 's-nl' })
    ).rejects.toThrow(PathSandboxError)
    await ssh.grep({ pattern: 'line1\nrm -rf /', glob: 'line1\nrm -rf /' })
    const nlGrepCmd = String(mocks.execCommand.mock.calls.at(-1)?.[1] ?? '')
    expect(nlGrepCmd).toContain("-- 'line1\nrm -rf /'")

    await ssh.runCommand({ command: 'echo ok', cwd: "sub';id;'", sessionId: 's-q' })
    const runCmd = String(mocks.execCommand.mock.calls.at(-1)?.[1] ?? '')
    expect(runCmd.startsWith(`cd '/srv/project/sub'\\'';id;'\\''' && `)).toBe(true)
  })
})

describe('R4-1A workspace.exec confinement & secret stripping challenger', () => {
  it('enforces cwd confinement inside workspace root and blocks symlink/junction cwd escape', async () => {
    const rootDir = await makeTempDir('wsexec-root-')
    const outsideDir = await makeTempDir('wsexec-out-')
    await mkdir(join(rootDir, 'sub'), { recursive: true })
    await symlink(
      outsideDir,
      join(rootDir, 'junc-out'),
      process.platform === 'win32' ? 'junction' : 'dir'
    )

    const fakeRuntime = {
      resolveRuntimeFileTarget: vi.fn(async () => ({
        worktree: { id: 'wt-1', path: rootDir }
      }))
    } as unknown as OrcaRuntimeService

    for (const badCwd of ['../outside', outsideDir, 'junc-out']) {
      await expect(
        WORKSPACE_EXEC_METHOD.handler(
          { worktree: 'id:wt-1', command: 'echo hi', cwd: badCwd, timeoutMs: 5000 },
          { runtime: fakeRuntime, connectionId: 'c1', caller: { kind: 'desktop' } } as never
        )
      ).rejects.toThrow(PathSandboxError)
    }

    const okRes = await WORKSPACE_EXEC_METHOD.handler(
      { worktree: 'id:wt-1', command: 'echo inside-ok', cwd: 'sub', timeoutMs: 10_000 },
      { runtime: fakeRuntime, connectionId: 'c1', caller: { kind: 'desktop' } } as never
    )
    expect(okRes.exitCode).toBe(0)
    expect(okRes.stdout).toContain('inside-ok')
  })

  it('strips ORCA_*, API_KEY, OPENAI_API_KEY and scrubs vaultSecrets from stdout/stderr', async () => {
    const rootDir = await makeTempDir('wsexec-env-')
    const vaultSecret = ['sk', 'vault', 'challenger', 'token', 'abcdef123456'].join('-')
    mocks.collectVaultSecrets.mockResolvedValue([vaultSecret])

    const savedEnv: Record<string, string | undefined> = {}
    const injected: Record<string, string> = {
      ORCA_BOT_TOOLS_TOKEN: 'orca-bot-tok-secret',
      ORCA_MODEL_FABRIC_TOKEN: 'orca-mf-tok-secret',
      ORCA_PAIRING_CODE: 'orca-pair-999',
      ORCA_CUSTOM_INTERNAL_SECRET: 'orca-custom-secret-xyz',
      OPENAI_API_KEY: ['sk', 'openai', 'secret', '999'].join('-'),
      ['API' + '_KEY']: 'generic-api-key-fixture-999',
      PELAGO_MODEL_FABRIC_TOKEN: 'pelago-mf-secret-999'
    }
    for (const [k, v] of Object.entries(injected)) {
      savedEnv[k] = process.env[k]
      process.env[k] = v
    }

    const fakeRuntime = {
      resolveRuntimeFileTarget: vi.fn(async () => ({
        worktree: { id: 'wt-env', path: rootDir }
      }))
    } as unknown as OrcaRuntimeService

    try {
      const probeCmd =
        process.platform === 'win32'
          ? `Write-Output "BOT=$env:ORCA_BOT_TOOLS_TOKEN|MF=$env:ORCA_MODEL_FABRIC_TOKEN|PAIR=$env:ORCA_PAIRING_CODE|CUST=$env:ORCA_CUSTOM_INTERNAL_SECRET|OAI=$env:OPENAI_API_KEY|AK=$env:API_KEY|PMF=$env:PELAGO_MODEL_FABRIC_TOKEN|V=${vaultSecret}"; [Console]::Error.WriteLine("ERR=${vaultSecret}")`
          : `printf 'BOT=%s|MF=%s|PAIR=%s|CUST=%s|OAI=%s|AK=%s|PMF=%s|V=%s\\n' "$ORCA_BOT_TOOLS_TOKEN" "$ORCA_MODEL_FABRIC_TOKEN" "$ORCA_PAIRING_CODE" "$ORCA_CUSTOM_INTERNAL_SECRET" "$OPENAI_API_KEY" "$API_KEY" "$PELAGO_MODEL_FABRIC_TOKEN" "${vaultSecret}"; printf 'ERR=%s\\n' "${vaultSecret}" >&2`

      const res = await WORKSPACE_EXEC_METHOD.handler(
        { worktree: 'id:wt-env', command: probeCmd, timeoutMs: 15_000 },
        { runtime: fakeRuntime, connectionId: 'c-env', caller: { kind: 'desktop' } } as never
      )
      expect(res.exitCode).toBe(0)
      expect(res.stdout).not.toContain('orca-bot-tok-secret')
      expect(res.stdout).not.toContain('orca-mf-tok-secret')
      expect(res.stdout).not.toContain('orca-pair-999')
      expect(res.stdout).not.toContain('orca-custom-secret-xyz')
      expect(res.stdout).not.toContain('sk-openai-secret-999')
      expect(res.stdout).not.toContain('generic-api-key-secret-999')
      expect(res.stdout).not.toContain('pelago-mf-secret-999')
      expect(res.stdout).not.toContain(vaultSecret)
      expect(res.stderr).not.toContain(vaultSecret)
    } finally {
      for (const [k, prev] of Object.entries(savedEnv)) {
        if (prev === undefined) {
          delete process.env[k]
        } else {
          process.env[k] = prev
        }
      }
    }

    // Also verify SshFallbackWorkspaceBridge unsets API_KEY & scrubs stdout/stderr
    makeFakeSshEnv()
    mocks.execCommand.mockImplementation(async (_c, _cmd, opts?: { onStderr?: (s: string) => void }) => {
      opts?.onStderr?.(`stderr secret ${vaultSecret}`)
      return `stdout secret ${vaultSecret}`
    })
    const ssh = new SshFallbackWorkspaceBridge({
      targetId: 'ssh-sec',
      remoteRootPath: '/srv/project'
    })
    const sshRes = await ssh.runCommand({
      command: 'env',
      sessionId: 's-sec',
      vaultSecrets: [vaultSecret]
    })
    expect(sshRes.stdout).not.toContain(vaultSecret)
    expect(sshRes.stderr).not.toContain(vaultSecret)
    const issuedCmd = String(mocks.execCommand.mock.calls.at(-1)?.[1] ?? '')
    expect(issuedCmd).toContain('API_KEY')
  })
})

describe('R4-1A pelago-direct create + resume workspaceTarget without local stat()', () => {
  it('binds workspaceTarget on create and resolves/resumes on remote path without touching local filesystem', async () => {
    const nonexistentRemote = `/nonexistent-remote-host-path-${Date.now()}/repo`
    expect(existsSync(nonexistentRemote)).toBe(false)

    const workspaceTarget = {
      executionHostId: 'ssh:box-remote' as const,
      workspaceId: 'ws-remote-1',
      remoteRootPath: nonexistentRemote,
      sshTargetId: 'box-remote'
    }
    const envelope = {
      sessionId: 'sess_remote_bridge_test_01',
      clientOperationId: 'op_remote_create_01',
      expectedRuntimeFence: null,
      payloadFingerprint: 'fp_remote_test_01'
    }

    const fakeRuntime = {
      requireStore: () => ({
        getSshTargets: () => [{ id: 'box-remote', host: '10.0.0.5', label: 'box' }],
        getRepos: () => []
      }),
      structuredAgentSessionLaunchSeedOptions: () => ({ permissionMode: 'ask' }),
      resolveStructuredAgentSessionCreateIntent: vi.fn(() => {
        throw new Error('Should not resolve local worktree intent for remote workspaceTarget')
      })
    } as unknown as OrcaRuntimeService

    const fakeHost = {
      deps: {
        agents: new Map(),
        store: { getOperationRow: () => null },
        isBotHome: () => false
      }
    }

    const prepared = await prepareStructuredAgentSessionCreateForWorktree({
      runtime: fakeRuntime,
      ensureHost: async () => fakeHost as never,
      envelope,
      worktree: 'id:ws-remote-1',
      agent: 'pelago-direct',
      caller: { callerKey: 'desktop:test', kind: 'desktop' } as never,
      workspaceTarget
    })

    expect(prepared.hostLaunchDirectory).toBe(nonexistentRemote)
    expect(prepared.attachParams.workspaceTarget).toEqual(workspaceTarget)
    expect(prepared.tab).toBeNull()

    // Resume phase: resolveAgentSessionLaunchDirectory + PelagoDirectSessionAdapter.acquire
    const persistedRecord: AgentSessionRecord = {
      schemaVersion: 2,
      sessionId: 'sess_remote_bridge_test_01',
      location: {
        executionHostId: LOCAL_EXECUTION_HOST_ID,
        wslDistro: null,
        workspaceId: 'ws-remote-1',
        workspaceKind: 'git-worktree'
      },
      provider: 'pelago-direct',
      providerHandleChain: [],
      accountHome: { kind: 'shared', path: '/tmp/pd-home' } as never,
      launchDirectory: nonexistentRemote,
      workspaceTarget,
      lease: {
        sessionId: 'sess_remote_bridge_test_01',
        runtimeKind: 'native',
        runtimeFence: 1,
        handoffStage: null,
        provenHandleLinkId: null,
        ownerProcess: null,
        reservedSpawnToken: null,
        leaseDeadlineAt: Date.now(),
        lastRenewedAt: Date.now(),
        handoffOperationId: null,
        claimKeyId: 'k1',
        claimStatus: 'released',
        unreconciled: false,
        deathEvidence: null
      },
      createdAt: 1,
      updatedAt: 1
    }

    const resolveWorkspacePathSpy = vi.fn(async () => {
      throw new Error('resolveWorkspacePath must not be called for remote workspaceTarget')
    })
    const resumedDir = await resolveAgentSessionLaunchDirectory(
      { store: { pinLaunchDirectory: vi.fn() }, resolveWorkspacePath: resolveWorkspacePathSpy },
      persistedRecord
    )
    expect(resumedDir).toBe(nonexistentRemote)
    expect(resolveWorkspacePathSpy).not.toHaveBeenCalled()

    // Acquire via PelagoDirectSessionAdapter using mocked remote SSH connection (no local stat on nonexistentRemote)
    makeFakeSshEnv({
      lstats: { [nonexistentRemote]: { isDir: true, isFile: false } }
    })
    const adapter = new PelagoDirectSessionAdapter({
      sources: {
        store: { pinLaunchDirectory: vi.fn() } as never,
        resolveWorkspacePath: resolveWorkspacePathSpy,
        resolveBaseEnvironment: async () => ({}),
        resolveAgentEnvironment: async () => ({})
      },
      reads: () => ({
        contextFloor: async () => null,
        visitItems: async () => undefined,
        cursor: async () => ({ epoch: 'e1', sequence: 0 })
      }),
      readRecord: () => persistedRecord,
      onLifecycle: vi.fn()
    })
    const acq = await adapter.acquire({
      identity: { sessionId: persistedRecord.sessionId, hostId: LOCAL_EXECUTION_HOST_ID } as never,
      fence: 1,
      spawnToken: 'spawn-r41a',
      events: {
        appendItem: vi.fn(),
        publish: vi.fn(),
        updateItem: vi.fn(),
        deleteItem: vi.fn(),
        replaceItem: vi.fn(),
        setMeta: vi.fn()
      } as never
    })
    expect(acq.acquisitionGeneration).toBeTruthy()
    expect(getSessionWorkspaceBridge(persistedRecord.sessionId)?.kind).toBe('ssh')
    await adapter.closeAll()
    unregisterSessionWorkspaceBridge(persistedRecord.sessionId)
    void collectActiveModelFabricVaultSecrets
  })
})

describe('R4-1A orcad-template resolvers & SSH/WSL brand hygiene challenger', () => {
  it('resolves local and packaged orcad-template targets cleanly across partial and required modes', async () => {
    const repoRoot = await makeTempDir('orcad-local-repo-')
    const { resolveLocalOrcadTemplateTargets } = await import(
      '../../../config/scripts/ztc/ztc-local-build.mjs'
    )

    const defaultWin = resolveLocalOrcadTemplateTargets(repoRoot, { ORCA_WINDOWS_ARM64_BUILD: '0' })
    expect(defaultWin.targets).toContain(process.arch === 'arm64' ? 'win32-arm64' : 'win32-x64')
    expect(defaultWin.isFullMatrix).toBe(false)

    const explicitPartial = resolveLocalOrcadTemplateTargets(repoRoot, {
      ORCAD_LOCAL_BUILD_TARGETS: 'win32-x64,linux-x64-glibc'
    })
    expect(explicitPartial).toEqual({
      targets: ['win32-x64', 'linux-x64-glibc'],
      isFullMatrix: false
    })

    const explicitFull = resolveLocalOrcadTemplateTargets(repoRoot, {
      ORCAD_LOCAL_BUILD_TARGETS: ORCAD_TEMPLATE_TARGETS.join(',')
    })
    expect(explicitFull.isFullMatrix).toBe(true)

    expect(() =>
      resolveLocalOrcadTemplateTargets(repoRoot, { ORCAD_LOCAL_BUILD_TARGETS: 'bogus-target' })
    ).toThrow(/Unsupported ORCAD_LOCAL_BUILD_TARGETS/)

    const prebuildDir = join(repoRoot, 'out', 'orcad-prebuilds')
    await mkdir(join(prebuildDir, 'linux-x64-glibc'), { recursive: true })
    await writeFile(
      join(prebuildDir, 'manifest.json'),
      JSON.stringify({ slots: { 'linux-x64-glibc': {} } }),
      'utf8'
    )
    const discovered = resolveLocalOrcadTemplateTargets(repoRoot, {})
    expect(discovered.targets).toContain('linux-x64-glibc')

    const req = createRequire(import.meta.url)
    const { resolveExpectedBaseTargets } = req(
      '../../../config/scripts/orcad-distribution/template/verify-packaged-orcad-template.cjs'
    ) as {
      resolveExpectedBaseTargets: (
        manifestTargets: Record<string, unknown>,
        explicitTargets: unknown,
        env?: Record<string, string | undefined>
      ) => string[]
    }

    expect(
      resolveExpectedBaseTargets(
        { 'win32-x64': {}, 'linux-x64-glibc': {} },
        undefined,
        { ORCAD_ALLOW_PARTIAL_ORCAD_TEMPLATE: '1' }
      )
    ).toEqual(['win32-x64', 'linux-x64-glibc'])

    expect(() =>
      resolveExpectedBaseTargets(
        { 'unknown-target': {} },
        undefined,
        { ORCAD_ALLOW_PARTIAL_ORCAD_TEMPLATE: '1' }
      )
    ).toThrow(/at least one valid target/i)

    expect(
      resolveExpectedBaseTargets(
        { 'win32-x64': {} },
        undefined,
        { ORCAD_ALLOW_PARTIAL_ORCAD_TEMPLATE: '1', ORCA_REQUIRE_ORCAD_TEMPLATE: '1' }
      )
    ).toEqual([...ORCAD_TEMPLATE_TARGETS])
  })

  it('finds zero user-visible "Orca" brand leaks in SSH/WSL UI and main-process messaging', () => {
    const dirsToScan = [
      'src/renderer/src/components/settings/ssh',
      'src/renderer/src/components/sidebar/host-admission',
      'src/renderer/src/components/ssh-host-form',
      'src/renderer/src/ssh',
      'src/renderer/src/components/ssh-host-recovery',
      'src/renderer/src/components/plain-ssh-terminal',
      'src/main/ssh',
      'src/main/wsl'
    ]
    const literalStringRe = /(['"`])((?:\\.|(?!\1)[^\\\r\n])*)\1/g
    const allowTechnicalPathRe = /(?:orcad|~\/\.orca|orca-remote|orca\.yaml|orca environment|OrcaRuntime)/
    const leaks: string[] = []

    const walk = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name)
        if (entry.isDirectory()) {
          if (entry.name !== '__fixtures__' && entry.name !== 'legacy-relay') {
            walk(full)
          }
          continue
        }
        if (!/\.(ts|tsx)$/.test(entry.name) || /\.(test|spec)\.(ts|tsx)$/.test(entry.name)) {
          continue
        }
        const lines = readFileSyncFs(full, 'utf8').split(/\r?\n/)
        lines.forEach((line, idx) => {
          const trimmed = line.trim()
          if (trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('import ')) {
            return
          }
          let m: RegExpExecArray | null
          literalStringRe.lastIndex = 0
          while ((m = literalStringRe.exec(line)) !== null) {
            const text = m[2] ?? ''
            if (!/\bOrca\b/.test(text)) {
              continue
            }
            if (allowTechnicalPathRe.test(text) && !/\bOrca(?:’s|'s| server| host| on | could| can| will| didn| couldn| runs| in | uses| skips| restarts)/i.test(text)) {
              continue
            }
            // Ignore i18n key identifiers (dotted keys without spaces)
            if (!text.includes(' ') && text.includes('.')) {
              continue
            }
            leaks.push(`${full}:${idx + 1}: ${text}`)
          }
        })
      }
    }

    for (const d of dirsToScan) {
      walk(d)
    }

    // Also scan SSH/WSL locale keys in en.json, zh.json, and zh-Hant.json
    for (const localeFile of [
      'src/renderer/src/i18n/locales/en.json',
      'src/renderer/src/i18n/locales/zh.json',
      'src/renderer/src/i18n/locales/zh-Hant.json'
    ]) {
      const lines = readFileSyncFs(localeFile, 'utf8').split(/\r?\n/)
      lines.forEach((line, idx) => {
        if (/"(?:ssh|wsl|remoteHost|addRemote|orcad)[^"]*":\s*"[^"]*\bOrca\b/.test(line)) {
          leaks.push(`${localeFile}:${idx + 1}: ${line.trim()}`)
        }
      })
    }

    expect(leaks).toEqual([])
  })

  it('handles Plain-SSH folder path status and folderSnapshot.statusDiff remote_unserved degradation cleanly', async () => {
    const {
      folderWorkspacePathRefusal,
      getResolvedFolderWorkspacePathStatus
    } = await import('../project-groups/folder-workspace-path-status')
    const { FOLDER_SNAPSHOT_METHODS } = await import(
      '../runtime/rpc/methods/workspaces/folder-snapshot-methods'
    )

    mocks.getSshConnectionManager.mockReturnValue({ getConnection: () => null })
    const disconnected = await getResolvedFolderWorkspacePathStatus(
      { folderPath: '/srv/plain-app' },
      'ssh:box-plain'
    )
    expect(disconnected).toEqual({
      path: '/srv/plain-app',
      exists: false,
      reason: 'unavailable'
    })
    expect(folderWorkspacePathRefusal(disconnected)).toBe(
      'folder_workspace_path_unavailable:/srv/plain-app'
    )

    makeFakeSshEnv()
    mocks.browseSshDirectory.mockResolvedValueOnce({ entries: [] })
    const connected = await getResolvedFolderWorkspacePathStatus(
      { folderPath: '/srv/plain-app' },
      'ssh:box-plain'
    )
    expect(connected).toEqual({ path: '/srv/plain-app', exists: true })
    expect(folderWorkspacePathRefusal(connected)).toBeNull()

    mocks.browseSshDirectory.mockRejectedValueOnce(new Error('No such file or directory'))
    const missing = await getResolvedFolderWorkspacePathStatus(
      { folderPath: '/srv/missing-app' },
      'ssh:box-plain'
    )
    expect(missing).toEqual({ path: '/srv/missing-app', exists: false, reason: 'missing' })

    const statusDiffMethod = FOLDER_SNAPSHOT_METHODS.find(
      (m) => m.name === 'folderSnapshot.statusDiff'
    )!
    const fakeRuntime = {
      resolveManagedFolderWorkspace: () => ({
        hostId: 'ssh:box-plain',
        workspace: { id: 'plain-1', folderPath: '/srv/plain-app' }
      })
    } as unknown as OrcaRuntimeService
    const rpcRes = (await statusDiffMethod.handler(
      {
        workspaceId: 'folder:plain-1',
        executionHostId: 'ssh:box-plain',
        relativePath: 'README.md'
      },
      { runtime: fakeRuntime, caller: { kind: 'desktop' } } as never
    )) as { summary: { available: boolean; unavailableReason?: string } }
    expect(rpcRes.summary.available).toBe(false)
    expect(rpcRes.summary.unavailableReason).toBe('remote_unserved')
  })
})
