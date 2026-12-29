// The commands that carry a piece of work from the one who gives it to the one who checks it. Whatever their
// `--help` offers must run without asking the owner: a switch the rule does not know puts an employee on hold.
import { describe, expect, it } from 'vitest'
import { CLI_GLOBAL_FLAGS as GLOBAL_FLAGS } from '../../shared/cli/cli-argument-boundary'
import { COMMAND_SPECS } from '../../cli/specs'
import { hostGovernedCommand } from '../employee-actions/employee-shell-looks'
import { botCommandRewriteReason } from './pelago-direct-bot-command-rewrite'
import { isGovernedBotCommand } from './pelago-direct-bot-text-file'

const scope = { launchDirectory: 'D:/data/.orca/bots/bot-2', actsForOwner: true } as const

const LOOP = [
  'bot dispatch',
  'bot report',
  'bot escalate',
  'bot delegation list',
  'bot delegation accept',
  'bot delegation reject',
  'bot delegation cancel'
]

describe.each(LOOP)('pelago %s', (name) => {
  const spec = COMMAND_SPECS.find(({ path }) => path.join(' ') === name)
  const own = (spec?.allowedFlags ?? []).filter((flag) => !GLOBAL_FLAGS.includes(flag))

  it('is offered with switches of its own', () => {
    expect(own.length).toBeGreaterThan(1)
  })

  it.each(own)('runs with --%s', (flag) => {
    const value = spec?.booleanFlags?.includes(flag) ? '' : flag.endsWith('-file') ? ' text.md' : ' "3"'
    expect(isGovernedBotCommand(`pelago ${name} --${flag}${value}`, scope)).toBe(true)
  })
})

// These two go between colleagues; the rule reads them as a whole, so they are written out here.
it.each([
  'pelago orchestration send --to bot:Ben --type handoff --subject "Price list" --body-file job.md',
  'pelago orchestration send --to bot:Ben --type question --subject "Price list" --body-file=notes/job.md --json',
  'pelago orchestration reply --id msg_1 --body-file answer.md'
])('a colleague gets a longer text from a file: %s', (command) => {
  const seen = hostGovernedCommand(command, scope)
  expect(seen?.opens).toHaveLength(1)
  expect(hostGovernedCommand(command.replace(/[\w/]+\.md/, '.env'), scope)).toBeNull()
})

describe('a text without quotes around it', () => {
  it.each([
    'pelago bot dispatch --to Ben --title List --body Make the list',
    'pelago bot dispatch --to Ben --title List (new) --body Read it with pelago bot doc read --notify each',
    'pelago bot report --delegation D-1 --summary All is done --deliverables a.xlsx'
  ])('is sent back with the way to write it: %s', (command) => {
    expect(isGovernedBotCommand(command, scope)).toBe(false)
    expect(botCommandRewriteReason(command, scope)).toContain('double quotes')
  })

  it.each([
    'pelago bot dispatch --to Ben --title List --body Make',
    'pelago bot dispatch --to Ben --title "The list" --body "Make the list"',
    'pelago bot dispatch --to Ben --title "The list" --body Make the list; git push',
    'pelago bot dispatch --to Ben --title "The list" --body Make the list | tee x',
    'pelago bot dispatch --to Ben --unknown Make the list',
    'pelago bot create --name Ben --purpose Make the list'
  ])('is not what stops this one: %s', (command) => {
    expect(botCommandRewriteReason(command, scope)).toBeNull()
  })
})
