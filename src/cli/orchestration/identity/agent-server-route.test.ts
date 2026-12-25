import { globSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { FLAG_HELP_TEXT } from '../../discovery/flag-help-text'
import { resolveAgentServerRouteSelector } from './agent-server-route'

describe('agent-server-route PELAGO_ENVIRONMENT & CLI env hygiene (R2-31)', () => {
  it('recognizes PELAGO_ENVIRONMENT when ORCA_ENVIRONMENT is unset and prefers PELAGO_ENVIRONMENT when both are set', () => {
    const emptyFlags = new Map<string, string | boolean>()

    expect(
      resolveAgentServerRouteSelector(emptyFlags, {
        PELAGO_ENVIRONMENT: 'wsl-dev'
      })
    ).toEqual({
      name: 'wsl-dev',
      route: 'PELAGO_ENVIRONMENT=wsl-dev'
    })

    expect(
      resolveAgentServerRouteSelector(emptyFlags, {
        PELAGO_ENVIRONMENT: 'wsl-dev',
        ORCA_ENVIRONMENT: 'legacy-box'
      })
    ).toEqual({
      name: 'wsl-dev',
      route: 'PELAGO_ENVIRONMENT=wsl-dev'
    })

    expect(
      resolveAgentServerRouteSelector(emptyFlags, {
        ORCA_ENVIRONMENT: 'legacy-box'
      })
    ).toEqual({
      name: 'legacy-box',
      route: 'ORCA_ENVIRONMENT=legacy-box'
    })

    expect(
      resolveAgentServerRouteSelector(new Map([['environment', 'flag-box']]), {
        PELAGO_ENVIRONMENT: 'wsl-dev'
      })
    ).toEqual({
      name: 'flag-box',
      route: '--environment flag-box'
    })
  })

  it('documents PELAGO_ENVIRONMENT and PELAGO_PAIRING_CODE in flag-help-text', () => {
    expect(FLAG_HELP_TEXT.environment).toContain('PELAGO_ENVIRONMENT')
    expect(FLAG_HELP_TEXT.environment).toContain('PELAGO_PAIRING_CODE')
    expect(FLAG_HELP_TEXT.environment).toContain('ORCA_ENVIRONMENT/ORCA_PAIRING_CODE')
  })

  it('forbids raw process.env.ORCA_(ENVIRONMENT|PAIRING_CODE|REMOTE_PAIRING) reads outside pelago-cli-env.ts', () => {
    const cliRoot = path.resolve(process.cwd(), 'src', 'cli')
    const files = globSync('**/*.ts', { cwd: cliRoot })
    const rawReadPattern = /\bprocess\.env\.ORCA_(?:ENVIRONMENT|PAIRING_CODE|REMOTE_PAIRING)\b/
    const violations: string[] = []

    for (const rel of files) {
      const normalized = rel.split(path.sep).join('/')
      if (
        normalized === 'runtime/pelago-cli-env.ts' ||
        /\.(?:test|spec|eval)\.ts$/.test(normalized)
      ) {
        continue
      }
      const source = readFileSync(path.join(cliRoot, rel), 'utf8')
      if (rawReadPattern.test(source)) {
        violations.push(normalized)
      }
    }

    expect(violations).toEqual([])
  })
})
