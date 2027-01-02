import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { errorResponse } from '../../main/runtime/rpc/responses/rpc-response'
import { replacePluginLanguagePackResources } from '../plugins/plugin-language-pack-i18n-resources'
import { createOrcaI18n } from './orca-i18n-instance'
import {
  sanitizePelagoDialogOptions,
  sanitizePelagoLocaleCatalog,
  sanitizePelagoUserText
} from './pelago-brand-copy'
import { mergeLocaleCatalogWithOverlay } from './pelago-locale-overlay-apply'

const SAMPLE_CLI_ROOTS: ReadonlySet<string> = new Set([
  'status',
  'open',
  'bot',
  'worktree',
  'agent-context'
])

describe('sanitizePelagoUserText brand, terminology, and protected-span contracts', () => {
  it('rewrites Orca/Orcas, Model Fabric, Magpie, and Chinese equivalents across all passes', () => {
    expect(sanitizePelagoUserText('Orca connects to Model Fabric and local Magpie.')).toBe(
      'Pelago connects to Model Routing Center and Model Routing Center (Local).'
    )
    expect(sanitizePelagoUserText('Use Local Magpie or Magpie for fast routing.')).toBe(
      'Use Model Routing Center (Local) or Model Routing Center for fast routing.'
    )
    expect(
      sanitizePelagoUserText(
        '\u914d\u7f6e\u6a21\u578b\u7ec7\u7f51\u3001\u6a21\u578b\u7ec7\u7269\u4e0e\u672c\u5730 Magpie\uff0c\u4ee5\u53ca\u672c\u5730magpie'
      )
    ).toBe(
      '\u914d\u7f6e\u6a21\u578b\u8def\u7531\u4e2d\u5fc3\u3001\u6a21\u578b\u8def\u7531\u4e2d\u5fc3\u4e0e\u6a21\u578b\u8def\u7531\u4e2d\u5fc3\uff08\u672c\u5730\uff09\uff0c\u4ee5\u53ca\u6a21\u578b\u8def\u7531\u4e2d\u5fc3\uff08\u672c\u5730\uff09'
    )
    expect(
      sanitizePelagoUserText(
        'Run `orca status --json`, `orca --help`, `orca -v`, or mention an orca whale.',
        { cliCommand: 'pelago', knownCliRoots: SAMPLE_CLI_ROOTS }
      )
    ).toBe('Run `pelago status --json`, `pelago --help`, `pelago -v`, or mention an orca whale.')
  })

  it('preserves every protected technical token verbatim across all 3 passes', () => {
    const protectedTokens = [
      'orca://pair?code=abc',
      'pelago://pair?code=xyz',
      'https://example.com/Orca/docs',
      '~/.orca/config.json',
      '~/.pelago/config.json',
      '%APPDATA%\\Orca\\config.json',
      '%APPDATA%\\Pelago\\config.json',
      'C:\\Users\\dev\\Orca\\app.log',
      '/usr/local/bin/orca',
      '/Users/dev/Orca/data',
      'ORCA_ENV=1',
      'ORCA_CLI_COMMAND',
      'orca.yaml',
      'orca.events.on',
      'orca.panels.handle',
      'orca/testing',
      'orca-ide',
      'orca-dev',
      'orca-linear',
      'Orca.exe',
      'Orca.app',
      'Orca.cmd',
      'Orca.log',
      'Orca.json',
      'Orca.db',
      'Orca.dmg',
      'com.stablyai.orca',
      'magpie/copilot/gpt-4o',
      '@Orca',
      'orcad',
      '.orca',
      '.pelago'
    ]
    const sentence = `Tokens: ${protectedTokens.join(' | ')} -- Orca uses Model Fabric and Magpie.`
    const sanitized = sanitizePelagoUserText(sentence, {
      cliCommand: 'pelago',
      knownCliRoots: SAMPLE_CLI_ROOTS
    })
    for (const token of protectedTokens) {
      expect(sanitized, `expected token preserved: ${token}`).toContain(token)
    }
    expect(sanitized).toContain('Pelago uses Model Routing Center and Model Routing Center.')
  })

  it('preserves ENV=orca assignments, Magpie binaries/IDs, and paths containing spaces (P1 #5)', () => {
    const cliRoots = new Set(['status', 'open', 'is'])
    // ENV=orca <subcommand> and ENV=orca --help must never be rewritten.
    expect(
      sanitizePelagoUserText('ORCA_CLI_COMMAND=orca status and ORCA_CLI_COMMAND=orca --help', {
        cliCommand: 'pelago',
        knownCliRoots: cliRoots
      })
    ).toBe('ORCA_CLI_COMMAND=orca status and ORCA_CLI_COMMAND=orca --help')

    // Ambiguous `orca is` prose stays intact while `orca is --what visible` rewrites.
    expect(
      sanitizePelagoUserText('An orca is a whale, while `orca is --what visible` checks state.', {
        cliCommand: 'pelago',
        knownCliRoots: cliRoots
      })
    ).toBe('An orca is a whale, while `pelago is --what visible` checks state.')

    // Magpie binaries, slash model IDs, relative paths, and spaced Windows/POSIX/tilde paths stay intact.
    const spacedAndPathCases = [
      'Magpie.exe',
      'Magpie/gpt-4o',
      'magpie/copilot/gpt-4o',
      'src/Model Fabric/index.ts',
      'C:\\Program Files\\Magpie\\magpie.exe',
      '"C:\\Program Files\\Magpie\\magpie.exe"',
      '~/Library/Application Support/Magpie/config.json',
      'C:\\Users\\Alice Smith\\My Orca Repo\\README.md',
      "'/Users/Alice/My Orca Repo/file.ts'",
      '/Users/Alice/My Orca Repo/file.ts'
    ]
    for (const protectedCase of spacedAndPathCases) {
      const input = `Orca opened ${protectedCase} via Model Fabric and local Magpie (run \`orca status\`).`
      const output = sanitizePelagoUserText(input, {
        cliCommand: 'pelago',
        knownCliRoots: cliRoots
      })
      expect(output, `expected preserved path/token: ${protectedCase}`).toBe(
        `Pelago opened ${protectedCase} via Model Routing Center and Model Routing Center (Local) (run \`pelago status\`).`
      )
    }
  })
})

