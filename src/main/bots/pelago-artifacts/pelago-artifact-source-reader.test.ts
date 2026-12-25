import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { botHomeFolder } from '../bot-home'
import { resolveArtifactSourceInput } from './pelago-artifact-source-reader'

const tempDirs: string[] = []

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('[R1-41] artifact source reader friendly missing-file errors', () => {
  it('throws a clean user-friendly error without raw ENOENT/realpath syscall text when source file is missing', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pelago-artifact-missing-'))
    tempDirs.push(dir)
    const missingFile = join(dir, 'does-not-exist.md')

    let caughtMessage = ''
    try {
      await resolveArtifactSourceInput({
        runtime: {} as never,
        filePath: missingFile,
        workspaceRootOverride: dir,
        isAgentCaller: false,
        callerBotFolder: null
      })
    } catch (err) {
      caughtMessage = err instanceof Error ? err.message : String(err)
    }

    expect(caughtMessage).toContain('Source file not found or inaccessible')
    expect(caughtMessage).not.toMatch(/ENOENT|realpath/i)
  })

  it('[R2-02] blocks sensitive credential files even inside botOwnRoot when isAgentCaller is true', async () => {
    const botFolder = `test-bot-r2-02-${Date.now()}`
    const botRoot = botHomeFolder({ folder: botFolder })
    mkdirSync(join(botRoot, '.git', 'refs'), { recursive: true })
    tempDirs.push(botRoot)
    const envFile = join(botRoot, '.env')
    const gitConfig = join(botRoot, '.git', 'config')
    const safeReport = join(botRoot, 'report.md')
    writeFileSync(envFile, 'SECRET_KEY=top_secret_bot_env\n', 'utf8')
    writeFileSync(gitConfig, '[core]\n\trepositoryformatversion = 0\n', 'utf8')
    writeFileSync(safeReport, '# Quarterly Report\n', 'utf8')

    await expect(
      resolveArtifactSourceInput({
        runtime: { listFolderWorkspaces: () => [] } as never,
        filePath: envFile,
        isAgentCaller: true,
        callerBotFolder: botFolder
      })
    ).rejects.toThrow(/sensitive credential file/i)

    await expect(
      resolveArtifactSourceInput({
        runtime: { listFolderWorkspaces: () => [] } as never,
        filePath: join(botRoot, '.git', 'refs', '..', 'config'),
        isAgentCaller: true,
        callerBotFolder: botFolder
      })
    ).rejects.toThrow(/sensitive credential file/i)

    // Regular report inside botOwnRoot remains allowed
    const ok = await resolveArtifactSourceInput({
      runtime: { listFolderWorkspaces: () => [] } as never,
      filePath: safeReport,
      isAgentCaller: true,
      callerBotFolder: botFolder
    })
    expect(ok.label).toContain('report')
    expect(ok.text).toContain('Quarterly Report')
  })
})
