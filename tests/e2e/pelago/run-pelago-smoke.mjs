#!/usr/bin/env node
// Unified CLI runner for formalized Pelago E2E smoke suites.
// Usage:
//   node tests/e2e/pelago/run-pelago-smoke.mjs --list
//   node tests/e2e/pelago/run-pelago-smoke.mjs --mode static
//   node tests/e2e/pelago/run-pelago-smoke.mjs --suite all --mode auto --locale zh
//   node tests/e2e/pelago/run-pelago-smoke.mjs --suite cli-brand --mode cdp --exe dist/win-unpacked/Orca.exe
import { existsSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { resolveElectronBinary } from './pelago-cdp-harness.mjs'
import { runCliBrandHygieneSuite } from './suite-cli-brand-hygiene.mjs'
import { runDraftsRecoveryCasSuite } from './suite-drafts-recovery-cas.mjs'
import { runIdeWorkspaceSuite } from './suite-ide-workspace.mjs'
import { runOnboardingNebulaThemeSuite } from './suite-onboarding-nebula-theme.mjs'

export const PELAGO_E2E_SUITES = Object.freeze({
  onboarding: {
    description: 'Onboarding sandbox & Nebula Aura default theme migration',
    run: runOnboardingNebulaThemeSuite
  },
  drafts: {
    description: 'Encrypted scoped drafts recovery & optimistic CAS conflict protection',
    run: runDraftsRecoveryCasSuite
  },
  workspace: {
    description: 'Cursor-grade IDE/Workspace shell & local Fake Upstream BYOK round-trip',
    run: runIdeWorkspaceSuite
  },
  'cli-brand': {
    description: 'Built Pelago CLI help & user-visible brand hygiene verification',
    run: runCliBrandHygieneSuite
  }
})

export function parsePelagoSmokeArgs(argv) {
  const opts = {
    list: false,
    suite: 'all',
    mode: 'auto',
    locale: 'zh',
    port: 9222,
    exePath: null,
    requireCli: false,
    json: false
  }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--list') {
      opts.list = true
    } else if (arg === '--json') {
      opts.json = true
    } else if (arg === '--require-cli') {
      opts.requireCli = true
    } else if (arg === '--suite' && argv[i + 1]) {
      opts.suite = argv[++i]
    } else if (arg === '--mode' && argv[i + 1]) {
      opts.mode = argv[++i]
    } else if (arg === '--locale' && argv[i + 1]) {
      opts.locale = argv[++i]
    } else if (arg === '--port' && argv[i + 1]) {
      opts.port = Number.parseInt(argv[++i], 10)
    } else if (arg === '--exe' && argv[i + 1]) {
      opts.exePath = path.resolve(argv[++i])
    }
  }
  if (!['static', 'cdp', 'auto'].includes(opts.mode)) {
    throw new Error(`Invalid --mode "${opts.mode}" (expected static, cdp, or auto).`)
  }
  if (opts.suite !== 'all' && !Object.hasOwn(PELAGO_E2E_SUITES, opts.suite)) {
    throw new Error(
      `Unknown --suite "${opts.suite}" (expected all or one of: ${Object.keys(PELAGO_E2E_SUITES).join(', ')}).`
    )
  }
  return opts
}

export function resolveEffectiveMode(mode, repoRoot, exePath = null) {
  if (mode === 'static' || mode === 'cdp') {
    return mode
  }
  const hasElectron = existsSync(resolveElectronBinary(repoRoot, exePath))
  const hasBuiltMain = Boolean(exePath) || existsSync(path.join(repoRoot, 'out', 'main', 'index.js'))
  const hasDisplay = process.platform === 'win32' || process.platform === 'darwin' || Boolean(process.env.DISPLAY)
  return hasElectron && hasBuiltMain && hasDisplay ? 'cdp' : 'static'
}

export async function runPelagoSmokeSuites(opts, repoRoot = process.cwd()) {
  const effectiveMode = resolveEffectiveMode(opts.mode, repoRoot, opts.exePath)
  const selectedNames = opts.suite === 'all' ? Object.keys(PELAGO_E2E_SUITES) : [opts.suite]
  const results = []
  for (let idx = 0; idx < selectedNames.length; idx += 1) {
    const name = selectedNames[idx]
    const result = await PELAGO_E2E_SUITES[name].run({
      repoRoot,
      mode: effectiveMode,
      locale: opts.locale,
      port: opts.port + idx,
      exePath: opts.exePath,
      requireCli: opts.requireCli
    })
    results.push(result)
  }
  return { ok: results.every((r) => r.ok), effectiveMode, results }
}

async function main() {
  const opts = parsePelagoSmokeArgs(process.argv.slice(2))
  if (opts.list) {
    for (const [id, info] of Object.entries(PELAGO_E2E_SUITES)) {
      console.log(`${id}\t${info.description}`)
    }
    return
  }
  const summary = await runPelagoSmokeSuites(opts, process.cwd())
  if (opts.json) {
    console.log(JSON.stringify(summary, null, 2))
  } else {
    for (const item of summary.results) {
      console.log(`[PASS] ${item.suite} (${item.mode}): ${item.checks.join(', ')}`)
    }
    console.log(
      `[Pelago E2E Smoke] Passed ${summary.results.length}/${summary.results.length} suite(s) in ${summary.effectiveMode} mode.`
    )
  }
}

const entryUrl = process.argv[1] ? pathToFileURL(path.resolve(process.argv[1])).href : ''
const isDirectMain =
  process.platform === 'win32'
    ? import.meta.url.toLowerCase() === entryUrl.toLowerCase()
    : import.meta.url === entryUrl
if (isDirectMain) {
  main().catch((error) => {
    console.error(`[Pelago E2E Smoke] Failed: ${error instanceof Error ? error.message : String(error)}`)
    process.exit(1)
  })
}
