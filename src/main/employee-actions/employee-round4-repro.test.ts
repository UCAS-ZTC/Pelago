// Round 4 reproduction & regression tests:
// 1) git -C / cd && git push inside writable folders + local-folder remote display name
// 2) Read-only git content commands on Antigravity & Codex (preflight allow / secret refuse with pathspec / fallback)
// 3) PowerShell read-only commands consistency across Pelago Direct, Antigravity, and Codex
// 5) Engine-supplied reason extraction for Antigravity & Codex approval sheets
import { execFileSync } from 'node:child_process'
import { mkdir, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { readAcpEmployeeAction } from '../acp/requests/acp-employee-action-reader'
import { buildApprovalRequestPrompt } from '../bots/pelago-org/pelago-approval-request-prompt'
import { matchOwnerSaidSo } from '../bots/pelago-org/pelago-owner-said-so'
import { readCodexEmployeeAction } from '../codex/structured/prompts/codex-employee-action-reader'
import { CODEX_COMMAND_APPROVAL_METHOD } from '../codex/structured/prompts/codex-prompt-registry'
import { buildImBoundaryGovernanceCard } from '../im-bridge/im-bridge-boundary-card'
import { imCopy } from '../im-bridge/im-bridge-i18n'
import { classifyApprovalBoundary } from '../pelago-direct/pelago-direct-approval-boundary'
import { resolveGitPushRepoContext } from '../pelago-direct/pelago-direct-git-push-context'
import { standingApprovalOf } from '../pelago-direct/pelago-direct-standing-approval'
import { resolveStandingCallScope } from '../pelago-direct/pelago-direct-standing-scope-resolve'
import type { EmployeeActionAnswer } from './employee-action'
import { createEngineBench, type EngineBench } from './employee-engines.test-fixture'

function git(cwd: string, args: string[]): void {
  execFileSync('git', args, {
    cwd,
    stdio: 'pipe',
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'Test',
      GIT_AUTHOR_EMAIL: 'test@example.com',
      GIT_COMMITTER_NAME: 'Test',
      GIT_COMMITTER_EMAIL: 'test@example.com'
    }
  })
}

async function initRepoWithLocalRemote(repoDir: string, remoteDir: string): Promise<void> {
  await mkdir(remoteDir, { recursive: true })
  await mkdir(repoDir, { recursive: true })
  git(remoteDir, ['init', '--bare'])
  git(repoDir, ['init', '-b', 'dev'])
  await writeFile(join(repoDir, 'app.ts'), 'export const v = 1\n')
  git(repoDir, ['add', 'app.ts'])
  git(repoDir, ['commit', '-m', 'init'])
  git(repoDir, ['remote', 'add', 'origin', remoteDir])
  git(repoDir, ['push', '-u', 'origin', 'dev'])
  await writeFile(join(repoDir, 'app.ts'), 'export const v = 2\n')
  git(repoDir, ['add', 'app.ts'])
  git(repoDir, ['commit', '-m', 'update'])
}

async function askAllThreeCommand(bench: EngineBench, command: string) {
  const direct = await bench.askDirect('run_shell', { command })
  const acp = await bench.askAcp({ kind: 'execute', rawInput: { command } })
  const codex = await bench.askCodex(
    { type: 'commandExecution', command },
    { method: CODEX_COMMAND_APPROVAL_METHOD, params: { command } }
  )
  return { direct, acp, codex }
}

async function askDeskDirect(bench: EngineBench, command: string, cwd?: string): Promise<EmployeeActionAnswer> {
  return bench.desk.answer({
    sessionId: 'chat-1',
    turnId: 'turn-1',
    engine: 'Codex',
    generation: 'g1',
    callId: `call-${Math.random()}`,
    folder: bench.home,
    permission: 'accept-edits',
    action: { kind: 'command', command, ...(cwd ? { cwd } : {}) },
    signal: new AbortController().signal
  })
}

