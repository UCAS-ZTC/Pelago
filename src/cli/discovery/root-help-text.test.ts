import { describe, expect, it } from 'vitest'
import { formatHelp } from './help'

describe('pelago CLI root help text (R1-48)', () => {
  const help = formatHelp([], [])

  it('leads environment variables with PELAGO_PAIRING_CODE and PELAGO_ENVIRONMENT', () => {
    const pelagoPairIdx = help.indexOf('PELAGO_PAIRING_CODE')
    const orcaPairIdx = help.indexOf('ORCA_PAIRING_CODE')
    const pelagoEnvIdx = help.indexOf('PELAGO_ENVIRONMENT')
    const orcaEnvIdx = help.indexOf('ORCA_ENVIRONMENT')
    expect(pelagoPairIdx).toBeGreaterThan(-1)
    expect(pelagoEnvIdx).toBeGreaterThan(-1)
    if (orcaPairIdx !== -1) {
      expect(pelagoPairIdx).toBeLessThan(orcaPairIdx)
    }
    if (orcaEnvIdx !== -1) {
      expect(pelagoEnvIdx).toBeLessThan(orcaEnvIdx)
    }
  })

  it('highlights pelago-direct and Pelago bot pipeline/model catalog commands', () => {
    expect(help).toContain('pelago-direct')
    expect(help).toContain('pelago bot pipeline list')
    expect(help).toContain('pelago bot model catalog')
  })

  it('annotates cloud-compatibility integrations clearly', () => {
    expect(help).toContain('[cloud-compat only]')
  })
})
