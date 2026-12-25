import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LATEST_PELAGO_RELEASE_VERSION } from '../../../../src/shared/ztc-bots/pelago-latest-release-version'
import { getLatestPelagoReleaseNote } from '../../../../src/shared/ztc-bots/pelago-release-notes'
import {
  bootGraphForbiddenPayloads,
  MAX_BOOT_DESKTOP_APP_BYTES,
  verifyRendererBootGraph
} from './renderer-boot-graph.mjs'

const tempDirs = []

function makeFixtureRoot(chunks) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pelago-boot-graph-'))
  tempDirs.push(root)
  const rendererDir = path.join(root, 'out', 'renderer')
  const assetsDir = path.join(rendererDir, 'assets')
  fs.mkdirSync(assetsDir, { recursive: true })
  const i18nDir = path.join(root, 'src', 'renderer', 'src', 'i18n')
  const localesDir = path.join(i18nDir, 'locales')
  fs.mkdirSync(localesDir, { recursive: true })
  fs.writeFileSync(
    path.join(localesDir, 'en.json'),
    JSON.stringify({
      keep: 'short',
      pruned: 'This is a long pruned English catalog entry that must not appear in boot chunks.'
    })
  )
  fs.writeFileSync(path.join(i18nDir, 'en-runtime-required.json'), JSON.stringify({ keep: 'short' }))

  const tags = []
  for (const [name, content] of Object.entries(chunks)) {
    fs.writeFileSync(path.join(assetsDir, name), content, 'utf8')
    tags.push(`<link rel="modulepreload" href="./assets/${name}">`)
  }
  fs.writeFileSync(
    path.join(rendererDir, 'index.html'),
    `<!doctype html><html><head>${tags.join('')}</head><body><script type="module" src="./assets/${Object.keys(chunks)[0]}"></script></body></html>`,
    'utf8'
  )
  return root
}

afterEach(() => {
  vi.restoreAllMocks()
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  }
})

describe('R1-07 renderer boot graph contracts & static split invariants', () => {
  it('keeps LATEST_PELAGO_RELEASE_VERSION in sync with getLatestPelagoReleaseNote()', () => {
    expect(LATEST_PELAGO_RELEASE_VERSION).toBe(getLatestPelagoReleaseNote().version)
  })

  it('registers forbidden payloads for historical release notes, Engineering IDE, Context Drawer, Pipelines & Org Chart', () => {
    const labels = bootGraphForbiddenPayloads(process.cwd()).map((entry) => entry.label)
    expect(labels).toContain('pelago-release-notes (historical changelog)')
    expect(labels).toContain('PelagoIdeEditorStage')
    expect(labels).toContain('PelagoIdeExplorerSidebar')
    expect(labels).toContain('PelagoIdeAgentPanel')
    expect(labels).toContain('PelagoContextDrawerSlot')
    expect(labels).toContain('PelagoPipelinesPanel')
    expect(labels).toContain('PelagoOrgChartCanvas')
  })

  it('passes for clean boot chunks within budget and fails on forbidden payload or budget overrun', () => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined)
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined)

    const cleanRoot = makeFixtureRoot({
      'index-clean.js': 'export const boot = 1;\n',
      'boot-desktop-app-clean.js': 'export const shell = "ok";\n'
    })
    expect(verifyRendererBootGraph(cleanRoot)).toBe(0)

    const leakedNotesRoot = makeFixtureRoot({
      'index-leak.js': 'export const boot = 1;\n',
      'boot-desktop-shared-leak.js':
        'export const note = "Slim & Fast Edition: 183 MB Lighter, Zero-Idle Runtime & Unified Company Desk";\n'
    })
    expect(verifyRendererBootGraph(leakedNotesRoot)).toBe(1)

    const leakedIdeRoot = makeFixtureRoot({
      'index-ide.js': 'export const boot = 1;\n',
      'boot-desktop-app-ide.js': 'export const k = "pelago.ide.emptyEditorTitle";\n'
    })
    expect(verifyRendererBootGraph(leakedIdeRoot)).toBe(1)

    const oversizedRoot = makeFixtureRoot({
      'index-big.js': 'export const boot = 1;\n',
      'boot-desktop-app-big.js': 'a'.repeat(MAX_BOOT_DESKTOP_APP_BYTES + 128)
    })
    expect(verifyRendererBootGraph(oversizedRoot)).toBe(1)
    expect(errSpy).toHaveBeenCalled()
  })

  it('ensures shell and dashboard entry modules have zero eager static imports of split surfaces', () => {
    const read = (rel) => fs.readFileSync(path.join(process.cwd(), rel), 'utf8')
    const staticImportRe = (spec) =>
      new RegExp(`^\\s*import\\s+(?!type\\b)[\\s\\S]*?from\\s*['"][^'"]*${spec}['"]`, 'm')

    const shellSrc = read('src/renderer/src/pelago-shell/PelagoWorkspaceShell.tsx')
    for (const forbidden of [
      'PelagoContextDrawerSlot',
      'PelagoIdeAgentPanel',
      'PelagoIdeExplorerSidebar',
      'PelagoIdeWorkbenchColumn',
      'PelagoWhatsNewSheet',
      'pelago-release-notes'
    ]) {
      expect(shellSrc, `PelagoWorkspaceShell must not statically import ${forbidden}`).not.toMatch(
        staticImportRe(forbidden)
      )
    }

    const overlaysSrc = read('src/renderer/src/pelago-shell/PelagoNarrowOverlays.tsx')
    for (const forbidden of ['PelagoIdeAgentPanel', 'PelagoIdeExplorerSidebar', 'PelagoWhatsNewSheet']) {
      expect(overlaysSrc, `PelagoNarrowOverlays must not statically import ${forbidden}`).not.toMatch(
        staticImportRe(forbidden)
      )
    }

    const prefsSrc = read('src/renderer/src/pelago-shell/pelago-shell-preferences.ts')
    expect(prefsSrc).not.toMatch(staticImportRe('pelago-release-notes'))

    const dashboardSrc = read('src/renderer/src/components/ztc-dashboard/ZtcDashboardPage.tsx')
    for (const forbidden of [
      'PelagoOrgPanel',
      'PelagoPipelinesPanel',
      'ZtcEventsPanel',
      'PelagoHubIntegrationsPanel',
      'ZtcSharedBotHubCard',
      'PelagoPlaybookGuideTab',
      'PelagoHomeBentoView',
      'ZtcCardDrillDownView'
    ]) {
      expect(dashboardSrc, `ZtcDashboardPage must not statically import ${forbidden}`).not.toMatch(
        staticImportRe(forbidden)
      )
    }

    const integrationsSrc = read(
      'src/renderer/src/components/ztc-dashboard/PelagoHubIntegrationsPanel.tsx'
    )
    for (const forbidden of [
      'PelagoA2aPanel',
      'PelagoImBridgePanel',
      'IntegrationsPane',
      'McpServersSettings'
    ]) {
      expect(
        integrationsSrc,
        `PelagoHubIntegrationsPanel must not statically import ${forbidden}`
      ).not.toMatch(staticImportRe(forbidden))
    }

    const sharedHubSrc = read(
      'src/renderer/src/components/settings/bots/ztc-shared/ZtcSharedBotHubCard.tsx'
    )
    for (const forbidden of [
      'PelagoCredentialVaultTab',
      'PelagoModelRegistryHubTab',
      'ZtcSharedDefaultsTab'
    ]) {
      expect(sharedHubSrc, `ZtcSharedBotHubCard must not statically import ${forbidden}`).not.toMatch(
        staticImportRe(forbidden)
      )
    }
  })
})
