import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  createWindowsSystemSshCache,
  deriveGitSshFromGitPath,
  findSystemSsh,
  isSlowWindowsOpenSshVersion,
  parseWindowsSshAddHasKeys,
  probeWindowsSystemSsh,
  resetSystemSshCacheForTests,
  resolveSystemSsh,
  selectWindowsSystemSsh,
  WINDOWS_SSH_CACHE_TTL_MS,
  WINDOWS_SSH_PROBE_TIMEOUT_MS,
  type WindowsSshCommandResult
} from './system-ssh-binary'

const SYSTEM32_SSH = 'C:\\Windows\\System32\\OpenSSH\\ssh.exe'
const SYSTEM32_SSH_ADD = 'C:\\Windows\\System32\\OpenSSH\\ssh-add.exe'
const GIT_SSH = 'C:\\Program Files\\Git\\usr\\bin\\ssh.exe'

const WIN_ENV: NodeJS.ProcessEnv = {
  SystemRoot: 'C:\\Windows',
  ProgramW6432: 'C:\\Program Files',
  ProgramFiles: 'C:\\Program Files',
  PATH: 'C:\\Windows\\System32\\OpenSSH;C:\\Windows\\System32'
}

function cmdResult(partial: Partial<WindowsSshCommandResult>): WindowsSshCommandResult {
  return {
    code: 0,
    stdout: '',
    stderr: '',
    timedOut: false,
    ...partial
  }
}

