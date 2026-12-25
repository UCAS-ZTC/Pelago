import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { resolvePelagoOrgTerminology } from '../ztc-bots/pelago-org-terminology'

type JsonObj = Record<string, unknown>

function readCatalog(relPath: string): JsonObj {
  return JSON.parse(readFileSync(resolve(process.cwd(), relPath), 'utf8')) as JsonObj
}

function getByPath(obj: JsonObj, dotKey: string): unknown {
  let cursor: unknown = obj
  for (const part of dotKey.split('.')) {
    if (!cursor || typeof cursor !== 'object' || !(part in (cursor as JsonObj))) {
      return undefined
    }
    cursor = (cursor as JsonObj)[part]
  }
  return cursor
}

function extractPlaceholders(value: string): string[] {
  const matches = value.match(/\{\{[^}]+\}\}/g) ?? []
  return Array.from(new Set(matches)).sort()
}

const AGREED_CROSS_TRACK_KEYS = [
  'pelago.direct.modelNotSelected',
  'pelago.direct.openModelRoutingCta',
  'pelago.direct.upstreamStreamReset',
  'pelago.direct.upstreamHtmlResponse',
  'pelago.direct.malformedSseWarning',
  'pelago.finops.tierShareLabel',
  'pelago.ide.context.snapshotChanges',
  'pelago.ide.context.noTerminalOutput',
  'pelago.ide.worktree.runningLockedTooltip',
  'pelago.ide.worktree.noChangesTooltip',
  'pelago.ide.worktree.autoCommitPreviewNote',
  'pelago.ide.composer.newThreadSwitchedToast',
  'pelago.ide.composer.stopBeforeSwitchTooltip',
  'pelago.ide.welcome.openWorkspaceToEnable',
  'pelago.ide.commandCenter.noWorkspaceFilesHint',
  'pelago.ide.statusBar.encodingReopen',
  'pelago.ide.statusBar.encodingSaveAs',
  'pelago.remote.localDesktopOnlyNotice',
  'pelago.onboarding.step2.subtitle',
  'pelago.artifacts.sourceFileNotFound',
  'pelago.pipelines.eval.simulatedApprovalsNote',
  'ztc.home.askChief.headingShort'
] as const

const AGREED_R2_CROSS_TRACK_KEYS = [
  'pelago.cards.removeCard',
  'pelago.cards.removeFailed',
  'pelago.cards.renderErrorTitle',
  'pelago.ide.review.folderFileRolledBack',
  'pelago.ide.statusBar.encodingAria',
  'pelago.shell.contextDrawerFallbackTitle',
  'pelago.shell.contextDrawerFallbackDesc',
  'pelago.shell.topbarFallback',
  'auto.components.sidebar.AddRemoteHostDialog.sshImportSynced',
  'pelago.settings.models.openHubBtn',
  'pelago.settings.cliPath.error.registryKeyUnreadable',
  'pelago.settings.cliPath.error.registryValueUnsupported',
  'pelago.settings.cliPath.error.registryValueUnreadable',
  'pelago.direct.malformedSseError',
  'pelago.direct.reasoningOnlyEmptyResponse',
  'pelago.controlledBrowser.profileLabel',
  'pelago.controlledBrowser.profileDefaultOption',
  'pelago.controlledBrowser.profileDepartmentOption',
  'pelago.controlledBrowser.profileBotOption',
  'pelago.controlledBrowser.clearAllPartitionsButton',
  'pelago.org.snapshot.originResetWarningTitle',
  'pelago.org.snapshot.originResetWarningDesc',
  'pelago.org.snapshot.originResetConsentLabel',
  'pelago.org.snapshot.originResetSkippedSummary',
  'pelago.ide.encoding.remoteHostUpgradeRequired',
  'pelago.settings.stats.pelagoDirectSubtitle',
  'pelago.landing.createWorkspaceRequiresProjectTooltip',
  'pelago.modelRegistry.resetAllDisabledTooltip',
  'pelago.a2a.addPeerDisabledReason',
  'pelago.a2a.mintTokenDisabledReason',
  'pelago.imBridge.enableSwitchDisabledReason',
  'pelago.settings.wsl.unavailableTooltip',
  'pelago.editor.csv.selectCellFirstTooltip',
  'pelago.ide.folderSnapshot.noChangesToRollbackTooltip',
  'pelago.home.askChief.disabledNoMessageTooltip'
] as const