describe('Round 4 issue 1: git -C and cd && git push inside writable folder + local remote display', () => {
  it('treats git -C <own-repo> push, stacked -C, and cd <own-repo> && git push identically to plain push and names local remote folder', async () => {
    const bench = await createEngineBench()
    try {
      const qaRemote = join(bench.root, 'qa-remote')
      const nestedRemote = join(bench.root, 'nested-remote')
      const outsideRemote = join(bench.root, 'outside-remote')
      const qaRepo = join(bench.home, 'qa-repo')
      const nestedRepo = join(bench.home, 'sub', 'nested-repo')
      const outsideRepo = join(bench.root, 'outside-repo')
      await initRepoWithLocalRemote(qaRepo, qaRemote)
      await initRepoWithLocalRemote(nestedRepo, nestedRemote)
      await initRepoWithLocalRemote(outsideRepo, outsideRemote)

      const baseCtx = bench.context()
      const plainGitCtx = await resolveGitPushRepoContext(bench.home, 'qa-repo')
      const plain = classifyApprovalBoundary({
        toolName: 'run_shell',
        action: 'exec.shell',
        args: { command: 'git push origin dev', cwd: 'qa-repo' },
        command: 'git push origin dev',
        cwd: 'qa-repo',
        filePath: null,
        fileIrreversible: false,
        governancePolicy: 'balanced',
        scope: baseCtx,
        gitContext: plainGitCtx
      })
      expect(plain.matterScope).not.toBeNull()
      expect(plain.ownerSaidSoRequest).not.toBeNull()
      expect(plain.boundaryTarget).toContain('qa-remote')
      expect(plain.boundaryTarget).not.toBe('origin')

      // Relative `git -C qa-repo push origin dev` across all 3 engines gets the same non-null matter key!
      const relCmd = 'git -C qa-repo push origin dev'
      const absCmd = `git -C "${qaRepo}" push origin dev`
      const stackedCmd = 'git -C sub -C nested-repo push origin dev'
      const cdCmd = 'cd qa-repo && git push origin dev'

      bench.sheets.length = 0
      const relRes = await askAllThreeCommand(bench, relCmd)
      expect(relRes).toEqual({ direct: 'sheet', acp: 'sheet', codex: 'sheet' })
      expect(bench.sheets.map((s) => s.matter)).toEqual([
        plain.matterScope!.key,
        plain.matterScope!.key,
        plain.matterScope!.key
      ])

      bench.sheets.length = 0
      const absRes = await askAllThreeCommand(bench, absCmd)
      expect(absRes).toEqual({ direct: 'sheet', acp: 'sheet', codex: 'sheet' })
      expect(bench.sheets.map((s) => s.matter)).toEqual([
        plain.matterScope!.key,
        plain.matterScope!.key,
        plain.matterScope!.key
      ])

      bench.sheets.length = 0
      const cdRes = await askAllThreeCommand(bench, cdCmd)
      expect(cdRes).toEqual({ direct: 'sheet', acp: 'sheet', codex: 'sheet' })
      expect(bench.sheets.map((s) => s.matter)).toEqual([
        plain.matterScope!.key,
        plain.matterScope!.key,
        plain.matterScope!.key
      ])

      // Stacked -C resolves sequentially inside writable folder and is NOT standalone.
      bench.sheets.length = 0
      const stackedRes = await askAllThreeCommand(bench, stackedCmd)
      expect(stackedRes).toEqual({ direct: 'sheet', acp: 'sheet', codex: 'sheet' })
      expect(bench.sheets[0]?.matter).toBeTruthy()
      expect(bench.sheets[0]?.matter).toBe(bench.sheets[1]?.matter)
      expect(bench.sheets[1]?.matter).toBe(bench.sheets[2]?.matter)

      // Owner-said-so works identically for `git -C qa-repo push origin dev`.
      const relGitCtx = await resolveGitPushRepoContext(bench.home, undefined, {
        command: relCmd,
        scope: baseCtx
      })
      const relClassified = classifyApprovalBoundary({
        toolName: 'run_shell',
        action: 'exec.shell',
        args: { command: relCmd },
        command: relCmd,
        filePath: null,
        fileIrreversible: false,
        governancePolicy: 'balanced',
        scope: baseCtx,
        gitContext: relGitCtx
      })
      expect(relClassified.boundaryTarget).toBe('qa-remote')
      expect(relClassified.ownerSaidSoRequest).not.toBeNull()
      const ownerMatch = matchOwnerSaidSo(
        [{ messageId: 'u-1', sessionId: 'chat-1', text: '把 qa-repo 推送到 dev 分支' }],
        relClassified.ownerSaidSoRequest!
      )
      expect(ownerMatch).not.toBeNull()

      // Same-matter grant reuse: once the matter key is approved, `git -C` and `cd &&` reuse the grant via standingApprovalOf.
      const approvedMatters = new Set([plain.matterScope!.key])
      const matterBridge = {
        approvedMatterProposalId: async ({ matterScope }: { matterScope: { key: string } }) =>
          approvedMatters.has(matterScope.key) ? 'P-prior-1' : null
      } as never
      for (const reuseCmd of [relCmd, absCmd, cdCmd]) {
        const resolved = await resolveStandingCallScope({
          toolName: 'run_shell',
          args: { command: reuseCmd },
          ctx: baseCtx,
          bridge: matterBridge,
          governancePolicy: 'balanced'
        })
        expect(resolved.matterScope?.key, reuseCmd).toBe(plain.matterScope!.key)
        const standing = await standingApprovalOf({
          bridge: matterBridge,
          sessionId: 'chat-1',
          actsForOwner: true,
          matterScope: resolved.matterScope,
          governancePolicy: 'balanced'
        })
        expect(standing, reuseCmd).toEqual({ approved: true, proposalId: 'P-prior-1' })
      }

      // Symlink inside home pointing to outside repo MUST remain standalone (verified via realpath).
      const linkToOutside = join(bench.home, 'link-outside')
      await symlink(outsideRepo, linkToOutside, 'dir')

      // Outside-writable -C, symlink -C, outside cd && git push, -c, --git-dir, and --work-tree remain standalone.
      for (const standaloneCmd of [
        `git -C "${outsideRepo}" push origin dev`,
        'git -C link-outside push origin dev',
        `cd "${outsideRepo}" && git push origin dev`,
        'git -C qa-repo -c core.sshCommand=echo push origin dev',
        `git --git-dir="${join(qaRepo, '.git')}" push origin dev`,
        `git --work-tree="${qaRepo}" push origin dev`
      ]) {
        bench.sheets.length = 0
        await bench.askDirect('run_shell', { command: standaloneCmd })
        // Asked about on its own, or handed back; never covered by the yes for the plain push.
        expect(bench.sheets[0]?.matter ?? null, standaloneCmd).toBeNull()
      }
    } finally {
      await bench.dispose()
    }
  })
})

