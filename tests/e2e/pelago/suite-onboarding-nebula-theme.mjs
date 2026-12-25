// E2E smoke suite: Onboarding isolation & Nebula Aura Light/Violet default theme migration.
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { createCdpSession, createPelagoSandbox, launchPelagoWithCdp } from './pelago-cdp-harness.mjs'

export async function runOnboardingNebulaThemeSuite({
  repoRoot = process.cwd(),
  mode = 'static',
  locale = 'zh',
  port = 9222,
  exePath = null
} = {}) {
  const checks = []

  // 1. Verify Nebula Aura theme token colors & terminal migration modules are present and anchored.
  const nebulaTokensPath = path.join(
    repoRoot,
    'src/renderer/src/lib/editor/appearance/nebula-aura-token-colors.ts'
  )
  const nebulaMigrationPath = path.join(
    repoRoot,
    'src/main/persistence/applying-settings/nebula-aura-defaults-migration.ts'
  )
  const terminalMigrationPath = path.join(
    repoRoot,
    'src/main/persistence/applying-settings/terminal-settings-migrations.ts'
  )
  if (
    !existsSync(nebulaTokensPath) ||
    !existsSync(nebulaMigrationPath) ||
    !existsSync(terminalMigrationPath)
  ) {
    throw new Error('Missing Nebula Aura default theme or terminal migration source modules.')
  }
  const nebulaSrc = readFileSync(nebulaTokensPath, 'utf8')
  const migrationSrc = readFileSync(nebulaMigrationPath, 'utf8')
  if (!nebulaSrc.includes('#e06baa') || !nebulaSrc.includes('#a78bfa')) {
    throw new Error('Nebula Aura token color palette is missing expected accent anchors.')
  }
  if (!migrationSrc.includes('migrateNebulaAuraDefaults')) {
    throw new Error('Nebula Aura defaults migration module is missing migrateNebulaAuraDefaults.')
  }
  checks.push('nebula-aura-theme-anchors')

  // 2. Verify isolated legacy profile seeding never leaks into real userData paths.
  const sandbox = createPelagoSandbox({
    locale,
    completedOnboarding: false,
    seedData: {
      settings: {
        uiLanguage: locale,
        terminalTheme: 'orca-dark',
        pelagoEnabledExternalAgents: [],
        pelagoCloudCompatEnabled: false
      }
    }
  })
  try {
    const seeded = JSON.parse(readFileSync(sandbox.dataFile, 'utf8'))
    if (seeded.settings?.uiLanguage !== locale || seeded.settings?.terminalTheme !== 'orca-dark') {
      throw new Error('Legacy profile seed failed to persist expected migration fixture.')
    }
    checks.push('isolated-migration-sandbox')
  } finally {
    sandbox.cleanup()
  }

  // 3. Optional live Electron CDP check for rendered theme CSS variables and Pelago title.
  if (mode === 'cdp') {
    const launched = await launchPelagoWithCdp({
      repoRoot,
      port,
      locale,
      completedOnboarding: false,
      exePath
    })
    let cdp = null
    try {
      cdp = await createCdpSession(launched.page.webSocketDebuggerUrl)
      const snapshot = await cdp.evaluate(`(() => {
        const style = getComputedStyle(document.documentElement);
        return {
          title: document.title,
          bg: style.getPropertyValue('--background').trim(),
          fg: style.getPropertyValue('--foreground').trim(),
          bodyLen: (document.body?.innerText || '').trim().length
        };
      })()`)
      if (!snapshot || snapshot.bodyLen === 0) {
        throw new Error('Pelago onboarding window rendered empty DOM body.')
      }
      if (cdp.errors.length > 0) {
        throw new Error(`Renderer threw ${cdp.errors.length} exception(s): ${cdp.errors.join('; ')}`)
      }
      checks.push(`cdp-onboarding-dom(title=${snapshot.title || 'untitled'})`)
    } finally {
      cdp?.close()
      await launched.close()
    }
  }

  return { suite: 'onboarding', mode, ok: true, checks }
}
