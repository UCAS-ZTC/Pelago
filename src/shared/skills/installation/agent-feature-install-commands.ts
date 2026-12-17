// COMPAT(wsl-bridge): removed when WSL runs as an orcad host.
export const ORCA_SKILLS_REPOSITORY_URL = 'https://github.com/UCAS-ZTC/Pelago'
export const ORCA_SKILLS_DEFAULT_REF = 'main'

// Pin one CLI across install rails: 1.5.x lacks commit fetch and bare npx may reuse stale/wrong binaries (#18687).
export const SKILLS_CLI_VERSION = '1.7.2'

const VALID_HEX_COMMIT_RE = /^[0-9a-f]{7,40}$/i
const ALL_ZEROS_RE = /^0+$/

export type AgentFeatureSkillCommandOptions = {
  /** Full commit the running build was made from; falls back to `main` when unavailable or unpinned. */
  sourceCommit?: string
  global?: boolean
}

/** Resolves a safe Git ref on UCAS-ZTC/Pelago so local/dev/placeholder commits never produce a 404 tree URL. */
export function resolveSkillsRepositoryRef(sourceCommit?: string): string {
  const trimmed = sourceCommit?.trim() ?? ''
  if (!trimmed || !VALID_HEX_COMMIT_RE.test(trimmed) || ALL_ZEROS_RE.test(trimmed)) {
    return ORCA_SKILLS_DEFAULT_REF
  }
  return trimmed
}

export function buildAgentFeatureSkillInstallArgs(
  skillNames: readonly string[],
  options: AgentFeatureSkillCommandOptions
): string[] {
  if (skillNames.length === 0) {
    throw new Error('At least one skill name is required.')
  }
  const global = options.global ?? true
  const ref = resolveSkillsRepositoryRef(options.sourceCommit)
  // One flag per skill works with both single-value and variadic parsers.
  const skillArgs = skillNames.flatMap((name) => ['--skill', name])
  return [
    `skills@${SKILLS_CLI_VERSION}`,
    'add',
    // Use the build commit when valid, or fall back to main on local/unpinned builds.
    `${ORCA_SKILLS_REPOSITORY_URL}/tree/${ref}`,
    ...skillArgs,
    ...(global ? ['--global'] : [])
  ]
}

export function buildAgentFeatureSkillInstallCommand(
  skillNames: readonly string[],
  options: AgentFeatureSkillCommandOptions
): string {
  return `npx ${buildAgentFeatureSkillInstallArgs(skillNames, options).join(' ')}`
}