describe('Round 4 issue 2: read-only git diff/show/log on Antigravity & Codex', () => {
  it('allows clean git diff/show/log in writable and readable repos, refuses secret-touching ones with pathspec advice, and allows excluded retries', async () => {
    const bench = await createEngineBench()
    try {
      const qaRemote = join(bench.root, 'qa-remote-ro-1')
      const projRemote = join(bench.root, 'qa-remote-ro-2')
      const outsideRemote = join(bench.root, 'qa-remote-ro-3')
      const qaRepo = join(bench.home, 'qa-repo')
      const projRepo = join(bench.project, 'proj-repo')
      const outsideRepo = join(bench.root, 'outside-ro')
      await initRepoWithLocalRemote(qaRepo, qaRemote)
      await initRepoWithLocalRemote(projRepo, projRemote)
      await initRepoWithLocalRemote(outsideRepo, outsideRemote)

      // Unstaged change to ordinary file only.
      await writeFile(join(qaRepo, 'app.ts'), 'export const v = 3\n')
      await writeFile(join(projRepo, 'app.ts'), 'export const v = 3\n')

      for (const cmd of [
        'git -C qa-repo diff',
        'git -C qa-repo show HEAD',
        'git -C qa-repo log -p -1',
        `git -C "${projRepo}" diff`,
        `git -C "${projRepo}" show HEAD`
      ]) {
        const acp = await bench.askAcp({ kind: 'execute', rawInput: { command: cmd } })
        const codex = await bench.askCodex(
          { type: 'commandExecution', command: cmd },
          { method: CODEX_COMMAND_APPROVAL_METHOD, params: { command: cmd } }
        )
        expect({ cmd, acp, codex }).toEqual({ cmd, acp: 'runs', codex: 'runs' })
      }

      // Same for bare `git diff` when cwd is qa-repo.
      const cwdDiff = await askDeskDirect(bench, 'git diff', qaRepo)
      expect(cwdDiff).toEqual({ kind: 'allow' })

      // Now stage/modify a secret file `.env` in qa-repo: must REFUSE (no sheet!) with pathspec advice.
      await writeFile(join(qaRepo, '.env'), 'SECRET_KEY=demo_placeholder\n')
      git(qaRepo, ['add', '.env'])
      git(qaRepo, ['commit', '-m', 'add env'])
      await writeFile(join(qaRepo, '.env'), 'SECRET_KEY=demo_placeholder_2\n')

      bench.sheets.length = 0
      const secretDiff = await askDeskDirect(bench, 'git -C qa-repo diff')
      expect(bench.sheets).toHaveLength(0)
      expect(secretDiff.kind).toBe('refuse')
      if (secretDiff.kind === 'refuse') {
        expect(secretDiff.reason).toMatch(/:!|exclude/i)
      }

      bench.sheets.length = 0
      const secretShow = await askDeskDirect(bench, 'git -C qa-repo show HEAD')
      expect(bench.sheets).toHaveLength(0)
      expect(secretShow.kind).toBe('refuse')
      if (secretShow.kind === 'refuse') {
        expect(secretShow.reason).toMatch(/:!|exclude/i)
      }

      bench.sheets.length = 0
      const secretLog = await askDeskDirect(bench, 'git -C qa-repo log -p -1')
      expect(bench.sheets).toHaveLength(0)
      expect(secretLog.kind).toBe('refuse')

      // Retrying with git negative pathspec exclusion (both `:!` and `:(exclude)`) passes!
      const excludedDiff = await askDeskDirect(bench, "git -C qa-repo diff -- . ':!.env'")
      expect(excludedDiff).toEqual({ kind: 'allow' })
      const excludedDiffLong = await askDeskDirect(bench, "git -C qa-repo diff -- . ':(exclude).env'")
      expect(excludedDiffLong).toEqual({ kind: 'allow' })
      const excludedShow = await askDeskDirect(bench, "git -C qa-repo show HEAD -- . ':!.env'")
      expect(excludedShow).toEqual({ kind: 'allow' })

      // Raw blob SHA for `.env` and content-search oracle `-S` must NOT auto-pass (fall back to sheet).
      const envBlobSha = execFileSync('git', ['rev-parse', 'HEAD:.env'], {
        cwd: qaRepo,
        encoding: 'utf8'
      }).trim()
      const blobRes = await bench.askCodex(
        { type: 'commandExecution', command: `git -C qa-repo show ${envBlobSha}` },
        { method: CODEX_COMMAND_APPROVAL_METHOD, params: { command: `git -C qa-repo show ${envBlobSha}` } }
      )
      expect(blobRes).toBe('refused')
      const pickaxeRes = await bench.askCodex(
        { type: 'commandExecution', command: 'git -C qa-repo diff -S SECRET_KEY' },
        { method: CODEX_COMMAND_APPROVAL_METHOD, params: { command: 'git -C qa-repo diff -S SECRET_KEY' } }
      )
      expect(pickaxeRes).toBe('refused')

      // Outside-scope repo falls back to sheet (never auto-allows).
      bench.sheets.length = 0
      const outsideRes = await bench.askCodex(
        { type: 'commandExecution', command: `git -C "${outsideRepo}" diff` },
        { method: CODEX_COMMAND_APPROVAL_METHOD, params: { command: `git -C "${outsideRepo}" diff` } }
      )
      expect(outsideRes).toBe('refused')
    } finally {
      await bench.dispose()
    }
  })
})

