// Unit tests proving small-window (8K/16K/32K) Tier 1 protection for SOUL, MEMORY, Shared Instructions & Org/Department Charter.
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { resolveStandingInstructionsMaxBytes } from './pelago-direct-context-budget'
import {
  COMPANY_SKILL_SEARCH,
  COMPANY_SKILLS_HEADING,
  formatDirectSkillsSection
} from './pelago-direct-skills-scan'
import { compactStandingInstructionsByPriority } from './pelago-direct-standing-budget'

function buildRealisticStandingInstructions(): string {
  return [
    [
      '## Employee Persona (SOUL.md)',
      'SOUL_MARKER: You are Maya, Principal Research Analyst. Cite primary evidence verbatim.'
    ].join('\n'),
    [
      '## Shared Instructions (Global)',
      'SHARED_GLOBAL_MARKER: Always use Pelago Model Routing Center terminology and verify numbers twice.'
    ].join('\n'),
    [
      '## Organization Position & Command Chain (Pelago Hierarchy)',
      '- Reports to: VP of Research',
      '### Department Charter (Market Intelligence)',
      'DEPT_CHARTER_MARKER: Deliver source-backed competitive briefs every Friday before 18:00.',
      '### Department Shared Memory',
      'DEPT_MEMORY_MARKER: Current focus is Q4 enterprise pricing benchmarks in CNY and USD.'
    ].join('\n'),
    [
      '## Employee Working Memory (MEMORY.md)',
      'MEMORY_MARKER: Founder prefers executive bullet summaries before detailed tables.'
    ].join('\n'),
    [
      '## CLI Tools & Workspace Reference',
      `TIER3_CLI_MARKER: ${'Verbose CLI tool documentation and command flags. '.repeat(300)}`
    ].join('\n'),
    [
      '## Rules & Guidelines',
      `TIER3_RULES_MARKER: ${'Verbose generic formatting rules and examples. '.repeat(300)}`
    ].join('\n')
  ].join('\n\n')
}

describe('pelago-direct-standing-budget small-window Tier 1 persona & charter protection', () => {
  it('protects SOUL, MEMORY, Shared Instructions, and Organization/Department Charter under 8K (3KB), 16K (6KB), and 32K (12KB) budgets while shedding Tier 3 first', () => {
    const raw = buildRealisticStandingInstructions()
    const budgets = [
      { label: '8K', bytes: resolveStandingInstructionsMaxBytes(8_192)! },
      { label: '16K', bytes: resolveStandingInstructionsMaxBytes(16_384)! },
      { label: '32K', bytes: resolveStandingInstructionsMaxBytes(32_768)! }
    ]

    expect(budgets.map((b) => b.bytes)).toEqual([3 * 1024, 6 * 1024, 12 * 1024])

    for (const { bytes } of budgets) {
      const compacted = compactStandingInstructionsByPriority(raw, bytes)
      expect(Buffer.byteLength(compacted, 'utf8')).toBeLessThanOrEqual(bytes)
      // All 4 Tier 1 sections MUST survive even at 8K (3KB)!
      expect(compacted).toContain('SOUL_MARKER:')
      expect(compacted).toContain('SHARED_GLOBAL_MARKER:')
      expect(compacted).toContain('## Organization Position & Command Chain (Pelago Hierarchy)')
      expect(compacted).toContain('DEPT_CHARTER_MARKER:')
      expect(compacted).toContain('DEPT_MEMORY_MARKER:')
      expect(compacted).toContain('MEMORY_MARKER:')
      // Tier 3 verbose CLI Tools & Rules MUST be shed first when space is tight!
      expect(compacted).not.toContain('TIER3_CLI_MARKER:')
      expect(compacted).not.toContain('TIER3_RULES_MARKER:')
    }
  })

  it('classifies custom company Organization Position & Chinese org/shared headings as Tier 1 rather than Tier 3', () => {
    const raw = [
      '## Organization Position & Command Chain (Acme Robotics)\nACME_ORG_MARKER: Hardware Division\n### Department Charter (Robotics)\nROBOTICS_CHARTER_MARKER: Safety first.',
      '## \u7ec4\u7ec7\u5b9a\u4f4d\u4e0e\u6c47\u62a5\u5173\u7cfb\nZH_ORG_MARKER: \u5411\u7814\u53d1\u603b\u76d1\u6c47\u62a5\u3002',
      '## \u5171\u4eab\u6307\u4ee4\nZH_SHARED_MARKER: \u7edf\u4e00\u4f7f\u7528\u7b80\u4f53\u4e2d\u6587\u8f93\u51fa\u3002',
      `## CLI Tools\n${'drop-me '.repeat(600)}`
    ].join('\n\n')

    const compacted = compactStandingInstructionsByPriority(raw, 2 * 1024)
    expect(Buffer.byteLength(compacted, 'utf8')).toBeLessThanOrEqual(2 * 1024)
    expect(compacted).toContain('ACME_ORG_MARKER:')
    expect(compacted).toContain('ROBOTICS_CHARTER_MARKER:')
    expect(compacted).toContain('ZH_ORG_MARKER:')
    expect(compacted).toContain('ZH_SHARED_MARKER:')
    expect(compacted).not.toContain('drop-me')
  })

  it('fairly shares 8K budget across oversized Tier 1 sections without leaving open fences', () => {
    const raw = [
      `## Employee Persona (SOUL.md)\n<<<\nSOUL_KEEP\n${'soul line\n'.repeat(250)}>>>`,
      `## Shared Instructions (Global)\nGLOBAL_KEEP\n${'global line\n'.repeat(250)}`,
      `## Organization Position & Command Chain (Pelago Hierarchy)\nORG_KEEP\n${'org line\n'.repeat(250)}`,
      `## Rules\nRULES_DROP\n${'rules line\n'.repeat(400)}`
    ].join('\n\n')

    const compacted = compactStandingInstructionsByPriority(raw, 3 * 1024)
    expect(Buffer.byteLength(compacted, 'utf8')).toBeLessThanOrEqual(3 * 1024)
    expect(compacted).toContain('SOUL_KEEP')
    expect(compacted).toContain('GLOBAL_KEEP')
    expect(compacted).toContain('ORG_KEEP')
    expect(compacted).not.toContain('RULES_DROP')
    // Angle fence opened in SOUL.md MUST be closed cleanly even after truncation.
    expect((compacted.match(/^<<<$/gm) ?? []).length).toBe((compacted.match(/^>>>$/gm) ?? []).length)
  })
})

