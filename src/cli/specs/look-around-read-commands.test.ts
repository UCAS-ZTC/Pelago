// The commands an employee may run without anyone's approval, held against every command the CLI has.
import { describe, expect, it } from 'vitest'
import { lookAroundCommandAllowed } from '../../main/bots/bot-look-around-policy'
import { READ_COMMANDS } from '../../main/bots/bot-look-around-read-commands'
import { COMMAND_SPECS } from './index'

const reads = READ_COMMANDS.orca!.map((path) => path.join(' '))
const commands = COMMAND_SPECS.map((spec) => spec.path.join(' '))

describe('commands that count as viewing', () => {
  it('are commands the CLI has', () => {
    expect(reads.filter((path) => !commands.includes(path))).toEqual([])
  })

  it('are listed whole: no other command passes because it begins like one', () => {
    // From v0.1.20 on "event rules" let "event rules remove" through as a read.
    expect(lookAroundCommandAllowed('orca bot tools --bot ada --json')).toBe(true)
    const allowed = commands.filter((path) => lookAroundCommandAllowed(`orca ${path}`))
    expect(allowed.filter((path) => !reads.includes(path))).toEqual([])
    for (const path of ['event rules remove r1', 'event rules toggle --id r1', 'event rules upsert --id r1', 'bot tools add x', 'bot tools --bot ada rm x']) {
      expect([path, lookAroundCommandAllowed(`orca ${path}`)]).toEqual([path, false])
    }
  })

  it('print help for a command, and run nothing else with it', () => {
    for (const command of ['--help', 'help', 'automations --help', 'bot item add --help', 'help event rules']) {
      expect([command, lookAroundCommandAllowed(`orca ${command}`)]).toEqual([command, true])
    }
    for (const command of [
      'claude-teams x --help',
      'agent-teams-tmux --help',
      'bot item add --title x --help',
      '--help bot item add',
      'bot item add 7 --help',
      'open-url --help'
    ]) {
      expect([command, lookAroundCommandAllowed(`orca ${command}`)]).toEqual([command, false])
    }
  })
})
