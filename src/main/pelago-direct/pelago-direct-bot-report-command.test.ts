// Unit tests for governed `bot model` & `bot configure` command allowlist and Pelago Direct tool policy.
import { describe, expect, it } from 'vitest'
import {
  isSafeSingleBotReportCommand,
  isSafeSingleGovernedBotCommand,
  parseSafeGovernedCliCommandArgv
} from './pelago-direct-bot-report-command'
import { classifyExecutionGovernanceGate } from './pelago-direct-governance-policy'
import { classifyDirectToolPolicy } from './pelago-direct-tool-policy'

const BASE_POLICY_CTX = {
  interactionMode: 'default' as const,
  readOnlyMode: null,
  alwaysAllowed: new Set<string>()
}

describe('Governed `bot model` & `bot configure` single-command allowlist', () => {
  it('allows clean `bot model catalog|run|switch` and `bot configure` invocations and parses direct argv', () => {
    const allowed = [
      'pelago bot model catalog',
      'pelago bot model catalog --json',
      'orca bot model catalog --all --bot analyst-1 --json',
      'pelago bot model switch --tier balanced --reason "Daily analysis work"',
      'pelago bot model switch --tier frontier --specialty debugging --scope session --reason "排查线上内存泄漏"',
      'pelago bot model switch --agent pelago-direct --provider prov-1 --model gpt-5 --effort high --scope next-turn --reason "Deep dive" --json',
      'pelago bot model switch --tier economy --scope default --reason "Lower baseline cost"',
      'pelago bot model run --tier economy --prompt "Summarize the quarterly table"',
      'pelago bot model run --tier frontier --specialty coding --prompt "Review auth edge cases" --context summary --async --escalate --no-tools --reason "Parallel audit" --json',
      'pelago bot model run --tier=balanced --prompt="中文子任务（汇总指标）" --cwd src',
      'pelago bot model catalog --help',
      'pelago bot configure --bot analyst-1 --agent claude --model claude-sonnet-4-6 --reason "Upgrade coding harness"',
      'pelago bot configure analyst-1 --agent codex --model gpt-5 --reason "Switch subordinate default" --dry-run --json',
      'pelago bot configure "QA Bot" --agent pelago-direct --model none --paused false --inherit-soul true --reason "Reset model"',
      'pelago bot configure --help'
    ]

    for (const cmd of allowed) {
      expect(isSafeSingleGovernedBotCommand(cmd), `must allow: ${cmd}`).toBe(true)
      expect(isSafeSingleBotReportCommand(cmd), `report-only guard must reject: ${cmd}`).toBe(false)
    }

    expect(
      parseSafeGovernedCliCommandArgv(
        'pelago bot model switch --tier balanced --reason "切换到均衡档位"'
      )
    ).toEqual(['bot', 'model', 'switch', '--tier', 'balanced', '--reason', '切换到均衡档位'])

    expect(
      parseSafeGovernedCliCommandArgv(
        'pelago bot configure analyst-1 --agent claude --model claude-sonnet-4-6 --reason "Assign Claude"'
      )
    ).toEqual([
      'bot',
      'configure',
      'analyst-1',
      '--agent',
      'claude',
      '--model',
      'claude-sonnet-4-6',
      '--reason',
      'Assign Claude'
    ])
  })

  it('strictly rejects shell injections, file-reading flags, and unknown flags/subcommands', () => {
    const rejected = [
      'pelago bot model catalog; rm -rf /',
      'pelago bot model switch --tier balanced --reason "ok" && whoami',
      'pelago bot model run --tier economy --prompt "hi" | cat /etc/passwd',
      'pelago bot model run --tier economy --prompt "$(whoami)"',
      'pelago bot model run --tier economy --prompt "${PATH}"',
      'pelago bot model switch --tier balanced --reason "`id`"',
      'pelago bot model catalog > /tmp/out.txt',
      'pelago bot model catalog < /etc/passwd',
      'pelago bot model switch --tier balanced --reason "ok"\nwhoami',
      'pelago bot model switch --tier balanced --reason "env %COMSPEC%"',
      'pelago bot model run --tier economy --prompt "hi & calc"',
      'pelago bot model run --tier economy --prompt-file /etc/passwd',
      'pelago bot model run --tier economy --prompt-file=/etc/passwd',
      'pelago bot model catalog --environment remote',
      'pelago bot model set-override --pattern foo',
      'pelago bot model policy-set --tier frontier',
      'pelago bot model @splat',
      'pelago bot model catalog --% evil',
      'pelago bot configure --bot a --soul-file /etc/passwd',
      'pelago bot configure --bot a --soul-file=/etc/passwd',
      'pelago bot configure @splat --agent claude',
      'pelago bot configure a --agent claude; whoami',
      'pelago bot configure a --agent claude --environment remote',
      `pelago bot configure ${'a'.repeat(65)} --agent claude`
    ]

    for (const cmd of rejected) {
      expect(isSafeSingleGovernedBotCommand(cmd), `must reject: ${cmd}`).toBe(false)
      expect(parseSafeGovernedCliCommandArgv(cmd), `argv must be null: ${cmd}`).toBeNull()
    }
  })

  it('auto-allows governed `bot model` and `bot configure` in ask/accept-edits owner bot sessions without stalling', () => {
    const cmds = [
      'pelago bot model catalog --json',
      'pelago bot model switch --tier balanced --reason "Switch to balanced"',
      'pelago bot model run --tier economy --prompt "Draft summary"',
      'pelago bot configure analyst-1 --agent claude --model claude-sonnet-4-6 --reason "Upgrade"'
    ]

    for (const command of cmds) {
      for (const permissionMode of ['ask', 'accept-edits'] as const) {
        expect(
          classifyDirectToolPolicy(
            'run_shell',
            { command },
            { ...BASE_POLICY_CTX, permissionMode, isBotSession: true, actsForOwner: true }
          ).decision,
          `tool policy allow (${permissionMode}): ${command}`
        ).toBe('allow')

        // Non-owner or non-bot sessions must still ask, except to look at the list of models.
        expect(
          classifyDirectToolPolicy(
            'run_shell',
            { command },
            { ...BASE_POLICY_CTX, permissionMode, isBotSession: true, actsForOwner: false }
          ).decision
        ).toBe('ask')
        expect(
          classifyDirectToolPolicy(
            'run_shell',
            { command },
            { ...BASE_POLICY_CTX, permissionMode, isBotSession: false, actsForOwner: true }
          ).decision
        ).toBe(command.includes('catalog') ? 'allow' : 'ask')
      }

      // Execution governance passes in Mode A (`balanced`) and Mode B (`autonomous`) so backend RPC governance runs.
      expect(
        classifyExecutionGovernanceGate({
          toolName: 'run_shell',
          args: { command },
          governancePolicy: 'balanced',
          permissionMode: 'ask',
          isCompanyBot: true,
          isStructuredWorkerSession: false,
          actsForOwner: true,
          isAuthorizedSharedDeliverableWrite: false
        })
      ).toEqual({ mode: 'pass' })
    }

    // Injection inside owner bot session MUST still stall on approval (never auto-allowed).
    expect(
      classifyDirectToolPolicy(
        'run_shell',
        { command: 'pelago bot model switch --tier balanced --reason "ok"; rm -rf .' },
        { ...BASE_POLICY_CTX, permissionMode: 'ask', isBotSession: true, actsForOwner: true }
      ).decision
    ).toBe('ask')
  })
})