describe('Pelago boundary sanitizers (main RPC, i18n, plugin language packs, dialogs)', () => {
  it('sanitizes outbound main RPC error envelopes without mutating error codes or unrelated data', () => {
    const failure = errorResponse(
      'req-42',
      { runtimeId: 'rt-1' },
      'invalid_argument',
      'Orca failed to load Model Fabric from local Magpie (using magpie/copilot/gpt-4o).',
      {
        providerId: 'magpie-local',
        nextSteps: ['Configure Model Fabric in Orca or edit orca.yaml']
      }
    )

    expect(failure.ok).toBe(false)
    expect(failure.error.code).toBe('invalid_argument')
    expect(failure.error.message).toBe(
      'Pelago failed to load Model Routing Center from Model Routing Center (Local) (using magpie/copilot/gpt-4o).'
    )
    expect(failure.error.data).toEqual({
      providerId: 'magpie-local',
      nextSteps: ['Configure Model Routing Center in Pelago or edit orca.yaml']
    })
  })

  it('sanitizes plugin language packs, i18n.t defaults, and native dialogs without mutating interpolation params', () => {
    const instance = createOrcaI18n({
      englishResources: {
        base: 'Configure Model Fabric in Orca for {{host}}'
      },
      loadCatalog: () => undefined
    })

    // Interpolation values like host='Orca-Host' must stay untouched.
    expect(instance.translate('base', 'Fallback', { host: 'Orca-Host' })).toBe(
      'Configure Model Routing Center in Pelago for Orca-Host'
    )
    // Direct i18n.t defaultValue (used by <Trans>) is also sanitized without touching interpolation params.
    expect(
      instance.i18n.t('missing.trans', {
        defaultValue: 'Orca uses Model Fabric with {{host}}',
        host: 'Orca-Host'
      })
    ).toBe('Pelago uses Model Routing Center with Orca-Host')

    // Plugin language packs are sanitized before addResourceBundle.
    replacePluginLanguagePackResources(
      instance.i18n,
      [],
      [
        {
          id: 'plugin:test/fr',
          pluginKey: 'test',
          locale: 'fr',
          displayName: 'French',
          coverage: 100,
          resourceLanguage: 'fr-x-orcapk-testpack',
          catalog: {
            banner: 'Orca Model Fabric et local Magpie (\u6a21\u578b\u7ec7\u7f51)'
          }
        }
      ]
    )
    expect(instance.i18n.t('banner', { lng: 'fr-x-orcapk-testpack' })).toBe(
      'Pelago Model Routing Center et Model Routing Center (Local) (\u6a21\u578b\u8def\u7531\u4e2d\u5fc3)'
    )

    // Dialog sanitizer
    const dialog = sanitizePelagoDialogOptions({
      title: 'Orca Model Fabric Error',
      message: 'Orca cannot reach local Magpie.',
      detail: 'Check %APPDATA%\\Orca and Orca.exe',
      buttons: ['Open Orca', 'Quit']
    })
    expect(dialog).toEqual({
      title: 'Pelago Model Routing Center Error',
      message: 'Pelago cannot reach Model Routing Center (Local).',
      detail: 'Check %APPDATA%\\Orca and Orca.exe',
      buttons: ['Open Pelago', 'Quit']
    })
  })
})

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const SCAN_ROOTS = ['src/cli', 'src/main', 'src/shared', 'src/renderer/src'] as const
const CODE_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.mjs', '.cjs'])
const SKIP_PATH_RE =
  /(?:\.(?:test|spec)\.|__tests__|fixture|evals?[\\/]|pelago-brand-copy\.ts$|pelago-brand-span-mask\.ts$|bundled-skill-guides\.ts$|rpc-params-catalog\.generated\.ts$)/i

