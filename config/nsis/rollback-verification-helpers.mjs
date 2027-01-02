// Shared helpers for config/nsis/run-rollback-verification.mjs (NSIS toolset resolution,
// strict -WX compilation, isolated HKCU test registry helpers, hashing, and Windows lock helper).

import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, relative, resolve } from 'node:path'

const require = createRequire(import.meta.url)
const repoRoot = resolve(import.meta.dirname, '../..')
export const HARNESS_NSI = resolve(import.meta.dirname, 'pelago-installer-test-harness.nsi')
export const TEST_REG_ROOT = 'HKCU\\Software\\PelagoRollbackTestHarness'
export const TEST_INSTALL_KEY = `${TEST_REG_ROOT}\\Install`
export const TEST_UNINSTALL_KEY = `${TEST_REG_ROOT}\\Uninstall`

/** A Pelago up to 0.2.24, or an original Orca: both registered here. */
export const TEST_FORMER_INSTALL_KEY = `${TEST_REG_ROOT}\\FormerInstall`
export const TEST_FORMER_UNINSTALL_KEY = `${TEST_REG_ROOT}\\FormerUninstall`

export const V1_FIXTURE_FILES = {
  'Pelago.exe': 'PELAGO_V1_ELECTRON_EXECUTABLE_BYTES_0131',
  'ffmpeg.dll': 'PELAGO_V1_FFMPEG_DLL_BYTES',
  'icudtl.dat': 'PELAGO_V1_ICU_DATA_BYTES',
  'resources.pak': 'PELAGO_V1_CHROMIUM_RESOURCES_PAK',
  'Uninstall Pelago.exe': 'PELAGO_V1_UNINSTALLER_STUB',
  'locales/en-US.pak': 'PELAGO_V1_LOCALE_EN_US',
  'locales/zh-CN.pak': 'PELAGO_V1_LOCALE_ZH_CN',
  'resources/app.asar': 'PELAGO_V1_APP_ASAR_BYTES',
  'resources/app.asar.unpacked/out/cli/index.js': "console.log('pelago-v1-cli');\n",
  'resources/app.asar.unpacked/out/package.json': '{"name":"orca","version":"0.1.31"}\n',
  'resources/bin/pelago.exe': 'PELAGO_V1_CLI_BIN_PELAGO',
  'resources/bin/orca.exe': 'PELAGO_V1_CLI_BIN_ORCA',
  'resources/bin/pelago.cmd': '@echo off\r\necho v1\r\n'
}

export function assert(condition, message) {
  if (!condition) {
    throw new Error(`[pelago-installer-verify] ASSERTION FAILED: ${message}`)
  }
}

export async function resolveNsisToolset() {
  const candidates = []
  if (process.env.ELECTRON_BUILDER_NSIS_DIR) {
    candidates.push(join(process.env.ELECTRON_BUILDER_NSIS_DIR, 'Bin', 'makensis.exe'))
    candidates.push(join(process.env.ELECTRON_BUILDER_NSIS_DIR, 'makensis.exe'))
  }
  const cacheRoot = join(process.env.LOCALAPPDATA || '', 'electron-builder', 'Cache')
  if (existsSync(cacheRoot)) {
    for (const entry of readdirSync(cacheRoot)) {
      if (entry.startsWith('nsis-')) {
        const entryDir = join(cacheRoot, entry)
        const directBin = join(entryDir, 'Bin', 'makensis.exe')
        if (existsSync(directBin)) {
          candidates.push(directBin)
        }
        try {
          for (const sub of readdirSync(entryDir)) {
            const nestedBin = join(entryDir, sub, 'Bin', 'makensis.exe')
            if (existsSync(nestedBin)) {
              candidates.push(nestedBin)
            }
          }
        } catch {
          // Ignore unreadable cache subdirectories.
        }
      }
    }
  }

  let makensisPath = candidates.find((p) => existsSync(p)) || null
  let nsisEnv = {}
  let pluginsUnicodeDir = null

  const appBuilderWindowsToolsets = resolve(
    repoRoot,
    'node_modules/app-builder-lib/out/toolsets/windows.js'
  )
  if (existsSync(appBuilderWindowsToolsets)) {
    const toolsets = require(appBuilderWindowsToolsets)
    if (!makensisPath) {
      const resolved = await toolsets.getMakeNsisPath()
      makensisPath = resolved.path
      nsisEnv = resolved.env ?? {}
    } else {
      nsisEnv = { NSISDIR: dirname(dirname(makensisPath)) }
    }
    const pluginsRoot = await toolsets.getNsisPluginsPath()
    const unicodeCandidate = join(pluginsRoot, 'x86-unicode')
    if (existsSync(unicodeCandidate)) {
      pluginsUnicodeDir = unicodeCandidate
    }
  }

  if (!makensisPath) {
    for (const fallback of [
      'C:\\Program Files (x86)\\NSIS\\makensis.exe',
      'C:\\Program Files\\NSIS\\makensis.exe'
    ]) {
      if (existsSync(fallback)) {
        makensisPath = fallback
        break
      }
    }
  }

  assert(
    makensisPath && existsSync(makensisPath),
    'makensis.exe not found (install NSIS or allow app-builder-lib to resolve nsis-3.0.4.1)'
  )
  return { makensisPath, nsisEnv, pluginsUnicodeDir }
}