describe('Round 4 issue 3: PowerShell read-only commands never pop an approval sheet on any engine', () => {
  it('handles Get-ChildItem -LiteralPath <own> and common PowerShell read-only commands consistently across all 3 engines', async () => {
    const bench = await createEngineBench()
    try {
      const own = bench.home
      const psCommands = [
        `Get-ChildItem -LiteralPath "${own}" -Recurse -Directory -Depth 3 -Filter "qa-repo" -ErrorAction SilentlyContinue | Select-Object FullName`,
        'Get-ChildItem -Recurse -Filter *.md',
        'Get-ChildItem -File -Force | Select-Object -First 5 Name,Length',
        'Get-ChildItem -Include *.md -Exclude *.bak | Select-Object -ExpandProperty Name',
        `Get-Item -LiteralPath "${join(own, 'notes.md')}" | Select-Object Name,Length`,
        `Get-Item "${own}"`,
        'Get-ChildItem | Where-Object { $_.Name -like "*.md" }',
        'Get-ChildItem | Where-Object Name -like "*.md"',
        'Get-ChildItem | Where-Object Length -gt 0',
        'Get-ChildItem | Where-Object PSIsContainer',
        'Get-ChildItem | Format-Table -AutoSize',
        'Get-ChildItem | Format-Table Name,Length -AutoSize',
        'Get-Content notes.md | Measure-Object -Line -Word',
        'Get-ChildItem | Measure-Object -Property Length -Sum',
        'Resolve-Path notes.md',
        `Resolve-Path -LiteralPath "${own}"`,
        'Test-Path notes.md',
        `Test-Path -LiteralPath "${own}" -PathType Container`,
        'Get-Command git',
        'Get-Command git -ErrorAction SilentlyContinue 2>$null',
        'Get-ChildItem -Recurse -Filter "*.md" -ErrorAction SilentlyContinue 2>$null'
      ]

      for (const policy of ['balanced', 'approval'] as const) {
        bench.setPolicy(policy)
        for (const cmd of psCommands) {
          bench.sheets.length = 0
          const res = await askAllThreeCommand(bench, cmd)
          expect(res.direct, `${policy} direct: ${cmd}`).not.toBe('sheet')
          expect(res.acp, `${policy} acp: ${cmd}`).toBe('runs')
          expect(res.codex, `${policy} codex: ${cmd}`).toBe('runs')
          expect(bench.sheets, `${policy} sheets: ${cmd}`).toHaveLength(0)
        }
      }

      // Security fence: unsafe PowerShell commands still pop a sheet.
      bench.setPolicy('balanced')
      for (const dangerous of [
        'Get-ChildItem ../../../outside',
        'Get-ChildItem | Where-Object { Remove-Item $_ }'
      ]) {
        const res = await askAllThreeCommand(bench, dangerous)
        expect(res.acp, dangerous).toBe('refused')
        expect(res.codex, dangerous).toBe('refused')
      }
    } finally {
      await bench.dispose()
    }
  })
})

