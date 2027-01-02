// How company skills are listed, found and announced to an employee, in the same words on every engine.
import { queryWords } from '../text/query-words'

export type NamedSkill = {
  name: string
  description: string
  /** Its SKILL.md. */
  skillFile: string
}

// Names and descriptions are whatever a skill's author wrote. A skill's description may have 1,024 characters by the
// SKILL.md format, so a longer one is no description any more.
const MAX_NAME = 120
const MAX_DESCRIPTION = 1_024
const CONTROL_CHAR_RE = /\p{Cc}+/gu

const oneLine = (text: string): string =>
  text.replace(CONTROL_CHAR_RE, ' ').replace(/[[\]\s]+/g, ' ').trim()

export function skillLabel({ name }: Pick<NamedSkill, 'name'>): string {
  const label = oneLine(name)
  return label.length > MAX_NAME ? `${label.slice(0, MAX_NAME)}...` : label
}

/** One skill with what it does and where it lies. */
export function skillLine(skill: NamedSkill): string {
  const description = oneLine(skill.description)
  const does =
    description.length > MAX_DESCRIPTION
      ? `${description.slice(0, MAX_DESCRIPTION)}... (the rest is in its SKILL.md)`
      : description
  return `- ${skillLabel(skill)}${does ? `: ${does}` : ''} \u2192 ${skill.skillFile}`
}

/** The skills that share a word with what somebody wants to do, the best first. */
export function findSkills<T extends NamedSkill>(skills: readonly T[], query: string): T[] {
  const asked = query.trim().toLowerCase()
  const words = queryWords(asked)
  const ranked = skills
    .map((skill) => {
      const name = skill.name.toLowerCase()
      const does = skill.description.toLowerCase()
      const hits = words.reduce(
        (sum, word) => sum + (name.includes(word) ? 3 : 0) + (does.includes(word) ? 1 : 0),
        0
      )
      return { skill, score: hits + (asked && (name === asked || asked.includes(name)) ? 100 : 0) }
    })
    .filter(({ score }) => score > 0)
    .toSorted((a, b) => b.score - a.score)
  const best = ranked[0]?.score ?? 0
  return ranked.filter(({ score }) => score * 3 >= best).map(({ skill }) => skill)
}

export type FoundSkills = {
  found: { name: string; description: string; skillFile: string }[]
  /** Other skills by name only, so that a question in other words than the descriptions' is no dead end. */
  otherNames: string[]
}

export function foundSkills(skills: readonly NamedSkill[], query: string): FoundSkills | null {
  if (skills.length === 0) {
    return null
  }
  const found = findSkills(skills, query)
  return {
    found: found.map(({ name, description, skillFile }) => ({ name, description, skillFile })),
    otherNames: found.length > 0 ? [] : skills.map(skillLabel)
  }
}

/** Null: nothing worth a line. What the search was for stood somewhere else then. */
export function foundSkillsText(result: FoundSkills, hasOtherMatches: boolean): string | null {
  if (result.found.length === 0 && hasOtherMatches) {
    return null
  }
  return result.found.length > 0
    ? ['Company skills that fit (read the SKILL.md):', ...result.found.map(skillLine)].join('\n')
    : `No company skill has these words. By name there are: ${result.otherNames.join(', ')}. Search again with a name to see what it does.`
}

/** Said once, and only where the company has skills outside the employee's list. */
export function borrowSkillLine(count: number, search: string): string {
  return `The company has ${count} more ${count === 1 ? 'skill' : 'skills'}, meant for others. When a small part of your work needs one, borrow it instead of handing the work over: ${search} with a few words on what you want to do finds it, then read its SKILL.md. A skill only says how something is done; it gives no rights.`
}