export function compileHarness(
  { makensisPath, nsisEnv, pluginsUnicodeDir },
  outExe,
  extraArgs = []
) {
  const args = ['-WX', '-INPUTCHARSET', 'UTF8']
  if (pluginsUnicodeDir) {
    args.push(`-X!addplugindir /x86-unicode "${pluginsUnicodeDir}"`)
  }
  args.push(`-DHARNESS_OUT_FILE=${outExe}`, ...extraArgs, HARNESS_NSI)

  const res = spawnSync(makensisPath, args, {
    cwd: repoRoot,
    env: { ...process.env, ...nsisEnv },
    encoding: 'utf8',
    timeout: 120_000
  })
  if (res.status !== 0) {
    throw new Error(
      `makensis failed (exit=${res.status}) for ${outExe}\n--- STDOUT ---\n${res.stdout}\n--- STDERR ---\n${res.stderr}`
    )
  }
  assert(existsSync(outExe), `Compiled executable missing: ${outExe}`)
}

export function cleanTestRegistry() {
  spawnSync('reg.exe', ['delete', TEST_REG_ROOT, '/f'], { stdio: 'ignore' })
}

function add(key, name, value) {
  execFileSync('reg.exe', ['add', key, '/v', name, '/t', 'REG_SZ', '/d', value, '/f'], {
    stdio: 'ignore'
  })
}

/** Registers `instDir` the way electron-builder did for com.stablyai.orca. */
export function seedFormerRegistry(instDir, { name = 'Pelago' } = {}) {
  cleanTestRegistry()
  add(TEST_FORMER_INSTALL_KEY, 'InstallLocation', instDir)
  add(TEST_FORMER_INSTALL_KEY, 'KeepShortcuts', 'true')
  add(TEST_FORMER_INSTALL_KEY, 'ShortcutName', name)
  add(TEST_FORMER_UNINSTALL_KEY, 'DisplayName', name)
  add(TEST_FORMER_UNINSTALL_KEY, 'DisplayVersion', '0.2.24')
}

export function seedV1Registry(instDir) {
  cleanTestRegistry()
  add(TEST_INSTALL_KEY, 'InstallLocation', instDir)
  add(TEST_INSTALL_KEY, 'KeepShortcuts', 'true')
  add(TEST_INSTALL_KEY, 'ShortcutName', 'Pelago')
  add(TEST_UNINSTALL_KEY, 'DisplayName', 'Pelago')
  add(TEST_UNINSTALL_KEY, 'DisplayVersion', '0.1.31')
  add(
    TEST_UNINSTALL_KEY,
    'UninstallString',
    `"${join(instDir, 'Uninstall Pelago.exe')}" /currentuser`
  )
  add(
    TEST_UNINSTALL_KEY,
    'QuietUninstallString',
    `"${join(instDir, 'Uninstall Pelago.exe')}" /currentuser /S`
  )
  add(TEST_UNINSTALL_KEY, 'Publisher', 'Pelago Contributors')
}

export function readRegValue(key, name) {
  const res = spawnSync('reg.exe', ['query', key, '/v', name], { encoding: 'utf8' })
  if (res.status !== 0) {
    return null
  }
  const match = res.stdout.match(new RegExp(`${name}\\s+REG_SZ\\s+(.+)`))
  return match ? match[1].trim() : null
}

