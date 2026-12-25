import { describe, expect, it } from 'vitest'
import {
  readPelagoCliEnvWithSource,
  readPelagoEnv,
  readPelagoEnvironmentEnv,
  readPelagoEnvironmentEnvWithSource,
  readPelagoPairingCodeEnv,
  readPelagoPairingCodeEnvWithSource
} from './pelago-cli-env'

describe('pelago-cli-env (R1-48)', () => {
  it('prefers PELAGO_* over ORCA_* when both are set', () => {
    const env = {
      PELAGO_PAIRING_CODE: 'pelago-code-123',
      ORCA_PAIRING_CODE: 'orca-code-456',
      PELAGO_ENVIRONMENT: 'wsl-dev',
      ORCA_ENVIRONMENT: 'orca-dev'
    }
    expect(readPelagoPairingCodeEnv(env)).toBe('pelago-code-123')
    expect(readPelagoPairingCodeEnvWithSource(env)).toEqual({
      value: 'pelago-code-123',
      name: 'PELAGO_PAIRING_CODE'
    })
    expect(readPelagoEnvironmentEnv(env)).toBe('wsl-dev')
    expect(readPelagoEnvironmentEnvWithSource(env)).toEqual({
      value: 'wsl-dev',
      name: 'PELAGO_ENVIRONMENT'
    })
  })

  it('falls back to ORCA_* when PELAGO_* is unset or empty/whitespace', () => {
    const env = {
      PELAGO_PAIRING_CODE: '   ',
      ORCA_PAIRING_CODE: '  legacy-pair-789  ',
      PELAGO_ENVIRONMENT: '',
      ORCA_ENVIRONMENT: 'prod-box'
    }
    expect(readPelagoPairingCodeEnv(env)).toBe('legacy-pair-789')
    expect(readPelagoPairingCodeEnvWithSource(env)).toEqual({
      value: 'legacy-pair-789',
      name: 'ORCA_PAIRING_CODE'
    })
    expect(readPelagoEnvironmentEnv(env)).toBe('prod-box')
    expect(readPelagoEnvironmentEnvWithSource(env)).toEqual({
      value: 'prod-box',
      name: 'ORCA_ENVIRONMENT'
    })
  })

  it('returns undefined/null when neither PELAGO_* nor ORCA_* has a non-empty value', () => {
    expect(readPelagoEnv('ENVIRONMENT', {})).toBeUndefined()
    expect(
      readPelagoCliEnvWithSource('PAIRING_CODE', {
        PELAGO_PAIRING_CODE: '',
        ORCA_PAIRING_CODE: ' '
      })
    ).toBeNull()
  })
})
