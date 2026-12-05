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
    const exePath = join(rootDir, name, 'orca-windows-setup.exe')
    const sizeMb = existsSync(exePath)
      ? `${(statSync(exePath).size / (1024 * 1024)).toFixed(1)} MB`
      : 'no installer'
    console.log(`  - ${name} (${sizeMb})`)
  }
}

function runStep(command, args, env) {
  const result = spawnSync(command, args, {
    stdio: 'inherit',
    shell: process.platform === 'win32',
    env
  })
  if (result.status !== 0) {
    process.exit(result.status ?? 1)
  }
}

function buildAndArchiveLocal(repoRoot, rootDir) {
  const pkg = JSON.parse(readFileSync(resolve(repoRoot, 'package.json'), 'utf8'))
  const stamp = formatStamp()
  const buildVersion =
    process.env.ZTC_BUILD_VERSION?.trim() || `${pkg.version}-local.${stamp.replace('-', '')}`
  const env = {
    ...process.env,
    ORCA_BACKGROUND_LAUNCH: '1',
    ZTC_ORCA_RELEASE: '1',
    ZTC_BUILD_VERSION: buildVersion
  }

  console.log(`[Pelago Local Build] Building unredacted local test installer (${buildVersion})…`)
  runStep('corepack', ['pnpm', 'run', 'build:release'], env)
  runStep(
    'corepack',
    [
      'pnpm',
      'exec',
      'electron-builder',
      '--config',
      'config/electron-builder.config.cjs',
      '--win',
      '--publish',
      'never'
    ],
    env
  )

  mkdirSync(rootDir, { recursive: true })
  const outDir = join(rootDir, `${stamp}-${buildVersion}`)
  mkdirSync(outDir, { recursive: true })

  const distDir = resolve(repoRoot, 'dist')
  for (const artifact of [
    'orca-windows-setup.exe',
    'orca-windows-setup.exe.blockmap',
    'latest.yml'
  ]) {
    const src = join(distDir, artifact)
    if (existsSync(src)) {
      copyFileSync(src, join(outDir, artifact))
    }
  }
  writeFileSync(
    join(outDir, 'build-meta.json'),
    `${JSON.stringify({ version: buildVersion, createdAt: new Date().toISOString() }, null, 2)}\n`,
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
