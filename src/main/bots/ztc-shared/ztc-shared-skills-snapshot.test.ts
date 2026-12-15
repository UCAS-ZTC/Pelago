import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  PELAGO_SNAPSHOT_SCHEMA_VERSION,
  parsePelagoCompanySnapshot,
  redactPelagoCompanySnapshot
} from '../../../shared/ztc-bots/pelago-company-snapshot-schema'
import {
  isValidSnapshotSkillName,
  isValidSnapshotSkillRelPath
} from '../../../shared/ztc-bots/pelago-company-snapshot-sections'
import {
  exportZtcSharedSkillFiles,
  importZtcSharedSkillFiles
} from './ztc-shared-skills-snapshot'

const tempDirs: string[] = []

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('ztc-shared-skills-snapshot export & import', () => {
  it('round-trips _shared/skills/* text files safely, skips binaries, redacts secrets, and honors merge vs replace', async () => {
    const srcRoot = mkdtempSync(join(tmpdir(), 'pelago-skills-src-'))
    const dstRoot = mkdtempSync(join(tmpdir(), 'pelago-skills-dst-'))
    tempDirs.push(srcRoot, dstRoot)

    const skillDir = join(srcRoot, '_shared', 'skills', 'code-review')
    mkdirSync(join(skillDir, 'references'), { recursive: true })
    const syntheticKey = ['sk', 'proj', 'abcdef1234567890XYZ987654'].join('-')
    writeFileSync(join(skillDir, 'SKILL.md'), `# Code Review\nNever expose ${syntheticKey}\n`, 'utf8')
    writeFileSync(join(skillDir, 'references', 'checklist.md'), '- Check tests\n', 'utf8')
    writeFileSync(join(skillDir, 'binary.bin'), Buffer.from([0, 1, 2, 3]))

    const exported = await exportZtcSharedSkillFiles(srcRoot)
    expect(exported.truncatedCount).toBe(0)
    expect(exported.files.map((f) => `${f.skillName}/${f.relativePath}`)).toEqual([
      'code-review/references/checklist.md',
      'code-review/SKILL.md'
    ])

    const parsed = parsePelagoCompanySnapshot(
      JSON.stringify({
        schemaVersion: PELAGO_SNAPSHOT_SCHEMA_VERSION,
        exportedAt: 1,
        sharedSkills: exported.files
      })
    )
    expect(parsed.ok).toBe(true)
    if (parsed.ok) {
      const redacted = redactPelagoCompanySnapshot(parsed.snapshot)
      const skillContent = redacted.sharedSkills?.find((f) => f.relativePath === 'SKILL.md')?.content
      expect(skillContent).toContain('[REDACTED_SECRET]')
      expect(skillContent).not.toContain(syntheticKey)

      const imported = await importZtcSharedSkillFiles('merge', redacted.sharedSkills ?? [], dstRoot)
      expect(imported.filesApplied).toBe(2)
      expect(readFileSync(join(dstRoot, '_shared', 'skills', 'code-review', 'SKILL.md'), 'utf8')).toContain(
        '[REDACTED_SECRET]'
      )

      // Merge mode skips existing files; replace mode overwrites them
      const mergedAgain = await importZtcSharedSkillFiles(
        'merge',
        [{ skillName: 'code-review', relativePath: 'SKILL.md', content: '# Updated' }],
        dstRoot
      )
      expect(mergedAgain.filesApplied).toBe(0)
      const replaced = await importZtcSharedSkillFiles(
        'replace',
        [{ skillName: 'code-review', relativePath: 'SKILL.md', content: '# Updated' }],
        dstRoot
      )
      expect(replaced.filesApplied).toBe(1)
      expect(readFileSync(join(dstRoot, '_shared', 'skills', 'code-review', 'SKILL.md'), 'utf8')).toBe(
        '# Updated'
      )
      // Atomic write leaves no leftover .tmp files behind
      expect(
        readdirSync(join(dstRoot, '_shared', 'skills', 'code-review')).some((f) => f.endsWith('.tmp'))
      ).toBe(false)
    }
  })

  it('rejects NTFS ADS colons, trailing dots/spaces, and Windows reserved device names on skill names and paths', async () => {
    for (const badName of [
      'skill.',
      'skill ',
      ' skill',
      'skill:ads',
      'conin$',
      'conout$',
      'clock$',
      'com0',
      'lpt0',
      'COM0.txt',
      'LPT0.md'
    ]) {
      expect(isValidSnapshotSkillName(badName), `bad skillName: ${badName}`).toBe(false)
    }

    for (const badRelPath of [
      'SKILL.md:evil',
      'C:SKILL.md',
      'references./SKILL.md',
      'references /SKILL.md',
      'SKILL.md.',
      'SKILL.md ',
      'conin$',
      'conout$',
      'clock$',
      'com0',
      'lpt0',
      'sub/conin$.md',
      'sub/COM0.md',
      'sub/LPT0.md'
    ]) {
      expect(isValidSnapshotSkillRelPath(badRelPath), `bad relPath: ${badRelPath}`).toBe(false)
    }

    const dstRoot = mkdtempSync(join(tmpdir(), 'pelago-skills-bad-'))
    tempDirs.push(dstRoot)
    await expect(
      importZtcSharedSkillFiles(
        'replace',
        [{ skillName: 'code-review', relativePath: 'SKILL.md:ads', content: 'bad' }],
        dstRoot
      )
    ).rejects.toThrow()
    await expect(
      importZtcSharedSkillFiles(
        'replace',
        [{ skillName: 'code-review ', relativePath: 'SKILL.md', content: 'bad' }],
        dstRoot
      )
    ).rejects.toThrow()
  })
})
