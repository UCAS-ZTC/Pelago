// Adversarial regression tests for W2-01 OS file drag-out root confinement, UNC/device rejection, and symlink guards.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  ipcMain: {
    on: vi.fn(),
    removeAllListeners: vi.fn()
  },
  nativeImage: {
    createFromDataURL: vi.fn(() => ({}))
  }
}))

import { resolveDraggableLocalFile } from './os-file-drag-out'

describe('resolveDraggableLocalFile adversarial security fence (W2-01 P0)', () => {
  let tempRoot: string
  let workspaceDir: string
  let outsideDir: string
  let validFile: string
  let outsideFile: string

  beforeEach(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'pelago-drag-out-'))
    workspaceDir = path.join(tempRoot, 'workspace')
    outsideDir = path.join(tempRoot, 'outside')
    fs.mkdirSync(workspaceDir, { recursive: true })
    fs.mkdirSync(outsideDir, { recursive: true })
    validFile = path.join(workspaceDir, 'report.pdf')
    outsideFile = path.join(outsideDir, 'secret.txt')
    fs.writeFileSync(validFile, 'safe-deliverable', 'utf8')
    fs.writeFileSync(outsideFile, 'host-secret', 'utf8')
  })

  afterEach(() => {
    vi.restoreAllMocks()
    fs.rmSync(tempRoot, { recursive: true, force: true })
  })

  it('rejects /etc/passwd and any file outside authorized roots', () => {
    expect(resolveDraggableLocalFile('/etc/passwd', [workspaceDir])).toBeNull()
    expect(resolveDraggableLocalFile(outsideFile, [workspaceDir])).toBeNull()
    expect(resolveDraggableLocalFile(validFile, [])).toBeNull()
  })

  it('rejects Windows UNC paths and device paths BEFORE any filesystem syscall (prevents NTLMv2 SMB leak)', () => {
    const lstatSpy = vi.spyOn(fs, 'lstatSync')
    const statSpy = vi.spyOn(fs, 'statSync')
    const realpathSpy = vi.spyOn(fs, 'realpathSync')

    const adversarialPaths = [
      '\\\\attacker\\share\\x',
      '//attacker/share/x',
      '\\\\192.168.1.10\\c$\\Windows\\win.ini',
      '\\\\?\\C:\\Windows\\System32\\cmd.exe',
      '\\\\.\\PhysicalDrive0',
      '//?/C:/Windows/System32/cmd.exe',
      '//./COM1'
    ]
    for (const candidate of adversarialPaths) {
      expect(resolveDraggableLocalFile(candidate, [workspaceDir])).toBeNull()
    }

    expect(lstatSpy).not.toHaveBeenCalled()
    expect(statSpy).not.toHaveBeenCalled()
    expect(realpathSpy).not.toHaveBeenCalled()
  })

  it('rejects symlinks pointing outside OR inside authorized roots and symlinked directory escapes', () => {
    const symlinkOutside = path.join(workspaceDir, 'escape-link.txt')
    const symlinkInside = path.join(workspaceDir, 'internal-link.txt')
    const symlinkDir = path.join(workspaceDir, 'linked-dir')

    let symlinksSupported = true
    try {
      fs.symlinkSync(outsideFile, symlinkOutside)
      fs.symlinkSync(validFile, symlinkInside)
      fs.symlinkSync(outsideDir, symlinkDir, process.platform === 'win32' ? 'junction' : 'dir')
    } catch {
      symlinksSupported = false
    }

    if (symlinksSupported) {
      expect(resolveDraggableLocalFile(symlinkOutside, [workspaceDir])).toBeNull()
      expect(resolveDraggableLocalFile(symlinkInside, [workspaceDir])).toBeNull()
      expect(resolveDraggableLocalFile(path.join(symlinkDir, 'secret.txt'), [workspaceDir])).toBeNull()
    } else {
      // Fallback symlink simulation when Windows lacks Developer Mode symlink privilege.
      const fakeLinkPath = path.join(workspaceDir, 'simulated-link.txt')
      vi.spyOn(fs, 'lstatSync').mockReturnValue({
        isSymbolicLink: () => true,
        isFile: () => false
      } as fs.Stats)
      expect(resolveDraggableLocalFile(fakeLinkPath, [workspaceDir])).toBeNull()
    }
  })

  it('allows regular files strictly inside authorized workspace/deliverable/temp roots', () => {
    const resolved = resolveDraggableLocalFile(validFile, [workspaceDir])
    expect(resolved).toBe(fs.realpathSync(validFile))
  })
})