describe('skills in a small window', () => {
  const skills = (count: number) =>
    formatDirectSkillsSection([
      {
        heading: COMPANY_SKILLS_HEADING,
        search: COMPANY_SKILL_SEARCH,
        skills: Array.from({ length: count }, (_, n) => ({
          name: `Skill ${n}`,
          description: `What it does \u2192 in words ${'d'.repeat(300)}`,
          skillFile: join('shared', 'skills', `skill-${n}`, 'SKILL.md')
        }))
      }
    ])!
  const withSkills = (count: number, maxBytes: number): string => {
    const text = compactStandingInstructionsByPriority(
      `## Employee Persona (SOUL.md)\n${'SOUL '.repeat(4_000)}\n\n${skills(count)}`,
      maxBytes
    )
    expect(Buffer.byteLength(text, 'utf8')).toBeLessThanOrEqual(maxBytes)
    return text
  }

  it('are all named with the way to read them, however long the rest is', () => {
    // 12 KB: what a model of unknown window gets. 40 skills are by name already.
    for (const count of [25, 40]) {
      const text = withSkills(count, resolveStandingInstructionsMaxBytes(32_768)!)
      for (let n = 0; n < count; n += 1) {
        expect(text).toMatch(new RegExp(`skill-${n}\\b`))
      }
      expect(text).toContain(join('shared', 'skills', '<name>', 'SKILL.md'))
      expect(text).toContain('SOUL SOUL')
    }
  })

  it('say how many are left out and what finds them where even the names are too many', () => {
    expect(withSkills(300, 3 * 1024)).toMatch(/, and \d+ more: `shared_memory_read`.* finds them/)
  })

  it('keep their descriptions where there is room', () => {
    const text = compactStandingInstructionsByPriority(
      `## Employee Persona (SOUL.md)\nSOUL\n\n${skills(3)}\n\n## Rules & Guidelines\n${'r'.repeat(20_000)}`,
      12 * 1024
    )
    expect(text).toContain('- Skill 0: What it does')
  })
})
