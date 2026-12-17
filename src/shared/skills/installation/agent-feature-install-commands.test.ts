import { describe, expect, it } from 'vitest'
import {
  buildAgentFeatureSkillInstallArgs,
  buildAgentFeatureSkillInstallCommand,
  ORCA_SKILLS_DEFAULT_REF,
  ORCA_SKILLS_REPOSITORY_URL,
  resolveSkillsRepositoryRef,
  SKILLS_CLI_VERSION
} from './agent-feature-install-commands'

describe('agent-feature-install-commands (P1-38c)', () => {
  it('points to UCAS-ZTC/Pelago instead of stablyai/orca', () => {
    expect(ORCA_SKILLS_REPOSITORY_URL).toBe('https://github.com/UCAS-ZTC/Pelago')
    const cmd = buildAgentFeatureSkillInstallCommand(['orca-cli', 'orchestration'], {
      sourceCommit: 'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2'
    })
    expect(cmd).toBe(
      `npx skills@${SKILLS_CLI_VERSION} add https://github.com/UCAS-ZTC/Pelago/tree/a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2 --skill orca-cli --skill orchestration --global`
    )
    expect(cmd).not.toContain('stablyai/orca')
  })

  it('safely falls back to main when sourceCommit is missing, unknown, dirty, or all-zeros', () => {
    expect(resolveSkillsRepositoryRef(undefined)).toBe(ORCA_SKILLS_DEFAULT_REF)
    expect(resolveSkillsRepositoryRef('')).toBe('main')
    expect(resolveSkillsRepositoryRef('unknown')).toBe('main')
    expect(resolveSkillsRepositoryRef('dev')).toBe('main')
    expect(resolveSkillsRepositoryRef('0'.repeat(40))).toBe('main')
    expect(resolveSkillsRepositoryRef('a1b2c3d-dirty')).toBe('main')

    const args = buildAgentFeatureSkillInstallArgs(['orchestration'], {
      sourceCommit: '0'.repeat(40)
    })
    expect(args).toContain('https://github.com/UCAS-ZTC/Pelago/tree/main')
  })
})