describe('Windows OpenSSH 7.x version and ssh-add classifiers', () => {
  it('identifies OpenSSH 7.x on Windows and does not flag 8.x/9.x/10.x', () => {
    expect(isSlowWindowsOpenSshVersion('OpenSSH_for_Windows_7.7p1, LibreSSL 2.6.5')).toBe(true)
    expect(isSlowWindowsOpenSshVersion('OpenSSH_for_Windows_7.9p1, LibreSSL 2.6.5')).toBe(true)
    expect(isSlowWindowsOpenSshVersion('OpenSSH_7.7p1, OpenSSL 1.0.2k')).toBe(true)

    expect(isSlowWindowsOpenSshVersion('OpenSSH_for_Windows_8.1p1, LibreSSL 3.0.2')).toBe(false)
    expect(isSlowWindowsOpenSshVersion('OpenSSH_for_Windows_8.6p1, LibreSSL 3.4.3')).toBe(false)
    expect(isSlowWindowsOpenSshVersion('OpenSSH_for_Windows_9.5p1, LibreSSL 3.8.2')).toBe(false)
    expect(isSlowWindowsOpenSshVersion('OpenSSH_for_Windows_10.0p1, LibreSSL 3.8.2')).toBe(false)
    expect(isSlowWindowsOpenSshVersion('')).toBe(false)
  })

  it('classifies ssh-add -l results fail-safely', () => {
    // Active managed key in Windows ssh-agent
    expect(
      parseWindowsSshAddHasKeys(
        cmdResult({ code: 0, stdout: '256 SHA256:abcdef123456 user@host (ED25519)\r\n' })
      )
    ).toBe(true)
    // Agent running with no keys
    expect(
      parseWindowsSshAddHasKeys(cmdResult({ code: 1, stderr: 'The agent has no identities.\r\n' }))
    ).toBe(false)
    // Agent service disabled / unreachable
    expect(
      parseWindowsSshAddHasKeys(
        cmdResult({ code: 2, stderr: 'Error connecting to agent: No such file or directory\r\n' })
      )
    ).toBe(false)
    // Probe timed out -> fail-safe true (do not risk breaking active agent users)
    expect(parseWindowsSshAddHasKeys(cmdResult({ code: null, timedOut: true }))).toBe(true)
    // Unexpected spawn failure -> fail-safe true
    expect(parseWindowsSshAddHasKeys(cmdResult({ code: -1 }))).toBe(true)
  })

  it('derives sibling Git usr\\bin\\ssh.exe from Git paths and directories', () => {
    expect(deriveGitSshFromGitPath('D:\\Tools\\Git\\cmd\\git.exe')).toBe(
      'D:\\Tools\\Git\\usr\\bin\\ssh.exe'
    )
    expect(deriveGitSshFromGitPath('C:\\Program Files\\Git\\mingw64\\bin\\git.exe')).toBe(
      'C:\\Program Files\\Git\\usr\\bin\\ssh.exe'
    )
    expect(deriveGitSshFromGitPath('C:\\Program Files\\Git\\cmd')).toBe(
      'C:\\Program Files\\Git\\usr\\bin\\ssh.exe'
    )
    // Trailing backslashes/slashes on Windows PATH entries must still derive Git ssh.exe.
    expect(deriveGitSshFromGitPath('D:\\Tools\\Git\\cmd\\')).toBe(
      'D:\\Tools\\Git\\usr\\bin\\ssh.exe'
    )
    expect(deriveGitSshFromGitPath('C:\\Program Files\\Git\\mingw64\\bin\\\\')).toBe(
      'C:\\Program Files\\Git\\usr\\bin\\ssh.exe'
    )
    expect(deriveGitSshFromGitPath('D:/Tools/Git/cmd/')).toBe(
      'D:\\Tools\\Git\\usr\\bin\\ssh.exe'
    )
    expect(deriveGitSshFromGitPath('C:\\Windows\\System32')).toBeNull()
  })

  it('selectWindowsSystemSsh enforces all safety conditions', () => {
    expect(
      selectWindowsSystemSsh({
        versionOutput: 'OpenSSH_for_Windows_7.7p1, LibreSSL 2.6.5',
        agentHasKeys: false,
        gitSshPath: GIT_SSH,
        gitSshVersionOutput: 'OpenSSH_9.8p1, OpenSSL 3.2.2',
        systemSshPath: SYSTEM32_SSH
      })
    ).toBe(GIT_SSH)

    expect(
      selectWindowsSystemSsh({
        versionOutput: 'OpenSSH_for_Windows_7.7p1, LibreSSL 2.6.5',
        agentHasKeys: true,
        gitSshPath: GIT_SSH,
        gitSshVersionOutput: 'OpenSSH_9.8p1, OpenSSL 3.2.2',
        systemSshPath: SYSTEM32_SSH
      })
    ).toBe(SYSTEM32_SSH)

    expect(
      selectWindowsSystemSsh({
        versionOutput: 'OpenSSH_for_Windows_9.5p1, LibreSSL 3.8.2',
        agentHasKeys: false,
        gitSshPath: GIT_SSH,
        gitSshVersionOutput: 'OpenSSH_9.8p1, OpenSSL 3.2.2',
        systemSshPath: SYSTEM32_SSH
      })
    ).toBe(SYSTEM32_SSH)

    expect(
      selectWindowsSystemSsh({
        versionOutput: 'OpenSSH_for_Windows_7.7p1, LibreSSL 2.6.5',
        agentHasKeys: false,
        gitSshPath: null,
        systemSshPath: SYSTEM32_SSH
      })
    ).toBe(SYSTEM32_SSH)

    // Never switch to another 7.x Git ssh binary
    expect(
      selectWindowsSystemSsh({
        versionOutput: 'OpenSSH_for_Windows_7.7p1, LibreSSL 2.6.5',
        agentHasKeys: false,
        gitSshPath: GIT_SSH,
        gitSshVersionOutput: 'OpenSSH_7.9p1, OpenSSL 1.1.1',
        systemSshPath: SYSTEM32_SSH
      })
    ).toBe(SYSTEM32_SSH)
  })
})

