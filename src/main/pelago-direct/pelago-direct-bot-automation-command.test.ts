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
