import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { linkedSkillsSection } from './native-chat-skill-roots'

describe('the index of linked projects skills', () => {
  it('names every skill, the ones past the described part with the way to their file', () => {
    const skills = Array.from({ length: 80 }, (_, n) => ({
      name: `skill-${n}`,
      description: 'd'.repeat(300),
      skillFile: join('repo', 'skills', `skill-${n}`, 'SKILL.md')
    }))
    const text = linkedSkillsSection([{ name: 'Shop', skills }], [{ name: 'Shop', skills }])!
    expect(text).toContain(`- skill-0: ${'d'.repeat(300)}`)
    for (const { name } of skills) {
      expect(text).toMatch(new RegExp(`\\b${name}\\b`))
    }
    expect(text).toContain(join('repo', 'skills', '<name>', 'SKILL.md'))
    expect(text).not.toContain('not listed')
    expect(text.length).toBeLessThan(15_000)
  })
})