describe('resolveSystemSsh & probeWindowsSystemSsh scenarios', () => {
  afterEach(() => {
    resetSystemSshCacheForTests()
    vi.restoreAllMocks()
  })

  it('switches to Git for Windows ssh.exe on Windows 7.7p1 when ssh-agent holds no keys', async () => {
    const existing = new Set([
      SYSTEM32_SSH.toLowerCase(),
      SYSTEM32_SSH_ADD.toLowerCase(),
      GIT_SSH.toLowerCase()
    ])
    const runCommand = vi.fn(
      async (program: string, args: readonly string[], timeoutMs: number) => {
        expect(timeoutMs).toBe(WINDOWS_SSH_PROBE_TIMEOUT_MS)
        if (program === SYSTEM32_SSH && args[0] === '-V') {
          return cmdResult({ stderr: 'OpenSSH_for_Windows_7.7p1, LibreSSL 2.6.5\r\n' })
        }
        if (program === SYSTEM32_SSH_ADD && args[0] === '-l') {
          return cmdResult({ code: 1, stderr: 'The agent has no identities.\r\n' })
        }
        if (program === GIT_SSH && args[0] === '-V') {
          return cmdResult({ stderr: 'OpenSSH_9.8p1, OpenSSL 3.2.2\r\n' })
        }
        return cmdResult({ code: 1 })
      }
    )

    const resolved = await resolveSystemSsh({
      platform: 'win32',
      env: WIN_ENV,
      isFile: async (p) => existing.has(p.toLowerCase()),
      runCommand
    })

    expect(resolved).toBe(GIT_SSH)
    expect(runCommand).toHaveBeenCalledWith(SYSTEM32_SSH, ['-V'], WINDOWS_SSH_PROBE_TIMEOUT_MS)
    expect(runCommand).toHaveBeenCalledWith(SYSTEM32_SSH_ADD, ['-l'], WINDOWS_SSH_PROBE_TIMEOUT_MS)
    expect(runCommand).toHaveBeenCalledWith(GIT_SSH, ['-V'], WINDOWS_SSH_PROBE_TIMEOUT_MS)
  })

  it('keeps System32 ssh.exe on Windows 7.7p1 when Windows ssh-agent has active keys', async () => {
    const existing = new Set([
      SYSTEM32_SSH.toLowerCase(),
      SYSTEM32_SSH_ADD.toLowerCase(),
      GIT_SSH.toLowerCase()
    ])
    const runCommand = vi.fn(async (program: string, args: readonly string[]) => {
      if (program === SYSTEM32_SSH && args[0] === '-V') {
        return cmdResult({ stderr: 'OpenSSH_for_Windows_7.7p1, LibreSSL 2.6.5\r\n' })
      }
      if (program === SYSTEM32_SSH_ADD && args[0] === '-l') {
        return cmdResult({ code: 0, stdout: '256 SHA256:testkeyhash user@pc (ED25519)\r\n' })
      }
      if (program === GIT_SSH && args[0] === '-V') {
        return cmdResult({ stderr: 'OpenSSH_9.8p1, OpenSSL 3.2.2\r\n' })
      }
      return cmdResult({ code: 1 })
    })

    const resolved = await resolveSystemSsh({
      platform: 'win32',
      env: WIN_ENV,
      isFile: async (p) => existing.has(p.toLowerCase()),
      runCommand
    })

    expect(resolved).toBe(SYSTEM32_SSH)
  })

  it('keeps System32 ssh.exe on Windows 8.x and 9.x without probing ssh-add or Git', async () => {
    for (const versionLine of [
      'OpenSSH_for_Windows_8.1p1, LibreSSL 3.0.2',
      'OpenSSH_for_Windows_9.5p1, LibreSSL 3.8.2'
    ]) {
      const existing = new Set([SYSTEM32_SSH.toLowerCase(), GIT_SSH.toLowerCase()])
      const runCommand = vi.fn(async (program: string, args: readonly string[]) => {
        if (program === SYSTEM32_SSH && args[0] === '-V') {
          return cmdResult({ stderr: `${versionLine}\r\n` })
        }
        return cmdResult({ code: 1 })
      })

      const resolved = await resolveSystemSsh({
        platform: 'win32',
        env: WIN_ENV,
        isFile: async (p) => existing.has(p.toLowerCase()),
        runCommand
      })

      expect(resolved).toBe(SYSTEM32_SSH)
      expect(runCommand).toHaveBeenCalledTimes(1)
    }
  })

  it('discovers custom-installed Git ssh.exe via where.exe git fallback on Windows 7.7p1', async () => {
    const customGitSsh = 'D:\\CustomTools\\Git\\usr\\bin\\ssh.exe'
    const existing = new Set([
      SYSTEM32_SSH.toLowerCase(),
      SYSTEM32_SSH_ADD.toLowerCase(),
      customGitSsh.toLowerCase()
    ])
    const runCommand = vi.fn(async (program: string, args: readonly string[]) => {
      if (program === SYSTEM32_SSH && args[0] === '-V') {
        return cmdResult({ stderr: 'OpenSSH_for_Windows_7.7p1, LibreSSL 2.6.5\r\n' })
      }
      if (program === 'where.exe' && args[0] === 'git') {
        return cmdResult({ code: 0, stdout: 'D:\\CustomTools\\Git\\cmd\\git.exe\r\n' })
      }
      if (program === SYSTEM32_SSH_ADD && args[0] === '-l') {
        return cmdResult({ code: 2, stderr: 'Error connecting to agent\r\n' })
      }
      if (program === customGitSsh && args[0] === '-V') {
        return cmdResult({ stderr: 'OpenSSH_9.9p1, OpenSSL 3.2.3\r\n' })
      }
      return cmdResult({ code: 1 })
    })

    const resolved = await resolveSystemSsh({
      platform: 'win32',
      env: WIN_ENV,
      isFile: async (p) => existing.has(p.toLowerCase()),
      runCommand
    })

    expect(resolved).toBe(customGitSsh)
  })

  it('fails safe to System32 ssh.exe when ssh-add -l or ssh -V times out', async () => {
    const existing = new Set([
      SYSTEM32_SSH.toLowerCase(),
      SYSTEM32_SSH_ADD.toLowerCase(),
      GIT_SSH.toLowerCase()
    ])
    const probeTimedOutAgent = await probeWindowsSystemSsh(SYSTEM32_SSH, {
      env: WIN_ENV,
      isFile: async (p) => existing.has(p.toLowerCase()),
      runCommand: async (program, args) => {
        if (program === SYSTEM32_SSH && args[0] === '-V') {
          return cmdResult({ stderr: 'OpenSSH_for_Windows_7.7p1, LibreSSL 2.6.5\r\n' })
        }
        if (program === SYSTEM32_SSH_ADD) {
          return cmdResult({ code: null, timedOut: true })
        }
        return cmdResult({ stderr: 'OpenSSH_9.8p1, OpenSSL 3.2.2\r\n' })
      }
    })
    expect(selectWindowsSystemSsh(probeTimedOutAgent)).toBe(SYSTEM32_SSH)

    const probeTimedOutVersion = await probeWindowsSystemSsh(SYSTEM32_SSH, {
      env: WIN_ENV,
      isFile: async (p) => existing.has(p.toLowerCase()),
      runCommand: async () => cmdResult({ code: null, timedOut: true })
    })
    expect(selectWindowsSystemSsh(probeTimedOutVersion)).toBe(SYSTEM32_SSH)
  })

  it('always honors explicit ORCA_SYSTEM_SSH_PATH without running probes', async () => {
    const runCommand = vi.fn()
    const customPath = 'D:\\MyCustomOpenSSH\\ssh.exe'
    const resolved = await resolveSystemSsh({
      platform: 'win32',
      env: { ...WIN_ENV, ORCA_SYSTEM_SSH_PATH: customPath },
      runCommand
    })
    expect(resolved).toBe(customPath)
    expect(runCommand).not.toHaveBeenCalled()

    const prev = process.env.ORCA_SYSTEM_SSH_PATH
    process.env.ORCA_SYSTEM_SSH_PATH = customPath
    try {
      expect(findSystemSsh()).toBe(customPath)
    } finally {
      if (prev === undefined) {
        delete process.env.ORCA_SYSTEM_SSH_PATH
      } else {
        process.env.ORCA_SYSTEM_SSH_PATH = prev
      }
    }
  })

  it('leaves non-Windows platforms completely unchanged and never runs Windows probes', async () => {
    const runCommand = vi.fn()
    const resolvedMac = await resolveSystemSsh({
      platform: 'darwin',
      env: { PATH: '/usr/local/bin:/usr/bin' },
      isFile: async (p) => p === '/usr/bin/ssh',
      runCommand
    })
    expect(resolvedMac).toBe('/usr/bin/ssh')
    expect(runCommand).not.toHaveBeenCalled()

    const resolvedLinux = await resolveSystemSsh({
      platform: 'linux',
      env: { PATH: '/opt/custom/bin' },
      isFile: async (p) => p === '/opt/custom/bin/ssh',
      runCommand
    })
    expect(resolvedLinux).toBe('/opt/custom/bin/ssh')
    expect(runCommand).not.toHaveBeenCalled()
  })

  it('memoizes the default-environment Windows probe and serves cached results synchronously', async () => {
    resetSystemSshCacheForTests()
    const first = await resolveSystemSsh()
    const second = await resolveSystemSsh()
    expect(second).toBe(first)
    if (process.platform === 'win32' && first !== null) {
      expect(findSystemSsh()).toBe(first)
    }
  })

  it('expires windowsSshCache after bounded TTL so post-launch ssh-add keys are picked up without restart', async () => {
    expect(WINDOWS_SSH_CACHE_TTL_MS).toBe(60_000)
    let now = 10_000
    let agentLoadedKey = false
    const cache = createWindowsSystemSshCache(WINDOWS_SSH_CACHE_TTL_MS, () => now)
    const existing = new Set([
      SYSTEM32_SSH.toLowerCase(),
      SYSTEM32_SSH_ADD.toLowerCase(),
      GIT_SSH.toLowerCase()
    ])
    const runProbe = vi.fn(async () => {
      const probe = await probeWindowsSystemSsh(SYSTEM32_SSH, {
        env: WIN_ENV,
        isFile: async (p) => existing.has(p.toLowerCase()),
        runCommand: async (program, args) => {
          if (program === SYSTEM32_SSH && args[0] === '-V') {
            return cmdResult({ stderr: 'OpenSSH_for_Windows_7.7p1, LibreSSL 2.6.5\r\n' })
          }
          if (program === SYSTEM32_SSH_ADD && args[0] === '-l') {
            return agentLoadedKey
              ? cmdResult({ code: 0, stdout: '256 SHA256:freshkey user@pc (ED25519)\r\n' })
              : cmdResult({ code: 1, stderr: 'The agent has no identities.\r\n' })
          }
          return cmdResult({ stderr: 'OpenSSH_9.8p1, OpenSSL 3.2.2\r\n' })
        }
      })
      return selectWindowsSystemSsh(probe)
    })

    // 1. Cold start without agent keys -> prefers Git ssh.exe.
    expect(await cache.resolve(WIN_ENV, runProbe)).toBe(GIT_SSH)
    expect(runProbe).toHaveBeenCalledTimes(1)
    expect(cache.peek(WIN_ENV)).toMatchObject({ hasValue: true, value: GIT_SSH, expired: false })

    // 2. Within TTL -> cached result reused without re-probing.
    now += 30_000
    expect(await cache.resolve(WIN_ENV, runProbe)).toBe(GIT_SSH)
    expect(runProbe).toHaveBeenCalledTimes(1)

    // 3. User runs `ssh-add` after launch and TTL expires -> re-probes and switches back to System32 ssh.exe!
    agentLoadedKey = true
    now += 30_001
    expect(cache.peek(WIN_ENV)).toMatchObject({ hasValue: true, value: GIT_SSH, expired: true })
    expect(await cache.resolve(WIN_ENV, runProbe)).toBe(SYSTEM32_SSH)
    expect(runProbe).toHaveBeenCalledTimes(2)
    expect(cache.peek(WIN_ENV)).toMatchObject({
      hasValue: true,
      value: SYSTEM32_SSH,
      expired: false
    })
  })

  it('wires resolveSystemSsh() across async SSH command, file-transfer, port-forward, and loopback-admission entrypoints', async () => {
    const fs = await import('node:fs')
    const path = await import('node:path')
    const baseDir = import.meta.dirname
    const expectedFiles = [
      'system-ssh-command.ts',
      'file-transfer/system-ssh-file-transfer.ts',
      'forwarding/system-ssh-forward-process.ts',
      'forwarding/system-ssh-loopback-route-admission.ts'
    ]
    for (const rel of expectedFiles) {
      const source = fs.readFileSync(path.join(baseDir, rel), 'utf8')
      expect(source, `${rel} must await resolveSystemSsh()`).toContain('resolveSystemSsh()')
    }
    const { admitSystemSshLoopbackRoute } = await import(
      './forwarding/system-ssh-loopback-route-admission'
    )
    const { spawnSystemSshCommandAsync } = await import('./system-ssh-command')
    const prevOverride = process.env.ORCA_SYSTEM_SSH_PATH
    process.env.ORCA_SYSTEM_SSH_PATH = 'C:\\NonExistent\\resolved-by-async-ssh.exe'
    try {
      const admission = await admitSystemSshLoopbackRoute(
        {
          id: 't1',
          label: 't1',
          host: 'example.com',
          port: 22,
          username: 'u',
          source: 'manual'
        },
        {}
      )
      expect(admission.admitted).toBe(false)
      expect(typeof spawnSystemSshCommandAsync).toBe('function')
    } finally {
      if (prevOverride === undefined) {
        delete process.env.ORCA_SYSTEM_SSH_PATH
      } else {
        process.env.ORCA_SYSTEM_SSH_PATH = prevOverride
      }
    }
  })
})
