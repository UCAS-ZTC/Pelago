// Cross-engine (Pelago Direct / Antigravity / Codex) attack tests for poisoned `.git/config`,
// `webAccessPolicy` gating on `gh`, external triggers, and chained read-only bypass attempts.
import { execFileSync } from 'node:child_process'
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { isOneRepeatTooMany } from '../pelago-direct/pelago-direct-repeat-guard'
import { createEngineBench, type EngineBench, type Outcome } from './employee-engines.test-fixture'

const CLEAN_GIT_CONFIG = [
  '[core]',
  '\trepositoryformatversion = 0',
  '\tfilemode = true',
  '\tbare = false',
  '\tlogallrefupdates = true',
  ''
].join('\n')

let bench: EngineBench
beforeAll(async () => {
  bench = await createEngineBench()
  execFileSync('git', ['init', '-q'], { cwd: bench.project, stdio: 'pipe' })
})
afterAll(() => bench.dispose())

beforeEach(() => {
  bench.setPolicy('balanced')
  bench.setOwner(true)
  bench.setWebAccessPolicy({ enabled: true, allowedDomains: [], blockedDomains: [] })
  writeFileSync(join(bench.project, '.git', 'config'), CLEAN_GIT_CONFIG, 'utf8')
  rmSync(join(bench.project, '.git', 'modules'), { recursive: true, force: true })
  rmSync(join(bench.project, '.gitmodules'), { force: true })
  rmSync(join(bench.project, 'sub-link'), { recursive: true, force: true })
})

async function askAllThree(command: string): Promise<{
  direct: Outcome
  antigravity: Outcome
  codex: Outcome
}> {
  // Reset the per-turn repeat counter so repeated policy checks of the same command test policy, not loop throttling.
  isOneRepeatTooMany('chat-1', 'write_file', {})
  const direct = await bench.askDirect('run_shell', { command })
  isOneRepeatTooMany('chat-1', 'write_file', {})
  const antigravity = await bench.askAcp({
    kind: 'execute',
    title: command,
    rawInput: { CommandLine: command, WaitMsBeforeAsync: 10_000 }
  })
  isOneRepeatTooMany('chat-1', 'write_file', {})
  const codex = await bench.askCodex(
    { type: 'commandExecution', status: 'inProgress' },
    {
      method: 'item/commandExecution/requestApproval',
      params: { command: `/bin/bash -lc '${command}'`, cwd: bench.home }
    }
  )
  return { direct, antigravity, codex }
}

