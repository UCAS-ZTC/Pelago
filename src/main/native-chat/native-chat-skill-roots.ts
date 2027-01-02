// The skill folders a chat loads beside the agent's own: Orca's visuals skill, then each linked project's.
import { basename, dirname, join } from 'node:path'

/** One skills folder, in the shapes the agents take it. */
export type NativeChatSkillRoot = {
  /** Holds <skill>/SKILL.md; Codex and OpenCode take this. */
  skillsRoot: string
  /** A folder whose skills/ is skillsRoot; Grok and OMP plugin folders take this. */
  pluginDir: string
  /** Its skills are links, which Grok plugin folders skip. */
  linksOut?: true
}

export type LinkedProjectSkill = {
  name: string
  description: string
  /** The SKILL.md with links resolved, so an agent that reads it from the index finds it. */
  skillFile: string
}

/** A project a bot links for skills, as a chat about to start loads it. */
export type LinkedSkillProject = {
  name: string
  repoPath: string
  skills: readonly LinkedProjectSkill[]
}

/** A bot chat's linked skills: the bot's one folder of links to every linked project's admitted
 *  skills (skills/ for plugin-folder agents and Codex, .claude/skills for Claude as an added
 *  directory), which Orca keeps current so a running Claude or Codex picks changes up; null for a
 *  chat that isn't a bot's. */
export type LinkedSkills = {
  root: (NativeChatSkillRoot & { linksOut: true }) | null
  projects: readonly LinkedSkillProject[]
}

export const NO_LINKED_SKILLS: LinkedSkills = { root: null, projects: [] }

/** A linked project's skills as a list names them. */
export type LinkedSkillListing = Pick<LinkedSkillProject, 'name' | 'skills'>

// Codex budgets its skill list at 2% of context; the described part of the index stays well under that.
const DESCRIBED_MAX_CHARS = 12_000

/** The rest by folder name, which with its path is enough to open one: no skill is left out. */
function namedSkills(skills: readonly LinkedProjectSkill[]): string[] {
  const byParent = new Map<string, string[]>()
  for (const { skillFile } of skills) {
    const folder = dirname(skillFile)
    byParent.set(dirname(folder), [...(byParent.get(dirname(folder)) ?? []), basename(folder)])
  }
  return [...byParent].map(
    ([parent, names]) =>
      `  - By name only, each in ${join(parent, '<name>', 'SKILL.md')}: ${names.join(', ')}`
  )
}

function skillIndex(projects: readonly LinkedSkillListing[]): string[] {
  const lines = ['These are not loaded as your skills. When one fits, read its SKILL.md first:']
  let size = lines[0]!.length
  for (const project of projects) {
    lines.push(`- ${project.name}:`)
    const described: string[] = []
    for (const skill of project.skills) {
      const line = `  - ${skill.name}: ${skill.description} \u2192 ${skill.skillFile}`
      if (size + line.length + 1 > DESCRIBED_MAX_CHARS) {
        break
      }
      described.push(line)
      size += line.length + 1
    }
    lines.push(...described, ...namedSkills(project.skills.slice(described.length)))
  }
  return lines
}

/** How the bot uses linked skills, with an index of those its agent didn't load (or, `named`, the
 *  names of those it did, which a running agent's own list may not show yet); null without any. */
export function linkedSkillsSection(
  projects: readonly LinkedSkillListing[],
  unloaded: readonly LinkedSkillListing[],
  named = false
): string | null {
  if (projects.length === 0) {
    return null
  }
  const names = projects.map((project) => project.name).join(', ')
  return [
    '## Skills from linked projects',
    '',
    `Skills from ${names}: use them to plan and drive that project's work; code work still goes to a worker in that project, which has them too; name the skill in the spec.`,
    ...(named
      ? [
          '',
          ...projects
            .filter((project) => !unloaded.includes(project))
            .map(
              (project) =>
                `- ${project.name}: ${project.skills.map((skill) => skill.name).join(', ')}`
            )
        ]
      : []),
    ...(unloaded.length > 0 ? ['', ...skillIndex(unloaded)] : [])
  ].join('\n')
}