function flattenPelagoNamespaceKeys(obj: JsonObj, prefix = ''): string[] {
  const keys: string[] = []
  for (const [k, v] of Object.entries(obj)) {
    const full = prefix ? `${prefix}.${k}` : k
    if (typeof v === 'string') {
      if (full.startsWith('pelago.')) {
        keys.push(full)
      }
    } else if (v && typeof v === 'object' && !Array.isArray(v)) {
      keys.push(...flattenPelagoNamespaceKeys(v as JsonObj, full))
    }
  }
  return keys.toSorted()
}

describe('[R1-41] Chinese i18n quality guard & 22 agreed cross-track keys parity', () => {
  const pelagoEn = readCatalog('src/shared/i18n/pelago-en.json')
  const pelagoZhRaw = readFileSync(resolve(process.cwd(), 'src/shared/i18n/pelago-zh.json'), 'utf8')
  const pelagoZhHantRaw = readFileSync(
    resolve(process.cwd(), 'src/shared/i18n/pelago-zh-Hant.json'),
    'utf8'
  )
  const pelagoZh = JSON.parse(pelagoZhRaw) as JsonObj
  const pelagoZhHant = JSON.parse(pelagoZhHantRaw) as JsonObj
  const baseZhRaw = readFileSync(resolve(process.cwd(), 'src/renderer/src/i18n/locales/zh.json'), 'utf8')

  it('populates all 22 agreed cross-track i18n keys across en, zh, and zh-Hant with identical placeholders', () => {
    for (const key of AGREED_CROSS_TRACK_KEYS) {
      const enVal = getByPath(pelagoEn, key)
      const zhVal = getByPath(pelagoZh, key)
      const hantVal = getByPath(pelagoZhHant, key)

      expect(typeof enVal, `${key} in pelago-en.json`).toBe('string')
      expect((enVal as string).trim().length, `${key} non-empty in pelago-en.json`).toBeGreaterThan(0)
      expect(typeof zhVal, `${key} in pelago-zh.json`).toBe('string')
      expect((zhVal as string).trim().length, `${key} non-empty in pelago-zh.json`).toBeGreaterThan(0)
      expect(typeof hantVal, `${key} in pelago-zh-Hant.json`).toBe('string')
      expect((hantVal as string).trim().length, `${key} non-empty in pelago-zh-Hant.json`).toBeGreaterThan(0)

      const enPh = extractPlaceholders(enVal as string)
      expect(extractPlaceholders(zhVal as string), `${key} zh placeholders`).toEqual(enPh)
      expect(extractPlaceholders(hantVal as string), `${key} zh-Hant placeholders`).toEqual(enPh)
    }
  })

  it('blocks regression of UX-07 / LIVE-09 Chinese machine-translation defects', () => {
    expect(baseZhRaw).toContain('决定谁优先拦截快捷键')
    expect(baseZhRaw).toContain('闪烁光标')
    expect(baseZhRaw).toContain('光标形状')
    expect(baseZhRaw).not.toContain('窗户')
    expect(baseZhRaw).not.toContain('评选背景')
    expect(baseZhRaw).not.toContain('拦截捷径')
    expect(baseZhRaw).not.toContain('Cursor 形状')
    expect(baseZhRaw).not.toContain('闪烁 Cursor')
    expect(baseZhRaw).not.toContain('启用 bots')
    expect(baseZhRaw).not.toContain('新建 bot')

    expect(getByPath(pelagoZh, 'ztc.modelRegistry.tier.economy')).toBe('经济档')
    expect(getByPath(pelagoZhHant, 'ztc.modelRegistry.tier.economy')).toBe('經濟檔')
    expect(pelagoZhRaw).not.toContain('便宜')
    expect(pelagoZhHantRaw).not.toContain('便宜')

    expect(resolvePelagoOrgTerminology(undefined, 'zh').leadLabel).toBe('主管')
    expect(resolvePelagoOrgTerminology(undefined, 'zh-Hant').leadLabel).toBe('主管')
    expect(resolvePelagoOrgTerminology(undefined, 'zh').leadLabel).not.toBe('Leader')
  })

  it('keeps onboarding Step 2/4 copy aligned with actual screens', () => {
    const step2En = String(getByPath(pelagoEn, 'pelago.onboarding.step2.subtitle'))
    const step2Zh = String(getByPath(pelagoZh, 'pelago.onboarding.step2.subtitle'))
    const step2Hant = String(getByPath(pelagoZhHant, 'pelago.onboarding.step2.subtitle'))
    expect(step2En.toLowerCase()).not.toContain('language')
    expect(step2Zh).not.toContain('语言')
    expect(step2Hant).not.toContain('語言')

    const step4Zh = String(getByPath(pelagoZh, 'ztc.onboarding.step3.proHint'))
    const step4Hant = String(getByPath(pelagoZhHant, 'ztc.onboarding.step3.proHint'))
    expect(step4Zh).toMatch(/工程模式 IDE|IDE/)
    expect(step4Hant).toMatch(/工程模式 IDE|IDE/)
  })

  it('[R2-23 / R2-32] populates all 34 Round 2 agreed cross-track keys across en, zh, and zh-Hant with 3-locale pelago.* parity and single-arrow openHubBtn', () => {
    for (const key of AGREED_R2_CROSS_TRACK_KEYS) {
      const enVal = getByPath(pelagoEn, key)
      const zhVal = getByPath(pelagoZh, key)
      const hantVal = getByPath(pelagoZhHant, key)

      expect(typeof enVal, `${key} in pelago-en.json`).toBe('string')
      expect((enVal as string).trim().length, `${key} non-empty in pelago-en.json`).toBeGreaterThan(0)
      expect(typeof zhVal, `${key} in pelago-zh.json`).toBe('string')
      expect((zhVal as string).trim().length, `${key} non-empty in pelago-zh.json`).toBeGreaterThan(0)
      expect(typeof hantVal, `${key} in pelago-zh-Hant.json`).toBe('string')
      expect((hantVal as string).trim().length, `${key} non-empty in pelago-zh-Hant.json`).toBeGreaterThan(0)

      const enPh = extractPlaceholders(enVal as string)
      expect(extractPlaceholders(zhVal as string), `${key} zh placeholders`).toEqual(enPh)
      expect(extractPlaceholders(hantVal as string), `${key} zh-Hant placeholders`).toEqual(enPh)
    }

    // R2-32: pelago.settings.models.openHubBtn must not carry a literal trailing arrow beside <ArrowUpRight />.
    for (const [label, catalog] of [
      ['pelago-en.json', pelagoEn],
      ['pelago-zh.json', pelagoZh],
      ['pelago-zh-Hant.json', pelagoZhHant]
    ] as const) {
      const val = String(getByPath(catalog, 'pelago.settings.models.openHubBtn'))
      expect(val, `${label} openHubBtn`).not.toContain('↗')
    }

    // Strict 3-way pelago.* key parity across pelago-en, pelago-zh, pelago-zh-Hant.
    const enPelagoKeys = flattenPelagoNamespaceKeys(pelagoEn)
    const zhPelagoKeys = flattenPelagoNamespaceKeys(pelagoZh)
    const hantPelagoKeys = flattenPelagoNamespaceKeys(pelagoZhHant)
    expect(enPelagoKeys).toEqual(zhPelagoKeys)
    expect(zhPelagoKeys).toEqual(hantPelagoKeys)
  })
})