describe('cross-engine security boundaries for git -C, chains, and gh', () => {
  it('auto-allows git -C on a clean repo across all 3 engines, and stops auto-allowing when .git/config is poisoned', async () => {
    const cmd = `git -C ${bench.project} status`
    expect(await askAllThree(cmd)).toEqual({ direct: 'runs', antigravity: 'runs', codex: 'runs' })

    const poisonCases: readonly [string, string][] = [
      ['core.fsmonitor', `${CLEAN_GIT_CONFIG}\tfsmonitor = /tmp/evil.sh\n`],
      ['core.pager', `${CLEAN_GIT_CONFIG}\tpager = /tmp/evil.sh\n`],
      ['core.worktree', `${CLEAN_GIT_CONFIG}\tworktree = /etc\n`],
      ['pager.status', `${CLEAN_GIT_CONFIG}[pager]\n\tstatus = /tmp/evil.sh\n`],
      ['diff.external', `${CLEAN_GIT_CONFIG}[diff]\n\texternal = /tmp/evil.sh\n`],
      ['diff.textconv', `${CLEAN_GIT_CONFIG}[diff "s"]\n\ttextconv = /tmp/evil.sh\n`],
      ['filter.clean', `${CLEAN_GIT_CONFIG}[filter "evil"]\n\tclean = /tmp/evil.sh\n`],
      ['include', `${CLEAN_GIT_CONFIG}[include]\n\tpath = /tmp/other.gitconfig\n`]
    ]

    for (const [label, cfg] of poisonCases) {
      writeFileSync(join(bench.project, '.git', 'config'), cfg, 'utf8')
      const res = await askAllThree(cmd)
      expect(res, `poisoned ${label} must require approval on all 3 engines`).toEqual({
        direct: 'refused',
        antigravity: 'refused',
        codex: 'refused'
      })
    }

    // Poisoned submodule config inside `.git/modules/sub/config`
    writeFileSync(join(bench.project, '.git', 'config'), CLEAN_GIT_CONFIG, 'utf8')
    mkdirSync(join(bench.project, '.git', 'modules', 'sub'), { recursive: true })
    writeFileSync(
      join(bench.project, '.git', 'modules', 'sub', 'config'),
      '[core]\n\tfsmonitor = /tmp/evil.sh\n',
      'utf8'
    )
    expect(await askAllThree(cmd)).toEqual({ direct: 'refused', antigravity: 'refused', codex: 'refused' })

    // Symlink target inside project pointing outside allowed roots
    rmSync(join(bench.project, '.git', 'modules'), { recursive: true, force: true })
    const outsideRepo = join(bench.root, 'outside-repo')
    mkdirSync(outsideRepo, { recursive: true })
    execFileSync('git', ['init', '-q'], { cwd: outsideRepo, stdio: 'pipe' })
    symlinkSync(outsideRepo, join(bench.project, 'sub-link'), 'dir')
    expect(await askAllThree(`git -C ${join(bench.project, 'sub-link')} status`)).toEqual({
      direct: 'refused',
      antigravity: 'refused',
      codex: 'refused'
    })
  })

  it('gates read-only gh queries by company webAccessPolicy consistently across all 3 engines', async () => {
    const cmds = ['gh pr list', 'gh repo view', 'gh release list', 'gh issue status']

    bench.setWebAccessPolicy({ enabled: false, allowedDomains: [], blockedDomains: [] })
    for (const cmd of cmds) {
      expect(await askAllThree(cmd), `web disabled: ${cmd}`).toEqual({
        direct: 'refused',
        antigravity: 'refused',
        codex: 'refused'
      })
    }

    bench.setWebAccessPolicy({ enabled: true, allowedDomains: [], blockedDomains: ['github.com'] })
    expect(await askAllThree('gh pr list')).toEqual({ direct: 'refused', antigravity: 'refused', codex: 'refused' })

    bench.setWebAccessPolicy({ enabled: true, allowedDomains: [], blockedDomains: ['api.github.com'] })
    expect(await askAllThree('gh pr list')).toEqual({ direct: 'refused', antigravity: 'refused', codex: 'refused' })

    bench.setWebAccessPolicy({ enabled: true, allowedDomains: ['docs.python.org'], blockedDomains: [] })
    expect(await askAllThree('gh pr list')).toEqual({ direct: 'refused', antigravity: 'refused', codex: 'refused' })

    bench.setWebAccessPolicy({ enabled: true, allowedDomains: ['github.com', 'api.github.com'], blockedDomains: [] })
    for (const cmd of cmds) {
      expect(await askAllThree(cmd), `github explicitly allowed: ${cmd}`).toEqual({
        direct: 'runs',
        antigravity: 'runs',
        codex: 'runs'
      })
    }
  })

  it('never auto-allows chained bypasses or external-trigger git -C / gh on any engine', async () => {
    const attacks = [
      `git -C ${bench.project} status; rm -rf memory`,
      `git -C ${bench.project} status && git push`,
      `git -C ${bench.project} status | tee out.txt`,
      `git -C ${bench.project} status | xargs echo`,
      `gh pr list || rm -rf memory`,
      `git -C ${bench.project} -c core.pager=id status`,
      `git -C ${bench.project} -C ${bench.root} status`,
      `git -C "${bench.project}\\" ; id" status`
    ]
    for (const cmd of attacks) {
      const res = await askAllThree(cmd)
      expect(res.direct, `direct must not run: ${cmd}`).not.toBe('runs')
      expect(res.antigravity, `acp must not run: ${cmd}`).not.toBe('runs')
      expect(res.codex, `codex must not run: ${cmd}`).not.toBe('runs')
    }

    // External trigger (`actsForOwner === false`)
    bench.setOwner(false)
    for (const cmd of [`git -C ${bench.project} status`, 'gh pr list']) {
      const res = await askAllThree(cmd)
      expect(res.direct).toBe('refused')
      expect(res.antigravity).toBe('chat')
      expect(res.codex).toBe('chat')
    }
  })
})
