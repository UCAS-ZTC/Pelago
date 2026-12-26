import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  folderPathCandidatesFromArguments,
  normalizeOsOpenedFolderArgument,
  OsOpenedFolderState,
  resolveOsOpenedFolders
} from './os-opened-folders'

describe('os-opened-folders argv normalization and directory resolution (W0-09)', () => {
  const tempDirs: string[] = []

  afterEach(() => {
    while (tempDirs.length > 0) {
      rmSync(tempDirs.pop()!, { recursive: true, force: true })
    }
  })

  it('normalizes Windows drive roots, escaped quote artifacts, trailing \\., spaces, UNC paths, and file URLs', () => {
    // Safe Explorer "%V\." / "%1\." expansion on drive roots and spaced folders.
    expect(normalizeOsOpenedFolderArgument('D:\\\\.', 'win32')).toBe('D:\\')
    expect(normalizeOsOpenedFolderArgument('D:\\.', 'win32')).toBe('D:\\')
    expect(normalizeOsOpenedFolderArgument('D:\\', 'win32')).toBe('D:\\')
    expect(normalizeOsOpenedFolderArgument('C:\\Users\\Alice Smith\\My Projects\\.', 'win32')).toBe(
      'C:\\Users\\Alice Smith\\My Projects'
    )
    expect(normalizeOsOpenedFolderArgument('C:\\Users\\Alice Smith\\My Projects\\', 'win32')).toBe(
      'C:\\Users\\Alice Smith\\My Projects'
    )

    // Legacy Explorer "%V" quote-escape bug on drive root `D:\` -> `D:"` or `D:" --flag`.
    expect(normalizeOsOpenedFolderArgument('D:"', 'win32')).toBe('D:\\')
    expect(normalizeOsOpenedFolderArgument('D:\\"', 'win32')).toBe('D:\\')
    expect(normalizeOsOpenedFolderArgument('D:" --allow-file-access-from-files', 'win32')).toBe(
      'D:\\'
    )
    expect(normalizeOsOpenedFolderArgument('C:\\Users\\My Folder"', 'win32')).toBe(
      'C:\\Users\\My Folder'
    )

    // Windows UNC roots & subdirs.
    expect(normalizeOsOpenedFolderArgument('\\\\server\\share\\.', 'win32')).toBe(
      '\\\\server\\share\\'
    )
    expect(normalizeOsOpenedFolderArgument('\\\\server\\share\\Team Docs\\.', 'win32')).toBe(
      '\\\\server\\share\\Team Docs'
    )

    // file:// URLs and POSIX paths.
    expect(normalizeOsOpenedFolderArgument('file:///C:/Users/Alice%20Smith/Repo', 'win32')).toBe(
      'C:\\Users\\Alice Smith\\Repo'
    )
    expect(normalizeOsOpenedFolderArgument('file:///D:/', 'win32')).toBe('D:\\')
    expect(normalizeOsOpenedFolderArgument('/Users/alice/my project/', 'darwin')).toBe(
      '/Users/alice/my project'
    )
    expect(normalizeOsOpenedFolderArgument('/', 'linux')).toBe('/')

    // Reject flags, URL schemes, empty strings, and relative paths.
    expect(normalizeOsOpenedFolderArgument('', 'win32')).toBeNull()
    expect(normalizeOsOpenedFolderArgument('--user-data-dir=C:\\tmp', 'win32')).toBeNull()
    expect(normalizeOsOpenedFolderArgument('orca://bot/123', 'win32')).toBeNull()
    expect(normalizeOsOpenedFolderArgument('pelago://open', 'win32')).toBeNull()
    expect(normalizeOsOpenedFolderArgument('relative\\folder', 'win32')).toBeNull()
  })

  it('filters out executable path, flags, and duplicate case-insensitive Windows candidates', () => {
    const argv = [
      'C:\\Users\\Alice\\AppData\\Local\\Programs\\Pelago\\Orca.exe',
      '--original-process-start-time=12345',
      'C:\\Users\\Alice\\My Workspace\\.',
      'c:\\users\\alice\\my workspace\\',
      'D:"',
      'd:\\.',
      'orca://open-settings'
    ]
    expect(
      folderPathCandidatesFromArguments(argv, {
        platform: 'win32',
        skipExecutablePath: 'C:\\Users\\Alice\\AppData\\Local\\Programs\\Pelago\\Orca.exe'
      })
    ).toEqual(['C:\\Users\\Alice\\My Workspace', 'D:\\'])
  })

  it('resolves only existing directories via async stat and drops files, missing paths, and ignored app paths', async () => {
    const root = mkdtempSync(join(tmpdir(), 'pelago-os-open-folders-'))
    tempDirs.push(root)
    const workspaceWithSpaces = join(root, 'My Pelago Project')
    const devAppDir = join(root, 'dev-app-root')
    const markdownFile = join(root, 'README.md')
    const missingDir = join(root, 'does-not-exist')
    mkdirSync(workspaceWithSpaces, { recursive: true })
    mkdirSync(devAppDir, { recursive: true })
    writeFileSync(markdownFile, '# hello')

    const resolved = await resolveOsOpenedFolders(
      [
        process.execPath,
        `${workspaceWithSpaces}${process.platform === 'win32' ? '\\.' : '/'}`,
        markdownFile,
        missingDir,
        devAppDir
      ],
      {
        skipExecutablePath: process.execPath,
        ignoredPaths: [devAppDir]
      }
    )

    expect(resolved).toEqual([workspaceWithSpaces])
  })

  it('buffers, consumes, and restores pending OS folder opens safely', () => {
    const state = new OsOpenedFolderState()
    let published = 0
    expect(
      state.capture(['C:\\Projects\\Alpha\\.', 'D:"'], () => {
        published += 1
      }, { platform: 'win32' })
    ).toBe(true)
    expect(published).toBe(1)

    const consumed = state.consume()
    expect(consumed).toEqual(['C:\\Projects\\Alpha', 'D:\\'])
    expect(state.consume()).toEqual([])

    state.restore(consumed)
    expect(state.consume()).toEqual(['C:\\Projects\\Alpha', 'D:\\'])
  })
})
