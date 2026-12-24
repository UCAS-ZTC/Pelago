#!/usr/bin/env node
// Local unredacted Windows test build helper for Pelago.
// Retains ONLY the latest 2 builds inside gitignored `.ztc-local-builds/` and never publishes to GitHub.
// Usage:
//   node config/scripts/ztc/ztc-local-build.mjs            # build & archive (keeps latest 2)
//   node config/scripts/ztc/ztc-local-build.mjs --list     # list retained local builds
//   node config/scripts/ztc/ztc-local-build.mjs --prune    # prune older builds, keep latest 2
import { spawnSync } from 'node:child_process'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs'
import { join, resolve } from 'node:path'
import { ORCAD_TEMPLATE_TARGETS } from '../../../src/shared/node-runtime/node-runtime-pin.ts'

export const DEFAULT_LOCAL_BUILD_RETENTION = 2
const LOCAL_BUILDS_DIR_NAME = '.ztc-local-builds'

function formatStamp(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0')
  return [
    date.getFullYear(),
    pad(date.getMonth() + 1),
    pad(date.getDate()),
    '-',
    pad(date.getHours()),
    pad(date.getMinutes()),
    pad(date.getSeconds())
  ].join('')
}

/** Keeps strictly the newest `keep` subdirectories (sorted newest-first by directory name) and removes older ones. */
export function pruneLocalBuildDirs(rootDir, keep = DEFAULT_LOCAL_BUILD_RETENTION) {
  if (!existsSync(rootDir)) {
    return { kept: [], removed: [] }
  }
  const dirs = readdirSync(rootDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .toSorted((a, b) => b.localeCompare(a))

  const limit = Math.max(0, keep)
  const kept = dirs.slice(0, limit)
  const removed = dirs.slice(limit)
  for (const dirName of removed) {
    rmSync(join(rootDir, dirName), { recursive: true, force: true })
  }
  return { kept, removed }
}

function resolveExpectedInstallerName(version, env = process.env) {
  return env.ORCA_WINDOWS_ARM64_BUILD === '1'
    ? `Pelago-${version}-windows-setup-arm64.exe`
    : `Pelago-${version}-windows-setup.exe`
}

function findArchivedInstaller(dirPath) {
  const entries = readdirSync(dirPath)
  const pelagoExe = entries.find(
    (file) => file.startsWith('Pelago-') && file.endsWith('.exe') && !file.endsWith('.blockmap')
  )
  if (pelagoExe) {
    return join(dirPath, pelagoExe)
  }
  const legacyExe = join(dirPath, 'orca-windows-setup.exe')
  return existsSync(legacyExe) ? legacyExe : null
}

function listLocalBuilds(rootDir) {
  if (!existsSync(rootDir)) {
    console.log('No local Pelago test builds found in .ztc-local-builds/.')
    return
  }
  const dirs = readdirSync(rootDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .toSorted((a, b) => b.localeCompare(a))

  if (dirs.length === 0) {
    console.log('No local Pelago test builds found in .ztc-local-builds/.')
    return
  }
  console.log(`Retained local Pelago test builds (max ${DEFAULT_LOCAL_BUILD_RETENTION}):`)
  for (const name of dirs) {
    const exePath = findArchivedInstaller(join(rootDir, name))
    const sizeMb = exePath
      ? `${(statSync(exePath).size / (1024 * 1024)).toFixed(1)} MB`
      : 'no installer'
    console.log(`  - ${name} (${sizeMb})`)
  }
}

function runStep(command, args, env) {
  const result = spawnSync(command, args, {
    stdio: 'inherit',
    shell: process.platform === 'win32' && command === 'corepack',
    env
  })
  if (result.status !== 0) {
    process.exit(result.status ?? 1)
  }
}

export function resolveLocalOrcadTemplateTargets(repoRoot, env = process.env) {
  const explicit = env.ORCAD_LOCAL_BUILD_TARGETS?.split(',')
    .map((target) => target.trim())
    .filter(Boolean)
  if (explicit && explicit.length > 0) {
    const unknown = explicit.filter((target) => !ORCAD_TEMPLATE_TARGETS.includes(target))
    if (unknown.length > 0) {
      throw new Error(
        `[Pelago Local Build] Unsupported ORCAD_LOCAL_BUILD_TARGETS: ${unknown.join(', ')}`
      )
    }
    const unique = [...new Set(explicit)]
    return {
      targets: unique,
      isFullMatrix: ORCAD_TEMPLATE_TARGETS.every((target) => unique.includes(target))
    }
  }

  const hostTarget =
    env.ORCA_WINDOWS_ARM64_BUILD === '1'
      ? 'win32-arm64'
      : process.arch === 'arm64'
        ? 'win32-arm64'
        : 'win32-x64'
  const targets = new Set([hostTarget])

  const prebuildManifestPath = join(repoRoot, 'out', 'orcad-prebuilds', 'manifest.json')
  if (existsSync(prebuildManifestPath)) {
    try {
      const manifest = JSON.parse(readFileSync(prebuildManifestPath, 'utf8'))
      for (const slot of Object.keys(manifest?.slots ?? {})) {
        if (
          ORCAD_TEMPLATE_TARGETS.includes(slot) &&
          existsSync(join(repoRoot, 'out', 'orcad-prebuilds', slot))
        ) {
          targets.add(slot)
        }
      }
    } catch {
      // Ignore unreadable prebuild manifest and fall back to the host target.
    }
  }

  const list = [...targets]
  return {
    targets: list,
    isFullMatrix: ORCAD_TEMPLATE_TARGETS.every((target) => targets.has(target))
  }
}

function buildAndArchiveLocal(repoRoot, rootDir) {
  const pkg = JSON.parse(readFileSync(resolve(repoRoot, 'package.json'), 'utf8'))
  const stamp = formatStamp()
  const buildVersion =
    process.env.ZTC_BUILD_VERSION?.trim() || `${pkg.version}-local.${stamp.replace('-', '')}`
  const baseEnv = {
    ...process.env,
    ORCA_BACKGROUND_LAUNCH: '1',
    ZTC_ORCA_RELEASE: '1',
    ZTC_BUILD_VERSION: buildVersion
  }

  console.log(`[Pelago Local Build] Building unredacted local test installer (${buildVersion})…`)
  runStep('corepack', ['pnpm', 'run', 'build:release'], baseEnv)

  const { targets, isFullMatrix } = resolveLocalOrcadTemplateTargets(repoRoot, baseEnv)
  const env = {
    ...baseEnv,
    ...(isFullMatrix
      ? { ORCA_REQUIRE_ORCAD_TEMPLATE: '1' }
      : { ORCAD_ALLOW_PARTIAL_ORCAD_TEMPLATE: '1' })
  }
  console.log(
    `[Pelago Local Build] Building orcad-template (${isFullMatrix ? 'full matrix' : `partial: ${targets.join(', ')}`})…`
  )
  runStep(
    process.execPath,
    [
      '--disable-warning=MODULE_TYPELESS_PACKAGE_JSON',
      'config/scripts/orcad-distribution/template/build-orcad-template.mjs',
      '--targets',
      targets.join(',')
    ],
    env
  )

  const ebArgs = [
    'pnpm',
    'exec',
    'electron-builder',
    '--config',
    'config/electron-builder.config.cjs',
    '--win',
    ...(env.ORCA_WINDOWS_ARM64_BUILD === '1' ? ['--arm64'] : []),
    '--publish',
    'never'
  ]
  runStep('corepack', ebArgs, env)

  const distDir = resolve(repoRoot, 'dist')
  const unpackedDirName = env.ORCA_WINDOWS_ARM64_BUILD === '1' ? 'win-arm64-unpacked' : 'win-unpacked'
  const unpackedResourcesDir = join(distDir, unpackedDirName, 'resources')
  const packagedManifest = join(unpackedResourcesDir, 'orcad-template', 'orcad-template.json')
  if (!existsSync(packagedManifest)) {
    console.error(`[Pelago Local Build] Expected packaged orcad-template missing: ${packagedManifest}`)
    process.exit(1)
  }
  runStep(
    process.execPath,
    [
      '--disable-warning=MODULE_TYPELESS_PACKAGE_JSON',
      'config/scripts/orcad-distribution/template/verify-packaged-orcad-template.cjs',
      unpackedResourcesDir
    ],
    env
  )
  const installerName = resolveExpectedInstallerName(buildVersion, env)
  const expectedExe = join(distDir, installerName)
  if (!existsSync(expectedExe)) {
    console.error(`[Pelago Local Build] Expected installer missing: ${expectedExe}`)
    process.exit(1)
  }

  mkdirSync(rootDir, { recursive: true })
  const outDir = join(rootDir, `${stamp}-${buildVersion}`)
  mkdirSync(outDir, { recursive: true })
  const metadataName = env.ORCA_WINDOWS_ARM64_BUILD === '1' ? 'latest-arm64.yml' : 'latest.yml'
  for (const artifact of [installerName, `${installerName}.blockmap`, metadataName]) {
    const src = join(distDir, artifact)
    if (existsSync(src)) {
      copyFileSync(src, join(outDir, artifact))
    }
  }
  writeFileSync(
    join(outDir, 'build-meta.json'),
    `${JSON.stringify({ version: buildVersion, installerName, createdAt: new Date().toISOString() }, null, 2)}\n`,
    'utf8'
  )

  const { kept, removed } = pruneLocalBuildDirs(rootDir, DEFAULT_LOCAL_BUILD_RETENTION)
  console.log(`[Pelago Local Build] Saved to ${outDir}`)
  console.log(`[Pelago Local Build] Retained (${kept.length}): ${kept.join(', ')}`)
  if (removed.length > 0) {
    console.log(`[Pelago Local Build] Pruned older builds: ${removed.join(', ')}`)
  }
}

function main() {
  const args = process.argv.slice(2)
  const repoRoot = process.cwd()
  const rootDir = resolve(repoRoot, LOCAL_BUILDS_DIR_NAME)

  if (args.includes('--list')) {
    listLocalBuilds(rootDir)
    return
  }
  if (args.includes('--prune')) {
    const { kept, removed } = pruneLocalBuildDirs(rootDir, DEFAULT_LOCAL_BUILD_RETENTION)
    console.log(`Kept (${kept.length}): ${kept.join(', ') || '(none)'}`)
    if (removed.length > 0) {
      console.log(`Removed: ${removed.join(', ')}`)
    }
    return
  }
  buildAndArchiveLocal(repoRoot, rootDir)
}

const isEntrypoint = process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)
if (isEntrypoint) {
  main()
}
