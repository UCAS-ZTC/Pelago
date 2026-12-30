// The commands an employee may run without anyone's approval, held against every command the CLI has.
import { describe, expect, it } from 'vitest'
import { lookAroundCommandAllowed } from '../../main/bots/bot-look-around-policy'
import { READ_COMMANDS } from '../../main/bots/bot-look-around-read-commands'
import { COMMAND_SPECS } from './index'

const reads = READ_COMMANDS.orca!.map((path) => path.join(' '))
const commands = COMMAND_SPECS.map((spec) => spec.path.join(' '))

const SHOWS = /^(?:list|show|print|display|read|get|inspect|search|find|describe|view)\b/i

/** Whole groups the owner is asked about: what they show is private, or belongs to a program on the screen. */
const PRIVATE_OR_ON_SCREEN = new Set(
  [
    'gmail calendar drive docs sheets clipboard account auth artifacts',
    'browser tab cookie storage network console intercept extension get find',
    'computer emulator terminal pair speech environment profile serve vm',
    // Sessions and messages of other agents; employees have their own tools for these.
    'agent orchestration search',
    // For people who set Pelago up or write plugins, not for work an employee does.
    'jira mcp plugin ports workspace google host'
  ].flatMap((groups) => groups.split(' '))
)
/** Single commands that sound like a view but do something, or show what came from outside. */
const ASKS = new Set([
  'bot google-setup show',
  'bot import done',
  'bot import plan',
  'bot import read',
  'bot import sources',
  // It starts the employee's tool servers to ask them.
  'bot pipeline tools',
  'repo unhide',
  'webhooks calls',
  // Tools as commands: free where the built-in tool is, but never in a look, which has no such tools.
  'bot a2a list',
  'bot browser snapshot',
  'bot model runs',
  'bot vault list',
  'bot web read',
  'bot web search'
])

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

  // A new command that only shows something is put on the list of free reads, or named above because the owner
  // should be asked. Without this it silently puts a request before the owner.
  it('are all decided on: free, or asked about on purpose', () => {
    const undecided = COMMAND_SPECS.filter(({ path, summary }) => {
      const name = path.join(' ')
      return (
        SHOWS.test(summary) && !reads.includes(name) && !ASKS.has(name) && !PRIVATE_OR_ON_SCREEN.has(path[0]!)
      )
    })
    expect(undecided.map(({ path }) => path.join(' '))).toEqual([])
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
