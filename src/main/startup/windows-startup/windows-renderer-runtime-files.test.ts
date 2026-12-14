import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

const { electronApp, handleMainProcessPreflightFailure } = vi.hoisted(() => ({
  electronApp: { isPackaged: true },
  handleMainProcessPreflightFailure: vi.fn()
}))

vi.mock('electron', () => ({ app: electronApp }))
vi.mock('../main-process-preflight-failure', () => ({
  handleMainProcessPreflightFailure
}))

import {
  ensureWindowsRendererRuntimeFiles,
  findUnusableRendererRuntimeFile
} from './windows-renderer-runtime-files'

const tempRoots: string[] = []

describe('windows-renderer-runtime-files', () => {
  afterEach(() => {
    for (const root of tempRoots.splice(0)) {
      rmSync(root, { recursive: true, force: true })
    }
    vi.restoreAllMocks()
    handleMainProcessPreflightFailure.mockReset()
    electronApp.isPackaged = true
  })

  it('detects missing or empty ffmpeg.dll and accepts non-empty ffmpeg.dll', () => {
    const root = mkdtempSync(join(tmpdir(), 'pelago-runtime-files-'))
    tempRoots.push(root)
    const exePath = join(root, 'Orca.exe')

    expect(findUnusableRendererRuntimeFile(exePath)).toBe('ffmpeg.dll')

    writeFileSync(join(root, 'ffmpeg.dll'), '')
    expect(findUnusableRendererRuntimeFile(exePath)).toBe('ffmpeg.dll')

    writeFileSync(join(root, 'ffmpeg.dll'), 'binary-payload')
    expect(findUnusableRendererRuntimeFile(exePath)).toBeNull()
  })

  it('reports Pelago-branded guidance when packaged Windows launch misses ffmpeg.dll', () => {
    const root = mkdtempSync(join(tmpdir(), 'pelago-runtime-files-'))
    tempRoots.push(root)
    vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')
    vi.spyOn(process, 'execPath', 'get').mockReturnValue(join(root, 'Orca.exe'))
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    expect(ensureWindowsRendererRuntimeFiles(false)).toBe(false)
    expect(handleMainProcessPreflightFailure).toHaveBeenCalledTimes(1)
    const reportedError = handleMainProcessPreflightFailure.mock.calls[0]?.[0]
    expect(reportedError).toBeInstanceOf(Error)
    expect((reportedError as Error).message).toContain("Pelago's installation is incomplete")
    expect((reportedError as Error).message).toContain('open Pelago again')
    expect((reportedError as Error).message).toContain('reinstall Pelago')
    expect((reportedError as Error).message).not.toContain('Orca')
    expect(errorSpy).toHaveBeenCalled()

    // Serve mode and unpackaged launches bypass the modal check.
    expect(ensureWindowsRendererRuntimeFiles(true)).toBe(true)
    electronApp.isPackaged = false
    expect(ensureWindowsRendererRuntimeFiles(false)).toBe(true)
  })
})
