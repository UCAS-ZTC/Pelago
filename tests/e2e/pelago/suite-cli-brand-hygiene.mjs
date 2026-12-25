// E2E smoke suite: Pelago CLI execution & user-visible brand hygiene (zero Magpie / Model Fabric / Orca UI leaks).
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { createCdpSession, launchPelagoWithCdp } from './pelago-cdp-harness.mjs'

const FORBIDDEN_VISIBLE_BRAND_TOKENS = ['Magpie', 'Model Fabric']

export async function runCliBrandHygieneSuite({
  repoRoot = process.cwd(),
  mode = 'static',
  locale = 'zh',
  port = 9222,
  exePath = null,
  requireCli = false
} = {}) {
  const checks = []

  // 1. Verify Windows Pelago CLI launcher shim hygiene & injection guard.
  const pelagoCmdPath = path.join(repoRoot, 'resources/win32/bin/pelago.cmd')
  if (!existsSync(pelagoCmdPath)) {
    throw new Error('Missing resources/win32/bin/pelago.cmd launcher shim.')
  }
  const pelagoCmd = readFileSync(pelagoCmdPath, 'utf8')
  if (!pelagoCmd.includes('Pelago CLI launcher') || pelagoCmd.includes('Orca CLI launcher')) {
    throw new Error('resources/win32/bin/pelago.cmd contains legacy Orca brand copy.')
  }
  checks.push('pelago-cmd-brand-hygiene')

  // 2. Execute built CLI (--help) when available (or fail if --require-cli is set).
  const cliEntry = path.join(repoRoot, 'out/cli/index.js')
  if (existsSync(cliEntry)) {
    const helpOutput = execFileSync(process.execPath, [cliEntry, '--help'], {
      cwd: repoRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 15_000
    })
    if (!helpOutput.includes('Pelago')) {
      throw new Error('Built CLI --help output does not contain Pelago branding.')
    }
    for (const forbidden of FORBIDDEN_VISIBLE_BRAND_TOKENS) {
      if (helpOutput.includes(forbidden)) {
        throw new Error(`Built CLI --help leaked forbidden legacy token: ${forbidden}`)
      }
    }
    checks.push('built-cli-help-brand-clean')
  } else if (requireCli) {
    throw new Error('Built CLI out/cli/index.js missing (run pnpm run build:cli first).')
  } else {
    checks.push('built-cli-skipped-not-built')
  }

  // 3. Optional live Electron CDP check for visible brand hygiene.
  if (mode === 'cdp') {
    const launched = await launchPelagoWithCdp({
      repoRoot,
      port,
      locale,
      completedOnboarding: true,
      exePath
    })
    let cdp = null
    try {
      cdp = await createCdpSession(launched.page.webSocketDebuggerUrl)
      const uiSnapshot = await cdp.evaluate(`(() => ({
        title: document.title || '',
        visibleText: (document.body?.innerText || '').slice(0, 20000)
      }))()`)
      for (const forbidden of FORBIDDEN_VISIBLE_BRAND_TOKENS) {
        if (uiSnapshot.title.includes(forbidden) || uiSnapshot.visibleText.includes(forbidden)) {
          throw new Error(`Live Pelago UI leaked forbidden legacy token: ${forbidden}`)
        }
      }
      if (uiSnapshot.title && /\bOrca\b/.test(uiSnapshot.title)) {
        throw new Error(`Live Pelago window title leaked legacy Orca brand: ${uiSnapshot.title}`)
      }
      checks.push('cdp-visible-brand-clean')
    } finally {
      cdp?.close()
      await launched.close()
    }
  }

  return { suite: 'cli-brand', mode, ok: true, checks }
}
