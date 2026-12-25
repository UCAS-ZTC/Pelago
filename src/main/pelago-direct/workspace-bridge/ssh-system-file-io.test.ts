// [R2-03] Adversarial shell-injection & parent-directory symlink confinement tests for system-ssh file I/O scripts.
import { execFileSync, spawnSync } from 'node:child_process'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import { PathSandboxError } from '../pelago-direct-path-primitives'
import {
  buildNodeDirContainmentScript,
  buildPosixDirContainmentScript,
  buildSystemSshDirContainmentCommand
} from './ssh-system-dir-containment'
import {
  buildSystemSshDeleteCommand,
  buildSystemSshReadCommand,
  buildSystemSshWriteCommand
} from './ssh-system-file-io'
import {
  buildNodeDeleteScript,
  buildNodeReadScript,
  buildNodeWriteScript,
  buildPosixDeleteScript,
  buildPosixReadScript,
  buildPosixWriteScript
} from './ssh-system-file-io-scripts'

const tempDirs: string[] = []
function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

function findPosixSh(): { shPath: string; posixBinDir: string } | null {
  if (process.platform !== 'win32') {
    return existsSync('/bin/sh') ? { shPath: '/bin/sh', posixBinDir: '/usr/bin:/bin' } : null
  }
  for (const candidate of [
    'C:\\Program Files\\Git\\usr\\bin\\sh.exe',
    'C:\\Program Files\\Git\\bin\\sh.exe'
  ]) {
    if (existsSync(candidate)) {
      const usrBin = 'C:\\Program Files\\Git\\usr\\bin'
      return {
        shPath: candidate,
        posixBinDir: existsSync(usrBin) ? usrBin : 'C:\\Program Files\\Git\\bin'
      }
    }
  }
  return null
}

function toPosixPath(fsPath: string): string {
  if (process.platform !== 'win32') {
    return fsPath
  }
  const normalized = fsPath.replace(/\\/g, '/')
  const m = /^([A-Za-z]):\/(.*)$/.exec(normalized)
  return m ? `/${m[1]!.toLowerCase()}/${m[2]}` : normalized
}

