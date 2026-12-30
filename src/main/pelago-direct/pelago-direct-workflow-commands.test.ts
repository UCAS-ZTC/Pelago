// "Make me a workflow and run it once" in a chat must not put commands before the owner that they cannot judge.
import { describe, expect, it } from 'vitest'
import { classifyExecutionGovernanceGate } from './pelago-direct-governance-policy'
import { isOwnCliRead } from './pelago-direct-own-cli-read'

const decide = (
  command: string,
  governancePolicy: 'balanced' | 'approval' = 'balanced',
  sessionId?: string
) =>
  classifyExecutionGovernanceGate({
    ...(sessionId ? { sessionId } : {}),
    toolName: 'run_shell',
    args: { command },
    launchDirectory: 'C:/Users/owner/.orca/bots/chief',
    governancePolicy,
    permissionMode: 'accept-edits',
    isCompanyBot: true,
    isStructuredWorkerSession: false,
    actsForOwner: true,
    isAuthorizedSharedDeliverableWrite: false
  })

describe('commands about workflows in a chat', () => {
  it('reads help and the guides that come with Pelago without asking', () => {
    for (const command of [
      'pelago pipelines --help',
      'pelago bot pipeline upsert --help',
      'pelago help bot pipeline',
      'pelago skills list',
      'pelago skills get orca-cli --reference automations',
      'pelago bot pipeline status prun_1 --json',
      'sleep 20; pelago bot pipeline status prun_1 --json',
      'Start-Sleep -Seconds 30; pelago automations runs --id a-1'
    ]) {
      expect([command, decide(command), decide(command, 'approval')]).toEqual([
        command,
        { mode: 'pass' },
        { mode: 'pass' }
      ])
    }
  })

  it('does not take a command for another program, or one that changes something, for help', () => {
    for (const command of [
      'pelago claude-teams --help',
      'pelago agent-teams-tmux --help',
      'pelago skills install x',
      'pelago skills share --skill x --bundle-name y',
      'pelago bot pipeline upsert --file x.json',
      'pelago pipelines --help; whoami',
      'sleep 20; whoami',
      'sleep 20',
      'sleep 9999; pelago skills list'
    ]) {
      expect([command, isOwnCliRead(command, { actsForOwner: true, platform: 'win32' })]).toEqual([
        command,
        false
      ])
    }
  })

  it('tells the model to read the output itself instead of asking the owner about a script over it', () => {
    for (const command of [
      'pelago bot card list --json | python -c "import sys,json; print(len(json.load(sys.stdin)))"',
      "pelago automations list | awk '{print $1}'",
      'pelago skills list | head -5'
    ]) {
      const decision = decide(command)
      expect([command, decision.mode]).toEqual([command, 'deny'])
      expect(decision).toHaveProperty('reason', expect.stringContaining('without a pipe'))
    }
    // Not a view to begin with: Pelago mutations still ask; local ordinary pipe passes in balanced and asks in strict.
    expect(decide('pelago bot card remove c1 | python -c "x"').mode).toBe('governance_proposal')
    expect(decide('type notes.txt | python -c "x"').mode).toBe('pass')
    expect(decide('type notes.txt | python -c "x"', 'approval').mode).toBe('governance_proposal')
  })

  it('names the right tools for starting a workflow and waiting for it', () => {
    for (const command of [
      'pelago bot pipeline run pipe_1 --json',
      'orca bot pipeline run pipe_1',
      'sleep 20; pelago bot pipeline run pipe_1'
    ]) {
      const decision = decide(command)
      expect([command, decision.mode]).toEqual([command, 'deny'])
      expect(decision).toHaveProperty('reason', expect.stringContaining('pipeline_run_status'))
    }
    expect(decide('pelago bot pipeline upsert --file x.json').mode).toBe('governance_proposal')
    expect(decide('echo pipeline run').mode).toBe('pass')
  })

  it('names the tool that makes a workflow once in a chat, then asks the owner about the command', () => {
    const command = 'pelago bot pipeline upsert --file w.json --reason x'
    const first = decide(command, 'balanced', 'chat-1')
    expect(first.mode).toBe('deny')
    expect(first).toHaveProperty('reason', expect.stringContaining('pipeline_create'))
    expect(decide(command, 'balanced', 'chat-1').mode).toBe('governance_proposal')
    expect(decide(command, 'balanced', 'chat-2').mode).toBe('deny')
  })
})
