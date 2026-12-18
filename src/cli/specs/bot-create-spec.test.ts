import { describe, expect, it } from 'vitest'
import { parseArgs, validateCommandAndFlags } from '../arguments/args'
import { COMMAND_SPECS } from '../specs'

describe('BOT_COMMAND_SPECS bot create governance flags', () => {
  it('accepts all governed bot create flags including dept, role, title, reason, and boolean skip-first-run', () => {
    const argv = [
      'bot',
      'create',
      '--name',
      'Security Auditor',
      '--agent',
      'pelago-direct',
      '--purpose',
      'Audit security posture',
      '--dept',
      'dept-sec',
      '--role',
      'lead',
      '--title',
      'Security Lead',
      '--reason',
      'Expand security review capacity',
      '--skip-first-run',
      '--json'
    ]
    const parsed = parseArgs(argv, undefined, COMMAND_SPECS)
    expect(() => validateCommandAndFlags(COMMAND_SPECS, parsed)).not.toThrow()
    expect(parsed.commandPath).toEqual(['bot', 'create'])
    expect(parsed.flags.get('dept')).toBe('dept-sec')
    expect(parsed.flags.get('role')).toBe('lead')
    expect(parsed.flags.get('title')).toBe('Security Lead')
    expect(parsed.flags.get('reason')).toBe('Expand security review capacity')
    expect(parsed.flags.get('skip-first-run')).toBe(true)
  })

  it('treats --offer and --skip-first-run as boolean flags and rejects explicit values on them', () => {
    const offerParsed = parseArgs(
      ['bot', 'create', '--offer', '--name', 'Helper', '--purpose', 'Help out'],
      undefined,
      COMMAND_SPECS
    )
    expect(() => validateCommandAndFlags(COMMAND_SPECS, offerParsed)).not.toThrow()
    expect(offerParsed.flags.get('offer')).toBe(true)

    const badSkip = parseArgs(
      ['bot', 'create', '--name', 'Helper', '--skip-first-run=yes'],
      undefined,
      COMMAND_SPECS
    )
    expect(() => validateCommandAndFlags(COMMAND_SPECS, badSkip)).toThrow(
      /--skip-first-run does not take a value/
    )
  })

  it('accepts --role chief at the CLI spec layer and documents chief in help usage/notes', () => {
    const parsed = parseArgs(
      ['bot', 'create', '--name', 'Chief Bot', '--role', 'chief', '--skip-first-run'],
      undefined,
      COMMAND_SPECS
    )
    expect(() => validateCommandAndFlags(COMMAND_SPECS, parsed)).not.toThrow()
    expect(parsed.flags.get('role')).toBe('chief')

    const spec = COMMAND_SPECS.find((entry) => entry.path.join(' ') === 'bot create')
    expect(spec?.usage).toContain('--role member|lead|chief')
    expect(spec?.notes?.join('\n')).toContain('member|lead|chief')
  })
})