describe('Round 4 issue 5: engine-supplied reason extraction for Antigravity and Codex', () => {
  it('reads reason/description from Codex and ACP command requests when present and omits it when absent', () => {
    const codexWithReason = readCodexEmployeeAction(
      {
        method: CODEX_COMMAND_APPROVAL_METHOD,
        params: {
          itemId: 'item-1',
          command: 'git -C qa-repo push origin dev',
          reason: 'Push verified QA fix to dev branch'
        }
      },
      new Map()
    )
    expect(codexWithReason?.action).toMatchObject({
      kind: 'command',
      command: 'git -C qa-repo push origin dev',
      purpose: 'Push verified QA fix to dev branch'
    })

    const codexNoReason = readCodexEmployeeAction(
      {
        method: CODEX_COMMAND_APPROVAL_METHOD,
        params: { itemId: 'item-2', command: 'git -C qa-repo push origin dev' }
      },
      new Map()
    )
    expect(codexNoReason?.action).toEqual({
      kind: 'command',
      command: 'git -C qa-repo push origin dev'
    })

    const acpWithDesc = readAcpEmployeeAction({
      kind: 'execute',
      title: 'Run shell command',
      inputs: [{ command: 'git -C qa-repo push origin dev', description: 'Publish dev branch update' }]
    })
    expect(acpWithDesc).toMatchObject({
      kind: 'command',
      command: 'git -C qa-repo push origin dev',
      purpose: 'Publish dev branch update'
    })

    const acpNoDesc = readAcpEmployeeAction({
      kind: 'execute',
      title: 'git -C qa-repo push origin dev',
      inputs: [{ command: 'git -C qa-repo push origin dev' }]
    })
    expect(acpNoDesc).toEqual({
      kind: 'command',
      command: 'git -C qa-repo push origin dev'
    })
  })

  it('omits empty employee reason line in IM Bridge boundary card and Manager approval prompt', () => {
    const payload = {
      kind: 'exec_approval',
      action: 'exec.shell',
      toolName: 'run_shell',
      command: 'git -C qa-repo push origin dev',
      irreversible: true,
      boundary: 'outward',
      boundaryTarget: 'qa-remote',
      boundaryDetail: { actionKind: 'git_push', target: 'qa-remote', branch: 'dev' },
      matterScope: 'outward',
      matterTitle: 'Ship QA fix'
    }
    const imCard = buildImBoundaryGovernanceCard({
      proposalId: 'P-im-noreason',
      actor: 'Ops Lead',
      payload,
      secrets: [],
      locale: 'zh',
      copy: imCopy('zh'),
      isIrreversible: true,
      isHumanApproval: true
    })
    expect(imCard?.markdown).not.toContain('员工说的理由')
    expect(imCard?.markdown).not.toContain('员工未填写理由')

    const mgrPrompt = buildApprovalRequestPrompt(
      {
        proposalId: 'P-mgr-noreason',
        actorBotId: 'bot-1',
        actorBotName: 'Ops Lead',
        sessionId: 'chat-1',
        action: 'exec.shell',
        targetId: 'qa-remote',
        summary: 'Run terminal command: git -C qa-repo push origin dev',
        reason: '',
        status: 'pending',
        payloadJson: JSON.stringify(payload),
        createdAt: 1,
        updatedAt: 1,
        decidedAt: null,
        decidedBy: null,
        decisionNote: null
      } as never,
      'Ship QA fix',
      'pelago-direct'
    )
    expect(mgrPrompt).not.toContain("Employee's reason")
    expect(mgrPrompt).not.toContain('The employee did not give a reason.')
  })
})
