import { describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  isSafeIsolatedWorkerCheckCommand,
  isSafeSingleGovernedBotCommand,
  isSafeSingleStructuredWorkerCommand,
  parseSafeGovernedCliCommandArgv
} from './pelago-direct-bot-report-command'
import { executeDirectSandboxedTool } from './pelago-direct-tool-runner'
import { DIRECT_SHELL_DENIED_USER_DATA_PATH } from './pelago-direct-shell-env'
import { classifyDirectToolPolicy } from './pelago-direct-tool-policy'
import { refuseUninstalledWorkerAgent } from '../runtime/rpc/methods/orchestration/worker/start/launch/worker-agent-host-preflight'
import * as catalog from './pelago-direct-model-catalog'

describe('P1-3 Pelago Direct worker preflight & governed isolated worktree commands', () => {
  it('allows pelago-direct worker preflight when Model Routing Center is ready and refuses cleanly when unconfigured', async () => {
    const detectSpy = vi.fn().mockResolvedValue({ agents: [] })
    const readySpy = vi.spyOn(catalog, 'isPelagoDirectReady')

    readySpy.mockResolvedValueOnce(true)
    await expect(
      refuseUninstalledWorkerAgent(
        { detectProjectLaunchContext: detectSpy },
        { agent: 'pelago-direct', repoSelector: 'repo-1' }
      )
    ).resolves.toBeUndefined()
    expect(detectSpy).not.toHaveBeenCalled()

    readySpy.mockResolvedValueOnce(false)
    await expect(
      refuseUninstalledWorkerAgent(
        { detectProjectLaunchContext: detectSpy },
        { agent: 'pelago-direct', repoSelector: 'repo-1' }
      )
    ).rejects.toThrow(/Model Routing Center/i)

    readySpy.mockRestore()
  })

  it('allows isolated worker-start and read-only repo/worktree discovery while blocking non-isolated or file-reading flags', () => {
    expect(
      isSafeSingleGovernedBotCommand(
        'pelago orchestration worker-start --worktree new-child --repo demo --agent pelago-direct --spec "Fix add() bug and run tests"'
      )
    ).toBe(true)
    expect(
      isSafeSingleGovernedBotCommand(
        "pelago orchestration worker-start --worktree new-child --repo demo --agent pelago-direct --item 1 --spec 'Fix add(a, b) bug and run tests'"
      )
    ).toBe(true)
    expect(
      isSafeSingleGovernedBotCommand(
        'orca orchestration worker-start --worktree new-top-level --repo demo --agent pelago-direct --spec "Add test"'
      )
    ).toBe(true)
    expect(isSafeSingleGovernedBotCommand('pelago repo list --json')).toBe(true)
    expect(isSafeSingleGovernedBotCommand('pelago worktree ps --repo demo --json')).toBe(true)
    expect(
      isSafeSingleGovernedBotCommand('pelago orchestration worker-show --dispatch D-123 --json')
    ).toBe(true)

    // MUST reject modifying current/existing worktree or using unsafe flags
    expect(
      isSafeSingleGovernedBotCommand(
        'pelago orchestration worker-start --worktree current --repo demo --agent pelago-direct --spec "x"'
      )
    ).toBe(false)
    expect(
      isSafeSingleGovernedBotCommand(
        'pelago orchestration worker-start --worktree wt-existing --agent pelago-direct --spec "x"'
      )
    ).toBe(false)
    expect(
      isSafeSingleGovernedBotCommand(
        'pelago orchestration worker-start --repo demo --agent pelago-direct --spec "x"'
      )
    ).toBe(false)
    expect(
      isSafeSingleGovernedBotCommand(
        'pelago orchestration worker-start --worktree new-child --repo demo --spec-file /etc/passwd'
      )
    ).toBe(false)
    expect(
      isSafeSingleGovernedBotCommand(
        'pelago orchestration worker-start --worktree new-child --repo demo --setup "rm -rf ."'
      )
    ).toBe(false)
    expect(
      isSafeSingleGovernedBotCommand(
        'pelago orchestration worker-start --worktree new-child --repo demo --on remote-host --spec "x"'
      )
    ).toBe(false)
  })

  it('governs structured worker orchestration commands and safe local verification checks', () => {
    const doneCmd =
      'pelago orchestration send --from session:w1 --type worker_done --subject "Fixed bug" --body "Updated math.js and verified tests pass." --task-id T-1 --dispatch-id D-1 --outcome succeeded'
    expect(isSafeSingleStructuredWorkerCommand(doneCmd)).toBe(true)
    expect(parseSafeGovernedCliCommandArgv(doneCmd)?.slice(0, 2)).toEqual(['orchestration', 'send'])

    // Reject arbitrary --to or --body-file from worker
    expect(
      isSafeSingleStructuredWorkerCommand(
        'pelago orchestration send --from session:w1 --to bot:chief --type worker_done --subject "x" --body "y"'
      )
    ).toBe(false)
    expect(
      isSafeSingleStructuredWorkerCommand(
        'pelago orchestration send --from session:w1 --type worker_done --subject "x" --body-file /etc/passwd'
      )
    ).toBe(false)

    // Safe local checks
    expect(isSafeIsolatedWorkerCheckCommand('node --test math.test.js')).toBe(true)
    expect(isSafeIsolatedWorkerCheckCommand('npm test')).toBe(true)
    expect(isSafeIsolatedWorkerCheckCommand('npm run typecheck')).toBe(true)
    expect(isSafeIsolatedWorkerCheckCommand('git status')).toBe(true)
    expect(isSafeIsolatedWorkerCheckCommand('git diff')).toBe(true)
    expect(isSafeIsolatedWorkerCheckCommand('git add math.js')).toBe(true)
    expect(isSafeIsolatedWorkerCheckCommand('git commit -m "fix add bug"')).toBe(true)

    // Unsafe shell commands & argument injection vectors MUST be rejected
    expect(isSafeIsolatedWorkerCheckCommand('git push origin main')).toBe(false)
    expect(isSafeIsolatedWorkerCheckCommand('git -c core.sshCommand=evil status')).toBe(false)
    expect(isSafeIsolatedWorkerCheckCommand('git diff --no-index /etc/passwd a.txt')).toBe(false)
    expect(isSafeIsolatedWorkerCheckCommand('git diff --output=/tmp/x')).toBe(false)
    expect(isSafeIsolatedWorkerCheckCommand('git branch -D main')).toBe(false)
    expect(isSafeIsolatedWorkerCheckCommand('git commit -F /etc/passwd')).toBe(false)
    expect(isSafeIsolatedWorkerCheckCommand('node -e "process.exit(1)"')).toBe(false)
    expect(isSafeIsolatedWorkerCheckCommand('node --test --eval="process.exit(1)"')).toBe(false)
    expect(isSafeIsolatedWorkerCheckCommand('node --test --require=./evil.js')).toBe(false)
    expect(isSafeIsolatedWorkerCheckCommand('node --test ../outside.test.js')).toBe(false)
    expect(isSafeIsolatedWorkerCheckCommand('go test -exec "sh -c id" ./...')).toBe(false)
    expect(isSafeIsolatedWorkerCheckCommand('cargo test --config build.rustc=evil')).toBe(false)
    expect(isSafeIsolatedWorkerCheckCommand('pytest -o addopts=evil')).toBe(false)
    expect(isSafeIsolatedWorkerCheckCommand('npx vitest run')).toBe(false)
    expect(isSafeIsolatedWorkerCheckCommand('npm test -- --config=/tmp/evil.js')).toBe(false)
    expect(isSafeIsolatedWorkerCheckCommand('npm test && rm -rf .')).toBe(false)
    expect(isSafeIsolatedWorkerCheckCommand('curl https://example.com')).toBe(false)

    // Non-pelago-direct agents and empty quoted flag values MUST be blocked in bot auto-allow
    expect(
      isSafeSingleGovernedBotCommand(
        'pelago orchestration worker-start --worktree new-child --repo demo --agent claude --spec "x"'
      )
    ).toBe(false)
    expect(
      isSafeSingleGovernedBotCommand(
        'pelago orchestration worker-start --worktree new-child --repo demo --agent pelago-direct --spec ""'
      )
    ).toBe(false)

    // Policy verdict for verified structured worker vs ordinary session
    const workerVerdict = classifyDirectToolPolicy(
      'run_shell',
      { command: 'node --test math.test.js' },
      {
        permissionMode: 'accept-edits',
        interactionMode: 'default',
        readOnlyMode: null,
        alwaysAllowed: new Set(),
        isBotSession: false,
        isStructuredWorkerSession: true,
        actsForOwner: true
      }
    )
    expect(workerVerdict.decision).toBe('allow')

    const ordinaryVerdict = classifyDirectToolPolicy(
      'run_shell',
      { command: 'node --test math.test.js' },
      {
        permissionMode: 'accept-edits',
        interactionMode: 'default',
        readOnlyMode: null,
        alwaysAllowed: new Set(),
        isBotSession: false,
        isStructuredWorkerSession: false,
        actsForOwner: true
      }
    )
    const workerEditVerdict = classifyDirectToolPolicy(
      'edit_file',
      { path: 'math.js', old_text: 'a - b', new_text: 'a + b' },
      {
        permissionMode: 'ask',
        interactionMode: 'default',
        readOnlyMode: null,
        alwaysAllowed: new Set(),
        isBotSession: false,
        isStructuredWorkerSession: true,
        actsForOwner: true
      }
    )
    expect(workerEditVerdict.decision).toBe('allow')

    const workerDeleteVerdict = classifyDirectToolPolicy(
      'delete_file',
      { path: 'math.js' },
      {
        permissionMode: 'ask',
        interactionMode: 'default',
        readOnlyMode: null,
        alwaysAllowed: new Set(),
        isBotSession: false,
        isStructuredWorkerSession: true,
        actsForOwner: true
      }
    )
    expect(workerDeleteVerdict.decision).toBe('ask')

    expect(ordinaryVerdict.decision).toBe('ask')
  })

  it('strips ambient Pelago RPC/CLI auth from non-orchestration worker shell commands', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pelago-worker-env-'))
    try {
      const cmd =
        process.platform === 'win32'
          ? 'node -e "console.log(JSON.stringify({u:process.env.ORCA_USER_DATA_PATH,t:process.env.ORCA_BOT_TOOLS_TOKEN||null}))"'
          : 'node -e \'console.log(JSON.stringify({u:process.env.ORCA_USER_DATA_PATH,t:process.env.ORCA_BOT_TOOLS_TOKEN||null}))\''
      const out = await executeDirectSandboxedTool(
        'run_shell',
        { command: cmd },
        {
          launchDirectory: dir,
          sessionId: 'sess-worker-auth-strip',
          isStructuredWorkerSession: true,
          spawnToken: 'spawn-secret-token',
          botToolsToken: 'bot-secret-token'
        }
      )
      expect(out.isError).toBe(false)
      const jsonLine = out.text.split(/\r?\n/).find((line) => line.trim().startsWith('{'))
      expect(jsonLine).toBeTruthy()
      const envProbe = JSON.parse(jsonLine!) as { u: string; t: string | null }
      expect(envProbe.t).toBeNull()
      expect(
        envProbe.u === DIRECT_SHELL_DENIED_USER_DATA_PATH || envProbe.u.endsWith('_denied')
      ).toBe(true)
      expect(out.text).not.toContain('bot-secret-token')
      expect(out.text).not.toContain('spawn-secret-token')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
