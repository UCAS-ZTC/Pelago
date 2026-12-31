// Regression tests for D106 and D107:
// - D106: `bot connectors` root help line must not claim `[cloud-compat only]`.
// - D107: Automation write commands must explain who can run them in plain language, and all
//   limit/overlap/trial flags must have real option descriptions in `--help`.
import { describe, expect, it } from 'vitest'
import { COMMAND_SPECS } from '../specs'
import { formatHelp } from './help'

describe('bot connectors and automations CLI help accuracy (D106, D107)', () => {
  it('does not label `bot connectors` as [cloud-compat only] in root help (D106)', () => {
    const rootHelp = formatHelp(COMMAND_SPECS, [])
    const connectorsLine = rootHelp
      .split('\n')
      .find((line) => /^\s+bot connectors\b/.test(line))
    expect(connectorsLine).toBeDefined()
    expect(connectorsLine).not.toContain('[cloud-compat only]')
    expect(connectorsLine?.toLowerCase()).toMatch(/tool|service|signed in|connect/)
  })

  it('documents write-caller restrictions and all limit/overlap/trial flags on automation commands (D107)', () => {
    const writeCommands = [
      ['automations', 'create'],
      ['automations', 'watch-pr'],
      ['automations', 'edit'],
      ['automations', 'remove'],
      ['automations', 'run'],
      ['automations', 'cancel-run'],
      ['automations', 'trial-accept']
    ]
    for (const cmd of writeCommands) {
      const help = formatHelp(COMMAND_SPECS, cmd)
      expect(help, `missing caller note on ${cmd.join(' ')}`).toMatch(
        /ordinary terminal|paired-agent|desktop app/i
      )
    }

    for (const cmd of [
      ['automations', 'create'],
      ['automations', 'edit']
    ]) {
      const help = formatHelp(COMMAND_SPECS, cmd)
      for (const flag of [
        'max-run-cost',
        'max-daily-cost',
        'max-duration',
        'reason',
        'prevent-overlap',
        'no-prevent-overlap',
        'trial'
      ]) {
        const line = help.split('\n').find((l) => l.trim().startsWith(`--${flag}`))
        expect(line, `missing --${flag} in ${cmd.join(' ')} help`).toBeDefined()
        // Must have a real description, not just bare `--flag`.
        expect(line!.trim().length, `bare --${flag} without description`).toBeGreaterThan(
          `--${flag}`.length + 4
        )
      }
    }

    const runHelp = formatHelp(COMMAND_SPECS, ['automations', 'run'])
    const allowOverlapLine = runHelp
      .split('\n')
      .find((l) => l.trim().startsWith('--allow-overlap'))
    expect(allowOverlapLine).toBeDefined()
    expect(allowOverlapLine!.trim().length).toBeGreaterThan('--allow-overlap'.length + 4)
  })
})
