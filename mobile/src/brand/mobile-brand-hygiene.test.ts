import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript-api'
import { describe, expect, it } from 'vitest'
import { sanitizePelagoLocaleCatalog } from '../../../src/shared/i18n/pelago-brand-copy'
import { decodePairingUrl, extractPairingCodeFromUrl, parsePairingCode } from '../pairing/pairing'

const MOBILE_ROOT = path.resolve(import.meta.dirname, '../..')

const CODE_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.mjs', '.cjs'])
const SKIP_DIRS = new Set(['node_modules', 'dist', '.expo', 'locales', 'fixtures', 'test-support'])
const TEST_FILE_RE = /\.(?:test|spec)\./

// Matches user-facing Orca / Magpie / Model Fabric terms while ignoring technical tokens/filenames.
const FORBIDDEN_LEGACY_TERMINOLOGY_RE =
  /\bModel Fabric\b|\bMagpie\b|\u6a21\u578b(?:\u7ec7[\u7f51\u7269]|\u7e54[\u7db2\u7269])/
const FORBIDDEN_ORCA_BRAND_RE =
  /(?:^|[^A-Za-z0-9_/.:\\@])Orcas?(?![A-Za-z0-9_]|(?:\.(?:yaml|exe|app|cmd|log|json|db|dmg)\b))/

// Technical CSS font family identifiers shipped with the terminal font bundle (never shown as brand copy).
const ALLOWED_TECHNICAL_FONT_RE = /Orca Nerd Font Symbols|Orca Terminal Symbols/

// Technical @Orca mention syntax in Linear integration helper prompts.
const ALLOWED_I18N_TECHNICAL_KEYS = new Set(['bots.linear.howToAsk', 'bots.linear.howToAskPlain'])

function readJson<T>(filePath: string): T {
  return JSON.parse(readFileSync(filePath, 'utf8')) as T
}

function walkSourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) {
        continue
      }
      walkSourceFiles(full, out)
      continue
    }
    if (!CODE_EXTENSIONS.has(path.extname(entry.name)) || TEST_FILE_RE.test(entry.name)) {
      continue
    }
    out.push(full)
  }
  return out
}

function isInsideI18nCall(node: ts.Node): boolean {
  let current: ts.Node | undefined = node.parent
  while (current) {
    if (ts.isCallExpression(current)) {
      const expr = current.expression
      const name = ts.isIdentifier(expr)
        ? expr.text
        : ts.isPropertyAccessExpression(expr)
          ? expr.name.text
          : ''
      if (name === 't' || name === 'translate') {
        return true
      }
    }
    current = current.parent
  }
  return false
}

function collectCatalogBrandLeaks(node: unknown, prefix: string, leaks: string[]): void {
  if (typeof node === 'string') {
    if (ALLOWED_I18N_TECHNICAL_KEYS.has(prefix)) {
      return
    }
    if (FORBIDDEN_ORCA_BRAND_RE.test(node) || FORBIDDEN_LEGACY_TERMINOLOGY_RE.test(node)) {
      leaks.push(`${prefix}: ${node.slice(0, 120)}`)
    }
    return
  }
  if (node && typeof node === 'object' && !Array.isArray(node)) {
    for (const [key, value] of Object.entries(node)) {
      collectCatalogBrandLeaks(value, prefix ? `${prefix}.${key}` : key, leaks)
    }
  }
}

type ExpoAppJson = {
  expo: {
    name: string
    slug: string
    scheme: string | string[]
    experiments?: { reactCompiler?: boolean }
    locales?: Record<string, string>
    ios?: {
      bundleIdentifier?: string
      infoPlist?: Record<string, unknown>
    }
    android?: {
      package?: string
    }
    web?: {
      name?: string
      shortName?: string
      description?: string
    }
    plugins?: (string | [string, Record<string, unknown>])[]
  }
}

