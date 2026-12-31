import { afterEach, describe, expect, it } from 'vitest'

import { findCommandSpec, isCommandGroup } from '../arguments/args'
import { COMMAND_SPECS } from '../specs'
import { suggestCommands, unknownCommandData } from './command-suggestion'
import { formatGroupHelp, formatHelp } from './help'

const originalCliCommand = process.env.ORCA_CLI_COMMAND

afterEach(() => {
  if (originalCliCommand === undefined) {
    delete process.env.ORCA_CLI_COMMAND
  } else {
    process.env.ORCA_CLI_COMMAND = originalCliCommand
  }
})

describe('formatGroupHelp', () => {
  it('reaches every command, hidden ones included, from its group typed by name', () => {
    for (const spec of COMMAND_SPECS) {
      for (let depth = 1; depth < spec.path.length; depth++) {
        const group = spec.path.slice(0, depth)
        if (findCommandSpec(COMMAND_SPECS, group)) {
          continue
        }
        expect(isCommandGroup(COMMAND_SPECS, group), group.join(' ')).toBe(true)
      }
    }
    expect(formatGroupHelp(COMMAND_SPECS, ['bot', 'look-around'])).toContain('  set ')
    expect(formatGroupHelp(COMMAND_SPECS, ['bot'])).not.toContain('  look-around set ')
  })
})

describe('formatHelp Pelago CLI branding', () => {
  it('renders pelago as primary root help command with Pelago prose', () => {
    delete process.env.ORCA_CLI_COMMAND
    const help = formatHelp(COMMAND_SPECS, [])
    expect(help.startsWith('pelago\n')).toBe(true)
    expect(help).toContain('Usage: pelago <command> [options]')
    expect(help).toContain('Launch Pelago and wait for the runtime to be reachable')
    expect(help).toContain('pelago://pair?...')
    expect(help).not.toContain('Usage: orca')
    expect(help).not.toContain('Launch Orca')
  })

  it('sanitizes subcommand and group help to pelago/Pelago and respects ORCA_CLI_COMMAND alias', () => {
    delete process.env.ORCA_CLI_COMMAND
    const subHelp = formatHelp(COMMAND_SPECS, ['worktree', 'list'])
    expect(subHelp).toContain('pelago worktree list')
    expect(subHelp).toContain('Usage: pelago worktree list')
    expect(subHelp).not.toContain('Orca')

    process.env.ORCA_CLI_COMMAND = 'orca'
    const aliasHelp = formatHelp(COMMAND_SPECS, ['worktree', 'list'])
    expect(aliasHelp).toContain('Usage: orca worktree list')

    const rootAliasHelp = formatHelp(COMMAND_SPECS, [])
    expect(rootAliasHelp.startsWith('orca\n')).toBe(true)
    expect(rootAliasHelp).toContain('Usage: orca <command> [options]')

    const backtickSpecHelp = formatHelp(
      [
        {
          path: ['demo'],
          summary: 'Run `pelago` directly (pelago).',
          usage: 'pelago demo',
          allowedFlags: []
        }
      ],
      ['demo']
    )
    expect(backtickSpecHelp).toContain('Run `orca` directly (orca).')
  })

  it('prominently lists Pelago organization/event commands and tags slim-omitted, cloud-only, and non-Windows entries', () => {
    delete process.env.ORCA_CLI_COMMAND
    const help = formatHelp(COMMAND_SPECS, [])

    for (const command of [
      'bot dispatch',
      'bot report',
      'bot escalate',
      'bot pipeline',
      'bot artifact',
      'bot dept',
      'bot org',
      'bot model',
      'bot card',
      'bot shared-memory',
      'bot tools host-mcp',
      'event emit',
      'event log|trace|replay',
      'event rules'
    ]) {
      expect(help).toContain(command)
    }

    expect(help).toMatch(/plugin test\s+\[full build only; omitted in slim releases\]/)
    expect(help).toMatch(/plugin check\s+\[full build only; omitted in slim releases\]/)
    expect(help).toContain('pelago bot dispatch --to <bot> --title <text> --body <text> [--json]')
    expect(help).toContain(
      'pelago bot report [--delegation <delegation-id>] --summary <text> [--json]'
    )
    expect(help).toContain(
      'pelago bot artifact verify --title <title> (--file <path> | --text <text>) (--claims-file <path> | --claims-json <json>) [--json]'
    )
    expect(help).not.toContain('pelago bot dispatch --to <bot> --title <text> --prompt')
    expect(help).not.toContain('pelago bot report --id <delegation-id>')
    expect(help).toMatch(/Browser DOM Automation \[full build only; requires bundled agent-browser/)
    expect(help).toMatch(/skills share\s+\[cloud-compat only\]/)
    expect(help).toMatch(/artifacts\s+\[cloud-compat only\]/)
    expect(help).toMatch(/bot connectors\s+Show which tool each service uses/)
    expect(help).not.toMatch(/bot connectors\s+\[cloud-compat only\]/)
    expect(help).toMatch(/slack find\|check\s+\[cloud-compat only\]/)
    expect(help).toMatch(/claude-teams\s+\[macOS\/Linux only\]/)
    expect(help).toMatch(/serve service: macOS\/Linux only/)
  })

  it('suggests nested bot subcommands when users omit the bot prefix or mistype event/group commands', () => {
    delete process.env.ORCA_CLI_COMMAND
    expect(suggestCommands(COMMAND_SPECS, ['org'])).toContain('bot org')
    expect(suggestCommands(COMMAND_SPECS, ['org', 'tree'])).toContain('bot org tree')
    expect(suggestCommands(COMMAND_SPECS, ['pipeline'])).toContain('bot pipeline')
    expect(suggestCommands(COMMAND_SPECS, ['pipeline', 'run'])).toContain('bot pipeline run')
    expect(suggestCommands(COMMAND_SPECS, ['delegation'])).toContain('bot delegation')
    expect(suggestCommands(COMMAND_SPECS, ['events'])).toContain('event')
    expect(suggestCommands(COMMAND_SPECS, ['bot', 'event'])).toContain('event')
    expect(suggestCommands(COMMAND_SPECS, ['event', 'rule'])).toContain('event rules')

    const errData = unknownCommandData(COMMAND_SPECS, ['pipeline'])
    expect(errData.suggestions[0]).toBe('bot pipeline')
    expect(errData.nextSteps[0]).toContain('pelago bot pipeline')
  })
})
