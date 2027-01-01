import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { BotToolServer } from '../../../../shared/bot-tools'
import { botToolProblems, type BotToolsHome } from '../../../bots/bot-tools-host'
import {
  validateLocalMcpServer,
  validateLocalMcpServers
} from '../../../bots/bot-tools-local-validation'
import { botToolsPath } from '../../../bots/bot-tools-file'
import { resolveHostMcpServerProblems } from './mcp-servers-problems'

const dirs: string[] = []
function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  dirs.push(dir)
  return dir
}

afterEach(() => {
  vi.restoreAllMocks()
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('validateLocalMcpServer / validateLocalMcpServers', () => {
  it('validates HTTP URL syntax, protocol, credentials, and headers without network calls', async () => {
    expect(
      await validateLocalMcpServer({
        name: 'valid-http',
        url: 'https://mcp.example.com/v1',
        transport: 'http',
        headers: { Authorization: 'Bearer tok' }
      })
    ).toBeNull()

    expect(
      await validateLocalMcpServer({
        name: 'bad-url',
        url: 'not-a-valid-url',
        transport: 'http'
      })
    ).toEqual({ kind: 'failed', detail: 'Invalid MCP server URL.' })

    expect(
      await validateLocalMcpServer({
        name: 'bad-scheme',
        url: 'ftp://mcp.example.com/v1',
        transport: 'http'
      })
    ).toEqual({ kind: 'failed', detail: 'MCP server URL must use http:// or https://.' })

    expect(
      await validateLocalMcpServer({
        name: 'embedded-cred',
        url: 'https://user:secret@mcp.example.com/v1',
        transport: 'http'
      })
    ).toEqual({ kind: 'failed', detail: 'MCP server URL must not embed credentials.' })

    expect(
      await validateLocalMcpServer({
        name: 'bad-header',
        url: 'https://mcp.example.com/v1',
        transport: 'http',
        headers: { 'Bad Header Name': 'val' }
      })
    ).toEqual({ kind: 'failed', detail: 'Invalid HTTP header configuration.' })
  })

  it('validates stdio command executability, runner args, and env syntax without spawning commands', async () => {
    const binDir = tempDir('mcp-bin-')
    const executableName = process.platform === 'win32' ? 'fake-mcp.cmd' : 'fake-mcp'
    const executablePath = join(binDir, executableName)
    writeFileSync(executablePath, process.platform === 'win32' ? '@echo off\r\n' : '#!/bin/sh\n')
    if (process.platform !== 'win32') {
      chmodSync(executablePath, 0o755)
    }

    const runnerName = process.platform === 'win32' ? 'npx.cmd' : 'npx'
    const runnerPath = join(binDir, runnerName)
    writeFileSync(runnerPath, process.platform === 'win32' ? '@echo off\r\n' : '#!/bin/sh\n')
    if (process.platform !== 'win32') {
      chmodSync(runnerPath, 0o755)
    }

    const env: NodeJS.ProcessEnv = {
      PATH: binDir,
      PATHEXT: '.COM;.EXE;.BAT;.CMD'
    }

    // Bare command found on PATH passes
    expect(
      await validateLocalMcpServer(
        { name: 'ok-stdio', command: 'fake-mcp', args: ['--serve'] },
        { env }
      )
    ).toBeNull()

    // Explicit path executable passes
    expect(
      await validateLocalMcpServer({ name: 'ok-abs', command: executablePath, args: [] }, { env })
    ).toBeNull()

    // Missing command on PATH fails with actionable message
    expect(
      await validateLocalMcpServer(
        { name: 'missing-cmd', command: 'nonexistent-mcp-binary-xyz', args: [] },
        { env }
      )
    ).toEqual({
      kind: 'failed',
      detail: 'Command not found on PATH: nonexistent-mcp-binary-xyz'
    })

    // Runner like npx with missing arguments fails
    expect(
      await validateLocalMcpServer({ name: 'bare-npx', command: 'npx', args: [] }, { env })
    ).toEqual({
      kind: 'failed',
      detail: 'Command "npx" is missing required MCP server arguments.'
    })

    // Invalid env variable syntax fails and does not leak secret value
    const badEnvServer: BotToolServer = {
      name: 'bad-env',
      command: 'fake-mcp',
      args: [],
      env: { '123-INVALID': 'super-secret-token-999' }
    }
    const envProblem = await validateLocalMcpServer(badEnvServer, { env })
    expect(envProblem).toEqual({
      kind: 'failed',
      detail: 'Invalid environment variable configuration.'
    })
    expect(envProblem?.detail).not.toContain('super-secret-token-999')

    // Batch validation collects only broken servers
    const batch = await validateLocalMcpServers(
      [
        { name: 'ok', command: 'fake-mcp', args: [] },
        { name: 'broken', command: 'missing-bin-xyz', args: [] }
      ],
      { env }
    )
    expect([...batch.keys()]).toEqual(['broken'])
  })

  it('rejects Windows UNC/device commands and UNC/relative PATH entries without touching fs (SEC-H2)', async () => {
    const isRunnable = vi.fn(async () => true)
    for (const badCmd of [
      '\\\\evil-smb\\share\\mcp.exe',
      '//evil-smb/share/mcp.exe',
      '\\\\?\\C:\\Windows\\System32\\cmd.exe',
      '\\\\.\\pipe\\mcp'
    ]) {
      const problem = await validateLocalMcpServer(
        { name: 'unc-cmd', command: badCmd, args: [] },
        { platform: 'win32', env: { PATH: 'C:\\Windows\\System32' }, isRunnable }
      )
      expect(problem).toEqual({
        kind: 'failed',
        detail: 'UNC or Windows device paths are not allowed for MCP commands.'
      })
    }
    expect(isRunnable).not.toHaveBeenCalled()

    const uncPathProblem = await validateLocalMcpServer(
      {
        name: 'unc-path',
        command: 'my-mcp',
        args: [],
        env: { PATH: '\\\\evil-smb\\bin;//evil-smb/bin;\\\\.\\pipe;.\\relative;relative\\dir' }
      },
      { platform: 'win32', env: { Path: 'C:\\Safe' }, isRunnable }
    )
    expect(uncPathProblem).toEqual({
      kind: 'failed',
      detail: 'Command not found on PATH: my-mcp'
    })
    expect(isRunnable).not.toHaveBeenCalled()
  })

  it('caps PATH x PATHEXT probes (<= 256) and ignores untrusted server.env.PATHEXT (SEC-H2)', async () => {
    const probed: string[] = []
    const isRunnable = vi.fn(async (_platform: NodeJS.Platform, candidate: string) => {
      probed.push(candidate)
      return false
    })
    const hugePath = Array.from({ length: 200 }, (_, i) => `C:\\Dir${i}`).join(';')
    const untrustedPathext = Array.from({ length: 50 }, (_, i) => `.EVIL${i}`).join(';')

    await validateLocalMcpServer(
      {
        name: 'dos-server',
        command: 'missing-tool',
        args: [],
        env: { PATH: hugePath, PATHEXT: untrustedPathext }
      },
      {
        platform: 'win32',
        env: { Path: 'C:\\Host', PATHEXT: '.EXE;.CMD;.BAT;.COM;.PS1' },
        isRunnable
      }
    )

    expect(isRunnable.mock.calls.length).toBeLessThanOrEqual(256)
    expect(probed.some((candidate) => candidate.includes('.EVIL'))).toBe(false)
  })

  it('lets server.env.PATH override mixed-case host env.Path on win32 (BUG-H5)', async () => {
    const isRunnable = vi.fn(
      async (_platform: NodeJS.Platform, candidate: string) =>
        candidate === 'D:\\CustomBin\\my-mcp.EXE'
    )
    const problem = await validateLocalMcpServer(
      {
        name: 'custom-path',
        command: 'my-mcp',
        args: [],
        env: { PATH: 'D:\\CustomBin' }
      },
      {
        platform: 'win32',
        env: { Path: 'C:\\Windows\\System32', PATHEXT: '.EXE;.CMD' },
        isRunnable
      }
    )

    expect(problem).toBeNull()
    expect(isRunnable).toHaveBeenCalledWith('win32', 'D:\\CustomBin\\my-mcp.EXE')
    expect(isRunnable).not.toHaveBeenCalledWith('win32', 'C:\\Windows\\System32\\my-mcp.EXE')
  })
})

describe('pure Pelago Direct host MCP health-check fallback', () => {
  // The servers here are made up, so none is asked; mcp-servers-check.test.ts asks real ones.
  const look = async () => ({ problems: {}, answered: [] })

  it('validates broken servers via botToolProblems for pelago-direct without external CLIs', async () => {
    const folder = tempDir('pelago-direct-bot-tools-')
    const toolsFile = botToolsPath(folder)
    mkdirSync(dirname(toolsFile), { recursive: true })
    writeFileSync(
      toolsFile,
      JSON.stringify({
        servers: [
          {
            id: 'srv_valid_http',
            name: 'valid-http',
            url: 'https://mcp.example.com/sse',
            transport: 'http'
          },
          {
            id: 'srv_broken_cmd',
            name: 'broken-cmd',
            command: 'definitely-not-installed-mcp-server-98765',
            args: ['--stdio']
          },
          {
            id: 'srv_bare_node',
            name: 'bare-node',
            command: process.execPath,
            args: []
          }
        ]
      })
    )

    const home: BotToolsHome = {
      botId: 'pelago-direct-bot',
      folder,
      signInFolder: join(folder, 'sign-in'),
      otherBotFolders: [],
      agent: 'pelago-direct'
    }

    const problems = await botToolProblems(home)
    expect(problems['valid-http']).toBeUndefined()
    expect(problems['broken-cmd']).toEqual({
      kind: 'failed',
      detail: 'Command not found on PATH: definitely-not-installed-mcp-server-98765'
    })
    expect(problems['bare-node']).toEqual({
      kind: 'failed',
      detail: `Command "${process.execPath}" is missing required MCP server arguments.`
    })
  })

  it('falls back to local pelago-direct validation in resolveHostMcpServerProblems when no external CLI is available', async () => {
    const folder = tempDir('pelago-host-mcp-list-')
    const toolsFile = botToolsPath(folder)
    mkdirSync(dirname(toolsFile), { recursive: true })
    writeFileSync(
      toolsFile,
      JSON.stringify({
        servers: [
          {
            id: 'srv_direct_broken',
            name: 'direct-broken',
            command: 'missing-direct-mcp-binary-12345',
            args: [],
            agentsOff: ['claude', 'codex']
          },
          {
            id: 'srv_direct_ok',
            name: 'direct-ok',
            url: 'https://mcp.example.com/mcp',
            transport: 'http',
            agentsOff: ['claude', 'codex']
          }
        ]
      })
    )

    // Runtime proxy throws when toolsHomeFor tries to resolve claude/codex launch sources.
    const runtimeWithoutExternalCli = new Proxy(
      {},
      {
        get: () => {
          throw new Error('Claude CLI is not installed on this pure Pelago Direct host')
        }
      }
    ) as unknown as Parameters<typeof resolveHostMcpServerProblems>[0]['runtime']

    const { problems } = await resolveHostMcpServerProblems({
      runtime: runtimeWithoutExternalCli,
      requestedAgent: undefined,
      remote: false,
      only: null,
      folder,
      signal: new AbortController().signal,
      deps: { look }
    })

    expect(problems).toEqual({
      srv_direct_broken: {
        kind: 'failed',
        detail: 'Command not found on PATH: missing-direct-mcp-binary-12345'
      }
    })
  })

  it('propagates real CLI probe errors instead of masking them as empty problems (BUG-M7)', async () => {
    const folder = tempDir('pelago-host-mcp-cli-fail-')
    const toolsFile = botToolsPath(folder)
    mkdirSync(dirname(toolsFile), { recursive: true })
    writeFileSync(
      toolsFile,
      JSON.stringify({
        servers: [
          {
            id: 'srv_claude_1',
            name: 'claude-tool',
            url: 'https://mcp.example.com/mcp',
            transport: 'http'
          }
        ]
      })
    )

    const fakeCliHome: BotToolsHome = {
      botId: 'host-list',
      folder,
      signInFolder: join(folder, 'sign-in'),
      otherBotFolders: [],
      agent: 'claude',
      command: 'claude',
      prefixArgs: [],
      env: {},
      accountHome: null
    }
    const cliFailure = new Error('Claude Code could not check the tools.')
    const runtimeStub = {} as Parameters<typeof resolveHostMcpServerProblems>[0]['runtime']

    // Real CLI failure when cliAvailable === true must propagate even when requestedAgent is omitted
    await expect(
      resolveHostMcpServerProblems({
        runtime: runtimeStub,
        requestedAgent: undefined,
        remote: false,
        only: null,
        folder,
        signal: new AbortController().signal,
        deps: {
          toolsHomeFor: async () => fakeCliHome,
          isCommandRunnable: async () => true,
          botToolProblems: async () => {
            throw cliFailure
          }
        }
      })
    ).rejects.toThrow('Claude Code could not check the tools.')

    // Explicit requestedAgent must propagate even ENOENT probe failures
    const enoentErr = Object.assign(new Error('spawn claude ENOENT'), { code: 'ENOENT' })
    await expect(
      resolveHostMcpServerProblems({
        runtime: runtimeStub,
        requestedAgent: 'claude',
        remote: false,
        only: null,
        folder,
        signal: new AbortController().signal,
        deps: {
          toolsHomeFor: async () => fakeCliHome,
          isCommandRunnable: async () => true,
          botToolProblems: async () => {
            throw enoentErr
          }
        }
      })
    ).rejects.toThrow('spawn claude ENOENT')

    // Unspecified requestedAgent with missing CLI binary ENOENT falls back to local validation
    const { problems: fallbackResult } = await resolveHostMcpServerProblems({
      runtime: runtimeStub,
      requestedAgent: undefined,
      remote: false,
      only: null,
      folder,
      signal: new AbortController().signal,
      deps: {
        toolsHomeFor: async () => fakeCliHome,
        isCommandRunnable: async () => true,
        look,
        botToolProblems: async (home) => {
          if (home.agent === 'claude') {
            throw enoentErr
          }
          return { 'claude-tool': { kind: 'failed', detail: 'local fallback ran' } }
        }
      }
    })
    expect(fallbackResult).toEqual({
      srv_claude_1: { kind: 'failed', detail: 'local fallback ran' }
    })
  })
})