// Match user-visible string literals containing forbidden legacy terminology.
const FORBIDDEN_USER_TERM_RE =
  /\bModel Fabric\b|\bMagpie\b|\u6a21\u578b(?:\u7ec7[\u7f51\u7269]|\u7e54[\u7db2\u7269])/g
// Technical allowlist for code identifiers / RPC names / keys (never user-facing prose).
const TECHNICAL_STRING_ALLOWLIST_RE =
  /^(?:pelago\.modelFabric\.|detectLocalMagpie|PelagoModelFabric|LocalMagpie|magpie-local|magpie\/)/

function walkSourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === 'locales') {
        continue
      }
      walkSourceFiles(full, out)
      continue
    }
    if (!CODE_EXTENSIONS.has(path.extname(entry.name))) {
      continue
    }
    const rel = path.relative(REPO_ROOT, full)
    if (SKIP_PATH_RE.test(rel)) {
      continue
    }
    out.push(full)
  }
  return out
}

/** Extracts single-, double-, and backtick-quoted string literals while skipping line and block comments. */
function extractStringLiterals(source: string): { line: number; value: string }[] {
  const literals: { line: number; value: string }[] = []
  let i = 0
  let line = 1
  const len = source.length
  while (i < len) {
    const ch = source[i]!
    const next = source[i + 1]
    if (ch === '\n') {
      line += 1
      i += 1
      continue
    }
    if (ch === '/' && next === '/') {
      i += 2
      while (i < len && source[i] !== '\n') {
        i += 1
      }
      continue
    }
    if (ch === '/' && next === '*') {
      i += 2
      while (i < len && !(source[i] === '*' && source[i + 1] === '/')) {
        if (source[i] === '\n') {
          line += 1
        }
        i += 1
      }
      i += 2
      continue
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      const quote = ch
      const startLine = line
      i += 1
      let value = ''
      while (i < len) {
        const c = source[i]!
        if (c === '\\') {
          value += source.slice(i, i + 2)
          if (source[i + 1] === '\n') {
            line += 1
          }
          i += 2
          continue
        }
        if (c === quote) {
          i += 1
          break
        }
        if (c === '\n') {
          line += 1
        }
        value += c
        i += 1
      }
      literals.push({ line: startLine, value })
      continue
    }
    i += 1
  }
  return literals
}

const JSX_TEXT_SEGMENT_RE = />([^<>{}\n][^<>{}]*)</g