describe('Mobile companion Pelago brand hygiene', () => {
  it('aligns mobile/app.json display name, dual URL schemes, web manifest, and permission prompts to Pelago', () => {
    const appJson = readJson<ExpoAppJson>(path.join(MOBILE_ROOT, 'app.json'))
    const { expo } = appJson

    expect(expo.name).toBe('Pelago')
    expect(expo.experiments?.reactCompiler).toBe(true)

    const schemes = Array.isArray(expo.scheme) ? expo.scheme : [expo.scheme]
    expect(schemes).toContain('pelago')
    expect(schemes).toContain('orca')

    // Preserve technical compatibility identifiers.
    expect(expo.slug).toBe('orca-mobile')
    expect(expo.ios?.bundleIdentifier).toBe('com.stably.orca.mobile')
    expect(expo.android?.package).toBe('dev.orca.app')

    // Web manifest branding.
    expect(expo.web?.name).toBe('Pelago')
    expect(expo.web?.shortName).toBe('Pelago')
    expect(expo.web?.description).toContain('Pelago')

    // iOS Info.plist permission prompts must brand as Pelago with zero legacy leaks.
    const infoPlist = expo.ios?.infoPlist ?? {}
    const requiredPromptKeys = [
      'NSCameraUsageDescription',
      'NSLocalNetworkUsageDescription',
      'NSMicrophoneUsageDescription',
      'NSPhotoLibraryUsageDescription',
      'NSPhotoLibraryAddUsageDescription'
    ]
    for (const key of requiredPromptKeys) {
      const value = infoPlist[key]
      expect(typeof value, `ios.infoPlist.${key} must be a string`).toBe('string')
      expect(value as string).toContain('Pelago')
      expect(value as string).not.toMatch(FORBIDDEN_ORCA_BRAND_RE)
      expect(value as string).not.toMatch(FORBIDDEN_LEGACY_TERMINOLOGY_RE)
    }

    // Plugin permission prompts must brand as Pelago.
    const findPlugin = (name: string): Record<string, unknown> | undefined => {
      const entry = (expo.plugins ?? []).find((p) => Array.isArray(p) && p[0] === name)
      return Array.isArray(entry) ? entry[1] : undefined
    }
    const cameraPlugin = findPlugin('expo-camera')
    expect(cameraPlugin?.cameraPermission).toContain('Pelago')
    expect(cameraPlugin?.microphonePermission).toContain('Pelago')
    expect(String(cameraPlugin?.cameraPermission)).not.toMatch(FORBIDDEN_ORCA_BRAND_RE)
    expect(String(cameraPlugin?.microphonePermission)).not.toMatch(FORBIDDEN_ORCA_BRAND_RE)

    const pickerPlugin = findPlugin('expo-image-picker')
    expect(pickerPlugin?.photosPermission).toContain('Pelago')
    expect(String(pickerPlugin?.photosPermission)).not.toMatch(FORBIDDEN_ORCA_BRAND_RE)
  })

  it('aligns all localized iOS InfoPlist files referenced by mobile/app.json to Pelago', () => {
    const appJson = readJson<ExpoAppJson>(path.join(MOBILE_ROOT, 'app.json'))
    const locales = appJson.expo.locales ?? {}
    const tags = Object.keys(locales)
    expect(tags.length).toBeGreaterThanOrEqual(11)

    const english =
      readJson<{ ios?: Record<string, string> }>(path.join(MOBILE_ROOT, locales.en!)).ios ?? {}
    const englishKeys = Object.keys(english).toSorted()

    const leaks: string[] = []
    for (const [tag, relFile] of Object.entries(locales)) {
      const strings =
        readJson<{ ios?: Record<string, string> }>(path.join(MOBILE_ROOT, relFile)).ios ?? {}
      expect(Object.keys(strings).toSorted(), `${relFile} keys`).toEqual(englishKeys)
      for (const [key, value] of Object.entries(strings)) {
        // Expo writes InfoPlist.strings without escaping.
        expect(value.trim().length, `${relFile}:${key} non-empty`).toBeGreaterThan(0)
        expect(/["\\\n]/.test(value), `${relFile}:${key} InfoPlist safe`).toBe(false)
        if (FORBIDDEN_ORCA_BRAND_RE.test(value) || FORBIDDEN_LEGACY_TERMINOLOGY_RE.test(value)) {
          leaks.push(`${tag} (${relFile}) ${key}: ${value}`)
        }
      }
    }
    expect(leaks).toEqual([])
  })

  it('brands mobile/web-entry document title and fallback copy to Pelago', () => {
    const entrySource = readFileSync(path.join(MOBILE_ROOT, 'web-entry', 'index.tsx'), 'utf8')
    expect(entrySource).toContain("document.title = 'Pelago'")
    expect(entrySource).toContain('Update Pelago to open this workspace')
    expect(entrySource).not.toContain('Update Orca to open this workspace')
  })

  it('has zero raw user-facing Orca, Magpie, or Model Fabric leaks across mobile/app, mobile/web-entry, and mobile/src', () => {
    const rawOrcaLeaks: string[] = []
    const legacyTermLeaks: string[] = []

    for (const dirName of ['app', 'web-entry', 'src']) {
      for (const file of walkSourceFiles(path.join(MOBILE_ROOT, dirName))) {
        const source = readFileSync(file, 'utf8')
        if (!/Orca|Model Fabric|Magpie|\u6a21\u578b[\u7ec7\u7e54]/.test(source)) {
          continue
        }
        const rel = path.relative(MOBILE_ROOT, file).replaceAll('\\', '/')
        const sf = ts.createSourceFile(
          file,
          source,
          ts.ScriptTarget.Latest,
          true,
          file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
        )
        const visit = (node: ts.Node): void => {
          if (
            ts.isStringLiteral(node) ||
            ts.isNoSubstitutionTemplateLiteral(node) ||
            ts.isTemplateHead(node) ||
            ts.isTemplateMiddle(node) ||
            ts.isTemplateTail(node) ||
            ts.isJsxText(node)
          ) {
            const text = node.text
            if (text) {
              const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf))
              if (FORBIDDEN_LEGACY_TERMINOLOGY_RE.test(text)) {
                legacyTermLeaks.push(`${rel}:${line + 1}: ${text.trim().slice(0, 120)}`)
              }
              if (
                FORBIDDEN_ORCA_BRAND_RE.test(text) &&
                !ALLOWED_TECHNICAL_FONT_RE.test(text) &&
                !isInsideI18nCall(node)
              ) {
                rawOrcaLeaks.push(`${rel}:${line + 1}: ${text.trim().slice(0, 120)}`)
              }
            }
          }
          ts.forEachChild(node, visit)
        }
        visit(sf)
      }
    }

    expect(legacyTermLeaks).toEqual([])
    expect(rawOrcaLeaks).toEqual([])
  })

  it('sanitizes all 11 mobile i18n locale catalogs and en-runtime-required with zero brand leaks', () => {
    const leaks: string[] = []
    const localesDir = path.join(MOBILE_ROOT, 'src', 'i18n', 'locales')
    const localeFiles = readdirSync(localesDir)
      .filter((name) => name.endsWith('.json'))
      .toSorted()
    expect(localeFiles.length).toBeGreaterThanOrEqual(11)

    for (const file of localeFiles) {
      const catalog = readJson<Record<string, unknown>>(path.join(localesDir, file))
      const sanitized = sanitizePelagoLocaleCatalog(catalog)
      collectCatalogBrandLeaks(sanitized, file, leaks)
    }
    const runtimeRequired = readJson<Record<string, unknown>>(
      path.join(MOBILE_ROOT, 'src', 'i18n', 'en-runtime-required.json')
    )
    collectCatalogBrandLeaks(
      sanitizePelagoLocaleCatalog(runtimeRequired),
      'en-runtime-required.json',
      leaks
    )
    expect(leaks).toEqual([])
  })

  it('decodes both pelago:// and legacy orca:// pairing URLs while rejecting malformed hosts', () => {
    const payload = Buffer.from(
      JSON.stringify({
        v: 2,
        endpoint: 'wss://192.168.1.20:48123',
        deviceToken: 'pair-token-123',
        publicKeyB64: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA='
      }),
      'utf8'
    ).toString('base64url')

    for (const url of [
      `pelago://pair?code=${payload}`,
      `pelago://pair/#${payload}`,
      `orca://pair?code=${payload}`,
      `orca://pair/#${payload}`
    ]) {
      expect(extractPairingCodeFromUrl(url), url).toBe(payload)
      const decoded = decodePairingUrl(url)
      expect(decoded?.endpoint, url).toBe('wss://192.168.1.20:48123')
      expect(decoded?.deviceToken, url).toBe('pair-token-123')
      expect(parsePairingCode(url)?.endpoint, url).toBe('wss://192.168.1.20:48123')
    }

    expect(extractPairingCodeFromUrl(`pelago://pairing?code=${payload}`)).toBeNull()
    expect(extractPairingCodeFromUrl(`orca://pairing?code=${payload}`)).toBeNull()
    expect(parsePairingCode(`pelago://pair/extra?code=${payload}`)).toBeNull()
  })
})