export function writeFileTree(rootDir, files) {
  mkdirSync(rootDir, { recursive: true })
  for (const [relPath, content] of Object.entries(files)) {
    const absPath = join(rootDir, relPath)
    mkdirSync(dirname(absPath), { recursive: true })
    writeFileSync(absPath, content, 'utf8')
  }
}

export function hashDirectory(rootDir) {
  const map = new Map()
  const walk = (dir) => {
    for (const entry of readdirSync(dir)) {
      const full = join(dir, entry)
      const rel = relative(rootDir, full).replaceAll('\\', '/')
      const st = statSync(full)
      if (st.isDirectory()) {
        walk(full)
      } else {
        const digest = createHash('sha256').update(readFileSync(full)).digest('hex')
        map.set(rel, digest)
      }
    }
  }
  if (existsSync(rootDir)) {
    walk(rootDir)
  }
  return map
}

export function runInstaller(exePath, { instDir, extraArgs = [], env = {} }) {
  // NSIS requires /D= to be the final unquoted parameter on the command line (even with spaces).
  const rawArgs = ['/S', ...extraArgs, `/D=${instDir}`]
  const res = spawnSync(exePath, rawArgs, {
    env: { ...process.env, ...env },
    encoding: 'utf8',
    timeout: 60_000,
    windowsVerbatimArguments: true
  })
  if (res.error) {
    throw res.error
  }
  return res.status ?? -1
}

export function assertMatchesV1(instDir, expectedHashes, label) {
  const actual = hashDirectory(instDir)
  for (const [rel, expectedHash] of expectedHashes.entries()) {
    assert(actual.has(rel), `${label}: missing restored v1 file ${rel}`)
    assert(
      actual.get(rel) === expectedHash,
      `${label}: SHA-256 mismatch on restored v1 file ${rel}`
    )
  }
  assert(
    !existsSync(join(instDir, 'v2-partial-artifact.dll')),
    `${label}: partial corrupt v2 file was not cleaned up`
  )
  assert(
    !existsSync(join(instDir, '.pelago-backup-ready')),
    `${label}: internal backup marker leaked into $INSTDIR`
  )
  assert(
    !existsSync(join(instDir, '.pelago-backup-source')),
    `${label}: internal backup source marker leaked into $INSTDIR`
  )
  assert(
    !existsSync(`${instDir}.pelago-backup`),
    `${label}: backup directory was not cleaned up after verified restore`
  )
}

export async function holdReadShareLock(filePath) {
  // Hold an open handle with FileShare.Read only (no Write/Delete), mimicking a loaded DLL
  // or antivirus scan: backup staging can still read it, while DeleteFileW / CopyFileW overwrite fail.
  const psScript = [
    '$ErrorActionPreference = "Stop"',
    `$fs = [System.IO.File]::Open('${filePath.replaceAll("'", "''")}', [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]::Read)`,
    'Write-Output "LOCKED"',
    '[Console]::Out.Flush()',
    '[void][Console]::In.ReadLine()',
    '$fs.Dispose()'
  ].join('; ')
  const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psScript], {
    stdio: ['pipe', 'pipe', 'pipe']
  })
  await new Promise((resolveReady, rejectReady) => {
    let stdout = ''
    let stderr = ''
    const timer = setTimeout(() => {
      child.kill()
      rejectReady(new Error(`Timed out acquiring FileShare.Read lock on ${filePath}: ${stderr}`))
    }, 15_000)
    child.stdout.on('data', (chunk) => {
      stdout += String(chunk)
      if (stdout.includes('LOCKED')) {
        clearTimeout(timer)
        resolveReady()
      }
    })
    child.stderr.on('data', (chunk) => {
      stderr += String(chunk)
    })
    child.once('exit', (code) => {
      if (!stdout.includes('LOCKED')) {
        clearTimeout(timer)
        rejectReady(new Error(`Lock helper exited early (code=${code}): ${stderr}`))
      }
    })
  })
  return async () => {
    try {
      child.stdin.write('unlock\n')
      child.stdin.end()
    } catch {
      child.kill()
    }
    await new Promise((done) => {
      const killer = setTimeout(() => {
        child.kill()
        done()
      }, 5_000)
      child.once('exit', () => {
        clearTimeout(killer)
        done()
      })
    })
  }
}