function extractJsxTextSegments(source: string): { line: number; value: string }[] {
  const out: { line: number; value: string }[] = []
  const withoutComments = source
    .replace(/\/\*[\s\S]*?\*\//g, (match) => match.replace(/[^\n]/g, ' '))
    .replace(/\/\/[^\n]*/g, '')
  for (const match of withoutComments.matchAll(JSX_TEXT_SEGMENT_RE)) {
    const text = match[1]?.trim() ?? ''
    if (!text) {
      continue
    }
    const line = withoutComments.slice(0, match.index ?? 0).split('\n').length
    out.push({ line, value: text })
  }
  return out
}

describe('Zero-tolerance static scan for Model Fabric / Magpie / \u6a21\u578b\u7ec7\u7f51 user-facing literals', () => {
  it('finds zero forbidden legacy model-routing literals across src/cli, src/main, src/shared, and src/renderer/src', () => {
    const hits: string[] = []
    for (const root of SCAN_ROOTS) {
      const files = walkSourceFiles(path.join(REPO_ROOT, root))
      for (const file of files) {
        const content = readFileSync(file, 'utf8')
        if (
          !content.includes('Model Fabric') &&
          !content.includes('Magpie') &&
          !content.includes('\u6a21\u578b\u7ec7') &&
          !content.includes('\u6a21\u578b\u7e54')
        ) {
          continue
        }
        const rel = path.relative(REPO_ROOT, file).replace(/\\/g, '/')
        const candidates = [
          ...extractStringLiterals(content),
          ...(file.endsWith('.tsx') ? extractJsxTextSegments(content) : [])
        ]
        for (const lit of candidates) {
          if (TECHNICAL_STRING_ALLOWLIST_RE.test(lit.value.trim())) {
            continue
          }
          if (FORBIDDEN_USER_TERM_RE.test(lit.value)) {
            FORBIDDEN_USER_TERM_RE.lastIndex = 0
            hits.push(`${rel}:${lit.line}: ${lit.value.slice(0, 120)}`)
          }
        }
      }
    }
    expect(hits).toEqual([])
  })
})

describe('Runtime-resolved i18n catalog cleanliness (en / zh / zh-Hant)', () => {
  it('contains zero visible Orca, orca-emulator, Model Fabric, or Magpie strings after overlay + sanitizer', () => {
    const violations: string[] = []
    const visibleOrcaBrandRe = /(?:^|[^A-Za-z0-9_/.:\\@])Orcas?(?![A-Za-z0-9_]|(?:\.(?:yaml|exe|app|cmd|log|json|db|dmg)\b))/
    const lowercaseOrcaCmdRe = /(?:^|[\s`(])orca\s+(?:emulator|cli|serve|bot|worktree|status)\b/i
    const scanCatalog = (lang: string, node: unknown, prefix: string): void => {
      if (typeof node === 'string') {
        if (prefix.includes('.search.')) {
          return
        }
        if (
          visibleOrcaBrandRe.test(node) ||
          lowercaseOrcaCmdRe.test(node) ||
          FORBIDDEN_USER_TERM_RE.test(node)
        ) {
          FORBIDDEN_USER_TERM_RE.lastIndex = 0
          violations.push(`${lang}:${prefix} => ${node.slice(0, 120)}`)
        }
        return
      }
      if (node && typeof node === 'object' && !Array.isArray(node)) {
        for (const [k, v] of Object.entries(node)) {
          scanCatalog(lang, v, prefix ? `${prefix}.${k}` : k)
        }
      }
    }
    for (const lang of ['en', 'zh', 'zh-Hant'] as const) {
      const base = JSON.parse(
        readFileSync(path.join(REPO_ROOT, `src/renderer/src/i18n/locales/${lang}.json`), 'utf8')
      ) as Record<string, unknown>
      const overlay = JSON.parse(
        readFileSync(path.join(REPO_ROOT, `src/shared/i18n/pelago-${lang}.json`), 'utf8')
      ) as Record<string, unknown>
      const resolved = sanitizePelagoLocaleCatalog(mergeLocaleCatalogWithOverlay(base, overlay))
      scanCatalog(lang, resolved, '')
    }
    expect(violations).toEqual([])
  })
})
