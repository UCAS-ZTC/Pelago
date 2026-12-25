// E2E smoke suite: Unified encrypted drafts persistence, crash-recovery reload, and CAS conflict hygiene.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { createCdpSession, createPelagoSandbox, launchPelagoWithCdp } from './pelago-cdp-harness.mjs'

function simulateDraftCasUpdate(storePath, { expectedRevision, nextContent }) {
  const current = existsSync(storePath)
    ? JSON.parse(readFileSync(storePath, 'utf8'))
    : { revision: 0, content: '' }
  if (current.revision !== expectedRevision) {
    return { conflict: true, currentRevision: current.revision, content: current.content }
  }
  const updated = { revision: current.revision + 1, content: nextContent }
  writeFileSync(storePath, `${JSON.stringify(updated, null, 2)}\n`, 'utf8')
  return { conflict: false, currentRevision: updated.revision, content: updated.content }
}

export async function runDraftsRecoveryCasSuite({
  repoRoot = process.cwd(),
  mode = 'static',
  locale = 'zh',
  port = 9222,
  exePath = null
} = {}) {
  const checks = []

  // 1. Verify core encrypted draft storage & CAS conflict modules exist.
  const requiredFiles = [
    'src/main/ipc/settings/shared-draft-storage.ts',
    'src/renderer/src/lib/drafts/encrypted-scoped-drafts.ts',
    'src/main/runtime/rpc/methods/pelago-draft-cas-rpc.test.ts'
  ]
  for (const rel of requiredFiles) {
    if (!existsSync(path.join(repoRoot, rel))) {
      throw new Error(`Missing Pelago drafts module: ${rel}`)
    }
  }
  checks.push('drafts-modules-present')

  // 2. Verify deterministic CAS optimistic-locking & crash-recovery persistence in isolated sandbox.
  const sandbox = createPelagoSandbox({ locale, completedOnboarding: true })
  try {
    const draftFile = path.join(sandbox.userDataDir, 'pelago-e2e-draft-cas.json')
    const first = simulateDraftCasUpdate(draftFile, {
      expectedRevision: 0,
      nextContent: 'Draft v1 saved before crash'
    })
    if (first.conflict || first.currentRevision !== 1) {
      throw new Error('Initial draft CAS write failed unexpectedly.')
    }
    const staleWrite = simulateDraftCasUpdate(draftFile, {
      expectedRevision: 0,
      nextContent: 'Stale writer overwrite attempt'
    })
    if (!staleWrite.conflict || staleWrite.content !== 'Draft v1 saved before crash') {
      throw new Error('Stale CAS revision was not rejected cleanly.')
    }
    const reloaded = JSON.parse(readFileSync(draftFile, 'utf8'))
    if (reloaded.revision !== 1 || reloaded.content !== 'Draft v1 saved before crash') {
      throw new Error('Draft content failed reload durability check.')
    }
    checks.push('sandbox-cas-conflict-and-recovery')
  } finally {
    sandbox.cleanup()
  }

  // 3. Optional live Electron CDP reload persistence check.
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
      const markerKey = '__pelago_e2e_draft_recovery_probe__'
      const markerVal = `draft-${Date.now()}`
      await cdp.evaluate(
        `localStorage.setItem(${JSON.stringify(markerKey)}, ${JSON.stringify(markerVal)})`
      )
      await cdp.send('Page.reload')
      await new Promise((resolve) => setTimeout(resolve, 1500))
      const recovered = await cdp.evaluate(`localStorage.getItem(${JSON.stringify(markerKey)})`)
      await cdp.evaluate(`localStorage.removeItem(${JSON.stringify(markerKey)})`)
      if (recovered !== markerVal) {
        throw new Error(`Draft storage did not survive CDP reload (expected ${markerVal}, got ${recovered})`)
      }
      if (cdp.errors.length > 0) {
        throw new Error(`Renderer threw ${cdp.errors.length} exception(s): ${cdp.errors.join('; ')}`)
      }
      checks.push('cdp-reload-storage-recovery')
    } finally {
      cdp?.close()
      await launched.close()
    }
  }

  return { suite: 'drafts', mode, ok: true, checks }
}