describe('[R2-03] system-ssh file I/O command injection elimination & symlink confinement', () => {
  it('never interpolates raw user paths into shell command bodies and rejects control chars/traversal', () => {
    const payload = `a" ]; then :; fi; fi; touch /tmp/pwned; echo "$(id)\`uname\``
    const qPayload = quotePosixShell(payload)
    const root = '/srv/app'
    const qRoot = quotePosixShell(root)

    for (const cmd of [
      buildSystemSshReadCommand(root, payload, 0, 1024, 4096),
      buildSystemSshWriteCommand(root, payload),
      buildSystemSshDeleteCommand(root, payload)
    ]) {
      // Every occurrence of the payload inside the built command MUST be wrapped in exact single-quote POSIX quoting
      const withoutQuoted = cmd.split(qPayload).join('<SAFE_ARG>')
      expect(withoutQuoted).not.toContain('touch /tmp/pwned')
      expect(withoutQuoted).not.toContain('$(id)')
      expect(withoutQuoted).not.toContain('`uname`')
      expect(cmd).toContain(qRoot)
      expect(cmd).toContain(qPayload)
    }

    // Control characters, traversal, absolute paths, and invalid integers fail closed
    for (const badRel of ['', '.', '..', '../etc/passwd', 'a/../b', '/etc/passwd', 'a/', 'a\nb', 'a\rb', 'a\0b']) {
      expect(() => buildSystemSshReadCommand(root, badRel, 0, 100, 1000), badRel).toThrow(PathSandboxError)
      expect(() => buildSystemSshWriteCommand(root, badRel), badRel).toThrow(PathSandboxError)
      expect(() => buildSystemSshDeleteCommand(root, badRel), badRel).toThrow(PathSandboxError)
    }
    expect(() => buildSystemSshReadCommand('relative/root', 'a.txt', 0, 100, 1000)).toThrow(PathSandboxError)
    expect(() => buildSystemSshReadCommand('/srv/\napp', 'a.txt', 0, 100, 1000)).toThrow(PathSandboxError)
    expect(() => buildSystemSshReadCommand(root, 'a.txt', -1, 100, 1000)).toThrow(PathSandboxError)
    expect(() => buildSystemSshReadCommand(root, 'a.txt', 0, Number.NaN, 1000)).toThrow(PathSandboxError)
  })

  it('executes real POSIX sh fallback (without python3/node) safely on adversarial filenames without command execution', () => {
    const posix = findPosixSh()
    if (!posix) {
      return
    }
    const ws = makeTempDir('pelago-r2-03-sh-')
    const markerDir = makeTempDir('pelago-r2-03-marker-')
    const markerFile = toPosixPath(join(markerDir, 'PWNED'))
    const wsPosix = toPosixPath(ws)

    // Use PATH containing only POSIX coreutils (no python3, no node) to exercise the pure POSIX sh branch
    const env = {
      ...process.env,
      PATH: posix.posixBinDir
    }

    // Adversarial filenames safe for host filesystem creation (NTFS forbids `"`/`*` on Windows, POSIX allows all)
    const adversarialNames =
      process.platform === 'win32'
        ? [
            `$(touch ${markerFile.replace(/\//g, '_')}).txt`,
            `sub/a' ; touch pwned ; '.txt`,
            `sub/$HOME/normal.txt`,
            `-leading-dash.txt`
          ]
        : [
            `a" ]; then :; fi; fi; touch ${markerFile}; echo "x`,
            `$(touch ${markerFile}).txt`,
            `\`touch ${markerFile}\`.txt`,
            `sub/a' ; touch ${markerFile} ; '.txt`,
            `sub/$HOME/star*.txt`,
            `-leading-dash.txt`
          ]

    for (const rel of adversarialNames) {
      const content = `payload for ${rel}\nline2`
      const b64 = Buffer.from(content, 'utf8').toString('base64')

      // 1. Write via pure POSIX sh script
      const writeRes = spawnSync(
        posix.shPath,
        ['-c', buildPosixWriteScript(), '_', wsPosix, rel],
        { input: b64, encoding: 'utf8', env }
      )
      expect(writeRes.status, `write ${rel}: ${writeRes.stderr}`).toBe(0)
      expect(writeRes.stdout.trim()).toBe('CREATED')
      expect(existsSync(join(markerDir, 'PWNED'))).toBe(false)

      // 2. Read back via pure POSIX sh script
      const readRes = spawnSync(
        posix.shPath,
        ['-c', buildPosixReadScript(), '_', wsPosix, rel, '0', '4096', '65536'],
        { encoding: 'utf8', env }
      )
      expect(readRes.status, `read ${rel}: ${readRes.stderr}`).toBe(0)
      const [hdr, outB64] = readRes.stdout.split('\n')
      expect(hdr).toBe(`SIZE:${Buffer.byteLength(content, 'utf8')}`)
      expect(Buffer.from((outB64 ?? '').trim(), 'base64').toString('utf8')).toBe(content)

      // 3. Delete via pure POSIX sh script
      const delRes = spawnSync(
        posix.shPath,
        ['-c', buildPosixDeleteScript(), '_', wsPosix, rel],
        { encoding: 'utf8', env }
      )
      expect(delRes.status, `delete ${rel}: ${delRes.stderr}`).toBe(0)
      expect(existsSync(join(markerDir, 'PWNED'))).toBe(false)
    }

    // Even when a filename with `"; touch ...` is passed directly to POSIX read/write/delete on Windows,
    // no injected command may execute even if the OS rejects the filename character
    const rawInjectionName = `a" ]; then :; fi; fi; touch ${markerFile}; echo "x`
    spawnSync(posix.shPath, ['-c', buildPosixReadScript(), '_', wsPosix, rawInjectionName, '0', '100', '1000'], {
      encoding: 'utf8',
      env
    })
    spawnSync(posix.shPath, ['-c', buildPosixWriteScript(), '_', wsPosix, rawInjectionName], {
      input: Buffer.from('hi').toString('base64'),
      encoding: 'utf8',
      env
    })
    spawnSync(posix.shPath, ['-c', buildPosixDeleteScript(), '_', wsPosix, rawInjectionName], {
      encoding: 'utf8',
      env
    })
    expect(existsSync(join(markerDir, 'PWNED'))).toBe(false)
  })

  it('blocks parent-directory symlink escapes in POSIX sh and Node read/write/delete scripts', () => {
    const ws = makeTempDir('pelago-r2-03-sym-ws-')
    const outside = makeTempDir('pelago-r2-03-sym-out-')
    const victimPath = join(outside, 'victim.txt')
    writeFileSync(victimPath, 'outside-secret', 'utf8')

    const escapeLink = join(ws, 'escape')
    let symlinkCreated = false
    try {
      symlinkSync(outside, escapeLink, process.platform === 'win32' ? 'junction' : 'dir')
      symlinkCreated = lstatSync(escapeLink).isSymbolicLink()
    } catch {
      symlinkCreated = false
    }
    if (!symlinkCreated) {
      return
    }

    // 1. Node scripts reject parent symlink escape for read, write, and delete with exit code 41
    const nodeRead = spawnSync(
      process.execPath,
      ['-e', buildNodeReadScript(), ws, 'escape/victim.txt', '0', '1024', '4096'],
      { encoding: 'utf8' }
    )
    expect(nodeRead.status).toBe(41)
    expect(nodeRead.stderr).toContain('PELAGO_ERR_SYMLINK')

    const nodeWrite = spawnSync(
      process.execPath,
      ['-e', buildNodeWriteScript(), ws, 'escape/injected.txt'],
      { input: Buffer.from('pwned').toString('base64'), encoding: 'utf8' }
    )
    expect(nodeWrite.status).toBe(41)
    expect(nodeWrite.stderr).toContain('PELAGO_ERR_SYMLINK')
    expect(existsSync(join(outside, 'injected.txt'))).toBe(false)

    const nodeDel = spawnSync(
      process.execPath,
      ['-e', buildNodeDeleteScript(), ws, 'escape/victim.txt'],
      { encoding: 'utf8' }
    )
    expect(nodeDel.status).toBe(41)
    expect(nodeDel.stderr).toContain('PELAGO_ERR_SYMLINK')
    expect(readFileSync(victimPath, 'utf8')).toBe('outside-secret')

    // 2. Node scripts also reject `..` traversal with exit code 43
    const nodeTraversal = spawnSync(
      process.execPath,
      ['-e', buildNodeDeleteScript(), ws, 'sub/../victim.txt'],
      { encoding: 'utf8' }
    )
    expect(nodeTraversal.status).toBe(43)
    expect(nodeTraversal.stderr).toContain('PELAGO_ERR_ESCAPE')

    // 3. Real POSIX sh scripts reject parent symlink escape for read, write, and delete with exit code 41
    const posix = findPosixSh()
    if (!posix) {
      return
    }
    const wsPosix = toPosixPath(ws)
    const env = { ...process.env, PATH: posix.posixBinDir }
    // Verify Git Bash sh recognizes this symlink/junction via `[ -L ]`
    let shSeesLink = false
    try {
      execFileSync(posix.shPath, ['-c', '[ -L "$1" ]', '_', `${wsPosix}/escape`], { env })
      shSeesLink = true
    } catch {
      shSeesLink = false
    }
    if (!shSeesLink) {
      return
    }

    const shRead = spawnSync(
      posix.shPath,
      ['-c', buildPosixReadScript(), '_', wsPosix, 'escape/victim.txt', '0', '1024', '4096'],
      { encoding: 'utf8', env }
    )
    expect(shRead.status).toBe(41)
    expect(shRead.stderr).toContain('PELAGO_ERR_SYMLINK')

    const shWrite = spawnSync(
      posix.shPath,
      ['-c', buildPosixWriteScript(), '_', wsPosix, 'escape/injected.txt'],
      { input: Buffer.from('pwned').toString('base64'), encoding: 'utf8', env }
    )
    expect(shWrite.status).toBe(41)
    expect(shWrite.stderr).toContain('PELAGO_ERR_SYMLINK')
    expect(existsSync(join(outside, 'injected.txt'))).toBe(false)

    const shDel = spawnSync(
      posix.shPath,
      ['-c', buildPosixDeleteScript(), '_', wsPosix, 'escape/victim.txt'],
      { encoding: 'utf8', env }
    )
    expect(shDel.status).toBe(41)
    expect(shDel.stderr).toContain('PELAGO_ERR_SYMLINK')
    expect(readFileSync(victimPath, 'utf8')).toBe('outside-secret')
  })

  it('[R3-02] verifies directory containment scripts reject outside symlinks, intra-workspace .git symlinks, files, and traversal across Node & POSIX sh', () => {
    const ws = makeTempDir('pelago-r3-02-dir-ws-')
    const outside = makeTempDir('pelago-r3-02-dir-out-')
    const subDir = join(ws, 'src', 'nested')
    mkdirSync(subDir, { recursive: true })
    mkdirSync(join(ws, '.git'), { recursive: true })
    writeFileSync(join(ws, 'plain.txt'), 'hi', 'utf8')

    // Command builder never interpolates payloads outside single quotes and rejects traversal
    const payload = `sub"; touch /tmp/pwned; echo "$(id)`
    const built = buildSystemSshDirContainmentCommand('/srv/app', payload)
    expect(built.split(quotePosixShell(payload)).join('<SAFE>')).not.toContain('touch /tmp/pwned')
    expect(() => buildSystemSshDirContainmentCommand('/srv/app', '../etc')).toThrow(PathSandboxError)

    // Legitimate directory passes Node check
    const okNode = spawnSync(
      process.execPath,
      ['-e', buildNodeDirContainmentScript(), ws, 'src/nested'],
      { encoding: 'utf8' }
    )
    expect(okNode.status).toBe(0)

    // Regular file is rejected as NOT_DIR (exit 42)
    const fileNode = spawnSync(
      process.execPath,
      ['-e', buildNodeDirContainmentScript(), ws, 'plain.txt'],
      { encoding: 'utf8' }
    )
    expect(fileNode.status).toBe(42)
    expect(fileNode.stderr).toContain('PELAGO_ERR_NOT_DIR')

    // Missing directory rejected as NOT_FOUND (exit 44)
    const missingNode = spawnSync(
      process.execPath,
      ['-e', buildNodeDirContainmentScript(), ws, 'does-not-exist'],
      { encoding: 'utf8' }
    )
    expect(missingNode.status).toBe(44)
    expect(missingNode.stderr).toContain('PELAGO_ERR_NOT_FOUND')

    // Symlink tests (both outside escape AND intra-workspace .git alias)
    const escapeLink = join(ws, 'escape')
    const gitLink = join(ws, 'git-alias')
    let symlinkOk = false
    try {
      symlinkSync(outside, escapeLink, process.platform === 'win32' ? 'junction' : 'dir')
      symlinkSync(join(ws, '.git'), gitLink, process.platform === 'win32' ? 'junction' : 'dir')
      symlinkOk = lstatSync(escapeLink).isSymbolicLink() && lstatSync(gitLink).isSymbolicLink()
    } catch {
      symlinkOk = false
    }
    if (!symlinkOk) {
      return
    }

    for (const rel of ['escape', 'git-alias']) {
      const nodeRes = spawnSync(
        process.execPath,
        ['-e', buildNodeDirContainmentScript(), ws, rel],
        { encoding: 'utf8' }
      )
      expect(nodeRes.status, `node ${rel}`).toBe(41)
      expect(nodeRes.stderr).toContain('PELAGO_ERR_SYMLINK')
    }

    const posix = findPosixSh()
    if (!posix) {
      return
    }
    const wsPosix = toPosixPath(ws)
    const env = { ...process.env, PATH: posix.posixBinDir }
    const shOk = spawnSync(
      posix.shPath,
      ['-c', buildPosixDirContainmentScript(), '_', wsPosix, 'src/nested'],
      { encoding: 'utf8', env }
    )
    expect(shOk.status).toBe(0)

    let shSeesLink = false
    try {
      execFileSync(posix.shPath, ['-c', '[ -L "$1" ]', '_', `${wsPosix}/escape`], { env })
      shSeesLink = true
    } catch {
      shSeesLink = false
    }
    if (!shSeesLink) {
      return
    }
    for (const rel of ['escape', 'git-alias']) {
      const shRes = spawnSync(
        posix.shPath,
        ['-c', buildPosixDirContainmentScript(), '_', wsPosix, rel],
        { encoding: 'utf8', env }
      )
      expect(shRes.status, `sh ${rel}`).toBe(41)
      expect(shRes.stderr).toContain('PELAGO_ERR_SYMLINK')
    }
  })
})
