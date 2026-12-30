import { describe, expect, it } from 'vitest'
import { chainedReadsRedirectReason } from './pelago-direct-file-read-command'
import { classifyExecutionGovernanceGate } from './pelago-direct-governance-policy'
import { isStrictReadOnlyShellCommand } from './pelago-direct-readonly-shell'
import { classifyDirectToolPolicy } from './pelago-direct-tool-policy'

const scope = { launchDirectory: 'D:/work/shop', folders: [], actsForOwner: true }
const asked =
  'git status; git branch --show-current; git worktree list; git remote -v; type src\\price.js; type package.json'

describe('a row of plain looks in one command', () => {
  it('is never put before the owner: the model learns how to look at each', () => {
    const reason = chainedReadsRedirectReason(asked, scope)
    for (const part of [
      '`git status`',
      '`git branch --show-current`',
      '`git worktree list`',
      '`git remote`',
      'read_file for `type src\\price.js`'
    ]) {
      expect(reason).toContain(part)
    }
    expect(reason).not.toContain('remote -v')
    expect(
      classifyExecutionGovernanceGate({
        toolName: 'run_shell',
        args: { command: asked },
        governancePolicy: 'balanced',
        permissionMode: 'accept-edits',
        isCompanyBot: true,
        isStructuredWorkerSession: true,
        actsForOwner: true,
        isAuthorizedSharedDeliverableWrite: false,
        launchDirectory: 'D:/work/shop'
      })
    ).toMatchObject({ mode: 'deny', reason })
    expect(chainedReadsRedirectReason('cd src && dir', scope)).toContain('list_files for `dir`')
  })

  it('names the way for sums, waits and files of its own that go, too', () => {
    const reason = chainedReadsRedirectReason('python -c "print(12+7)" & echo --- & dir 2>nul & git status', scope)
    expect(reason).toContain('`python -c "print(12+7)"`')
    expect(reason).toContain('list_files for `dir`')
    expect(reason).toContain('one at a time')
    const home = { ...scope, launchDirectory: 'D:/files/.orca/bots/bot-1' }
    expect(chainedReadsRedirectReason('del old.txt && git status', home)).toContain('delete_file, once per file, for `del old.txt`')
    expect(chainedReadsRedirectReason('del old.txt && git push', home)).toBeNull()
    expect(chainedReadsRedirectReason('del old.txt && git status', scope)).toBeNull()
  })

  it('is answered the same way in a project chat, while a command that does something is asked for', () => {
    const decide = (command: string) =>
      classifyDirectToolPolicy('run_shell', { command }, {
        permissionMode: 'ask',
        actsForOwner: true,
        launchDirectory: 'D:/work/shop',
        alwaysAllowed: new Set<string>()
      } as never)
    expect(decide(asked)).toMatchObject({ decision: 'deny' })
    expect(decide('type package.json')).toMatchObject({ decision: 'deny' })
    expect(decide('npm test')).toMatchObject({ decision: 'ask' })
  })

  it('is still asked for when one part does more, or lies outside', () => {
    for (const command of [
      'git status; git push',
      'git status && npm install',
      'git status; git worktree remove x',
      'type package.json; type C:\\Users\\me\\secrets.txt',
      'echo "a; git status"; git status > out.txt',
      'git status',
      'cd src; echo hi'
    ]) {
      expect([command, chainedReadsRedirectReason(command, scope)]).toEqual([command, null])
    }
  })

  it('lists worktrees, remotes and files by themselves without asking, and nothing that changes them', () => {
    for (const command of ['git worktree list', 'git worktree list --porcelain', 'git remote', 'git ls-files', 'git ls-files src', 'git config --get core.autocrlf', 'git config --show-origin --get core.autocrlf']) {
      expect([command, isStrictReadOnlyShellCommand(command, { actsForOwner: true })]).toEqual([command, true])
      expect([command, isStrictReadOnlyShellCommand(command, { actsForOwner: false })]).toEqual([command, false])
    }
    for (const command of ['git worktree add x', 'git worktree', 'git remote -v', 'git remote add x y', 'git remote remove origin', 'git config core.autocrlf true', 'git config --get http.extraheader', 'git config --get remote.origin.url', 'git config --list', 'git config --global --unset core.autocrlf']) {
      expect([command, isStrictReadOnlyShellCommand(command, { actsForOwner: true })]).toEqual([command, false])
    }
  })
})
