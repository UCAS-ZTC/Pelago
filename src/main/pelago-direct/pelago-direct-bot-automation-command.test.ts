import { describe, expect, it } from 'vitest'
import { isOwnCliRead } from './pelago-direct-own-cli-read'
import {
  isSafeSingleGovernedBotCommand,
  parseSafeGovernedCliCommandArgv
} from './pelago-direct-bot-report-command'
import { isStrictReadOnlyShellCommand } from './pelago-direct-readonly-shell'

const create = (rest: string): string =>
  `pelago automations create --bot \u6d4b\u8bd5\u4e13\u5458 --name "\u56de\u7535\u8bdd" --prompt "\u63d0\u9192\uff1a\u73b0\u5728\u7ed9\u5ba2\u6237\u56de\u7535\u8bdd\u3002" ${rest}`

describe('an employee sets a reminder in the owner\'s chat', () => {
  it('needs nobody\'s approval: its own schedule, by the clock', () => {
    for (const command of [
      create('--once --by 2026-12-28T22:26:30-05:00'),
      create('--once --in 5m'),
      create('--trigger daily --time 09:00 --timezone Asia/Shanghai'),
      create('--trigger "0 9 * * 1-5" --runs-in chat --results-to chat --json'),
      create('--trigger "*/15 * * * *"'),
      // As the chief employee wrote it on 2026-12-31: limits of its own, and what happens to a missed run.
      create(
        '--trigger daily --time 09:00 --time 12:30 --time 18:00 --prevent-overlap --missed-run-grace-minutes 0 --max-run-cost 0.5 --max-daily-cost 2 --max-duration 10 --disabled --json'
      ),
      'pelago automations edit 591ad773-d174-49d6-834b-23b3e5df396b --disabled',
      'pelago automations edit --id 591ad773-d174-49d6-834b-23b3e5df396b --time 10:00 --trigger daily',
      'pelago automations remove 591ad773-d174-49d6-834b-23b3e5df396b',
      'orca automations run 591ad773-d174-49d6-834b-23b3e5df396b'
    ]) {
      expect([command, isSafeSingleGovernedBotCommand(command)]).toEqual([command, true])
    }
    expect(parseSafeGovernedCliCommandArgv(create('--once --in 5m'))?.slice(0, 4)).toEqual([
      'automations',
      'create',
      '--bot',
      '\u6d4b\u8bd5\u4e13\u5458'
    ])
  })

  it('is still asked for when it does more than that', () => {
    for (const command of [
      // Another program first, another place for the result, an event from outside, another model.
      create('--trigger daily --precheck "node x.js"'),
      create('--trigger daily --results-to channel:C0123ABCD'),
      create('--trigger daily --results-to=channel:C0123ABCD'),
      create('--on "slack.mentioned in=C0123ABCD"'),
      create('--trigger daily --agent codex --model big'),
      create('--trigger daily --workspace w1'),
      // A run every minute costs model use nobody agreed to.
      create('--trigger "* * * * *"'),
      create('--trigger "*/5 * * * *"'),
      create('--schedule "0-59 * * * *"'),
      `${create('--trigger daily')}; whoami`,
      `${create('--trigger daily')} && whoami`,
      'pelago automations remove "../x"',
      'pelago automations toString x'
    ]) {
      expect([command, isSafeSingleGovernedBotCommand(command)]).toEqual([command, false])
    }
  })

  it('leaves an event rule to the host, which asks once if it must', () => {
    for (const command of [
      'pelago event rules upsert --name "\u5907\u4efd\u5b8c\u6210" --on backup.done --wake-bot \u6d4b\u8bd5\u603b\u52a9 --prompt "\u544a\u8bc9\u4e3b\u4eba\u3002" --reason "asked" --json',
      'pelago event rules upsert --name Backup --on backup.done --wake-bot Ada --prompt Look --cooldown 60',
      'pelago event rules toggle rule-2052b2f4 --enabled false',
      'pelago event rules remove rule-2052b2f4'
    ]) {
      expect([command, isSafeSingleGovernedBotCommand(command)]).toEqual([command, true])
    }
    for (const command of [
      'pelago event rules upsert --file rule.json',
      'pelago event rules constructor x',
      'pelago event emit backup.done',
      'pelago event webhook enable',
      'pelago event rules remove rule-1; whoami'
    ]) {
      expect([command, isSafeSingleGovernedBotCommand(command)]).toEqual([command, false])
    }
  })

  it('finds out how without being asked: the choices and the clock', () => {
    const owner = { actsForOwner: true, platform: 'win32' as const }
    expect(isOwnCliRead('pelago automations trigger-options --bot \u6d4b\u8bd5\u4e13\u5458', owner)).toBe(true)
    for (const command of [
      'date',
      'date -u',
      'date +"%Y-%m-%dT%H:%M:%S%z"',
      'date "+%F %T"',
      "date +'%H:%M'",
      'date +%s',
      'Get-Date',
      'Get-Date -Format "yyyy-MM-dd HH:mm:ss"',
      'get-date -format o'
    ]) {
      expect([command, isStrictReadOnlyShellCommand(command)]).toEqual([command, true])
    }
    for (const command of [
      'date 12:00',
      'date "12:00"',
      'date -s 12:00',
      'date; whoami',
      'date +$(whoami)',
      'date +"$(whoami)"',
      'date > now.txt',
      'Get-Date | Out-File x',
      'Get-Date -Format (whoami)',
      'Set-Date 12:00'
    ]) {
      expect([command, isStrictReadOnlyShellCommand(command)]).toEqual([command, false])
    }
  })
})
