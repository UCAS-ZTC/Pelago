// Guards against drift between inline English defaults in src/ and pelago-{en,zh,zh-Hant}.json
// for pelago.* and ztc.* keys, plus placeholder set parity across all three languages.
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript-api'
import { describe, expect, it } from 'vitest'
import pelagoEn from './pelago-en.json'
import pelagoZhHant from './pelago-zh-Hant.json'
import pelagoZh from './pelago-zh.json'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const SRC_ROOT = path.join(REPO_ROOT, 'src')
const SKIP_DIRS = new Set(['node_modules', '__tests__', 'locales', 'assets', '__snapshots__'])
const SKIP_FILE_RE = /(?:\.(?:test|spec|generated)\.|(?:\.d\.ts)$)/i

const BARE_CALL_NAMES = new Set([
  't',
  'translate',
  'translateMain',
  'translateSearchKeyword',
  'noticeText',
  'tr',
  'englishTranslate'
])
const MEMBER_TAIL_NAMES = new Set(['t', 'translate', 'translateNotification'])
const SPECIAL_MEMBER_NAMES = new Set(['tRef.current'])
const PLURAL_SUFFIX_RE = /_(zero|one|two|few|many|other)$/
const PLACEHOLDER_RE = /\{\{[^}]+\}\}/g

// Code intentionally passes '' as an unloaded-overlay sentinel so callers fall back to settings.uiLanguage.
const SENTINEL_FALLBACK_KEYS = new Set(['pelago.meta.localeCode'])

type LocalizationCall = {
  file: string
  line: number
  key: string
  fallback: string
  isPluralVariant: boolean
}

function flattenCatalog(
  node: unknown,
  prefix = '',
  out = new Map<string, string>()
): Map<string, string> {
  if (typeof node === 'string') {
    out.set(prefix, node)
    return out
  }
  if (node && typeof node === 'object' && !Array.isArray(node)) {
    for (const [k, v] of Object.entries(node)) {
      flattenCatalog(v, prefix ? `${prefix}.${k}` : k, out)
    }
  }
  return out
}

function walkTsFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) {
        walkTsFiles(full, out)
      }
      continue
    }
    if (!entry.name.endsWith('.ts') && !entry.name.endsWith('.tsx')) {
      continue
    }
    if (SKIP_FILE_RE.test(entry.name)) {
      continue
    }
    out.push(full)
  }
  return out
}

function expressionName(node: ts.Expression): string | undefined {
  if (ts.isIdentifier(node)) {
    return node.text
  }
  if (ts.isPropertyAccessExpression(node)) {
    const left = expressionName(node.expression)
    return left ? `${left}.${node.name.text}` : node.name.text
  }
  return undefined
}

function evalStringLiteral(node: ts.Expression | undefined): string | undefined {
  if (!node) {
    return undefined
  }
  if (ts.isParenthesizedExpression(node)) {
    return evalStringLiteral(node.expression)
  }
  if (ts.isStringLiteralLike(node)) {
    return node.text
  }
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const left = evalStringLiteral(node.left)
    const right = evalStringLiteral(node.right)
    if (left !== undefined && right !== undefined) {
      return left + right
    }
  }
  return undefined
}

function propertyNameText(name: ts.PropertyName): string | undefined {
  if (ts.isIdentifier(name) || ts.isStringLiteralLike(name)) {
    return name.text
  }
  return undefined
}

function isTargetCallee(fullName: string): boolean {
  const parts = fullName.split('.')
  const tail = parts.at(-1) ?? ''
  if (parts.length === 1) {
    return BARE_CALL_NAMES.has(tail)
  }
  return MEMBER_TAIL_NAMES.has(tail) || SPECIAL_MEMBER_NAMES.has(fullName)
}

function extractLocalizationCalls(source: string, relFile: string): LocalizationCall[] {
  const sf = ts.createSourceFile(
    relFile,
    source,
    ts.ScriptTarget.Latest,
    true,
    relFile.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  )
  const calls: LocalizationCall[] = []

  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && node.arguments.length > 0) {
      const fullName = expressionName(node.expression)
      if (fullName && isTargetCallee(fullName)) {
        const keyArg = node.arguments[0]
        const key = evalStringLiteral(keyArg)
        if (key && (key.startsWith('pelago.') || key.startsWith('ztc.'))) {
          // Skip local 3-string bilingual helpers like t('English', '中文', '繁體').
          const thirdStr = evalStringLiteral(node.arguments[2])
          if (thirdStr === undefined) {
            const line = sf.getLineAndCharacterOfPosition(keyArg!.getStart(sf)).line + 1
            const secondStr = evalStringLiteral(node.arguments[1])
            const optArg =
              node.arguments[2] && ts.isObjectLiteralExpression(node.arguments[2])
                ? node.arguments[2]
                : node.arguments[1] && ts.isObjectLiteralExpression(node.arguments[1])
                  ? node.arguments[1]
                  : undefined
            let hasCount = false
            let hasDefaultValueOne = false
            let defaultValueOpt: string | undefined
            let defaultValueOneOpt: string | undefined
            if (optArg) {
              for (const prop of optArg.properties) {
                if (ts.isShorthandPropertyAssignment(prop)) {
                  if (prop.name.text === 'count') {
                    hasCount = true
                  }
                } else if (ts.isPropertyAssignment(prop)) {
                  const name = propertyNameText(prop.name)
                  if (name === 'count') {
                    hasCount = true
                  } else if (name === 'defaultValue') {
                    defaultValueOpt = evalStringLiteral(prop.initializer)
                  } else if (name === 'defaultValue_one') {
                    hasDefaultValueOne = true
                    defaultValueOneOpt = evalStringLiteral(prop.initializer)
                  }
                }
              }
            }
            const fallback = secondStr ?? defaultValueOpt
            if (!PLURAL_SUFFIX_RE.test(key) && hasCount && hasDefaultValueOne) {
              if (defaultValueOneOpt !== undefined) {
                calls.push({
                  file: relFile,
                  line,
                  key: `${key}_one`,
                  fallback: defaultValueOneOpt,
                  isPluralVariant: true
                })
              }
              if (fallback !== undefined) {
                calls.push({
                  file: relFile,
                  line,
                  key: `${key}_other`,
                  fallback,
                  isPluralVariant: true
                })
              }
            } else if (fallback !== undefined) {
              calls.push({ file: relFile, line, key, fallback, isPluralVariant: false })
            }
          }
        }
      }
    }
    ts.forEachChild(node, visit)
  }

  visit(sf)
  return calls
}

function placeholderSetKey(text: string): string {
  const matches = text.match(PLACEHOLDER_RE) ?? []
  return Array.from(new Set(matches)).toSorted().join('|')
}

function collectAllPelagoCalls(): LocalizationCall[] {
  const calls: LocalizationCall[] = []
  for (const file of walkTsFiles(SRC_ROOT)) {
    const content = readFileSync(file, 'utf8')
    if (!content.includes('pelago.') && !content.includes('ztc.')) {
      continue
    }
    const rel = path.relative(REPO_ROOT, file).replace(/\\/g, '/')
    calls.push(...extractLocalizationCalls(content, rel))
  }
  return calls
}

describe('Pelago code defaults stay in lockstep with pelago-{en,zh,zh-Hant}.json', () => {
  const enMap = flattenCatalog(pelagoEn)
  const zhMap = flattenCatalog(pelagoZh)
  const zhHantMap = flattenCatalog(pelagoZhHant)
  const allCalls = collectAllPelagoCalls()

  it('scans pelago.* and ztc.* localization calls across src/', () => {
    expect(allCalls.length).toBeGreaterThan(5000)
  })

  it('matches pelago-en.json verbatim for every pelago.* and ztc.* code default', () => {
    const mismatches: string[] = []
    for (const call of allCalls) {
      if (SENTINEL_FALLBACK_KEYS.has(call.key)) {
        continue
      }
      const catalogVal = enMap.get(call.key)
      if (catalogVal !== undefined) {
        if (call.fallback !== catalogVal) {
          mismatches.push(
            `${call.file}:${call.line} ${call.key}\n  code: ${JSON.stringify(call.fallback)}\n  en:   ${JSON.stringify(catalogVal)}`
          )
        }
        continue
      }
      // Catch plural calls (`defaultValue_one` + `count`) shadowed by a singular base key in pelago-en.json.
      if (call.isPluralVariant) {
        const baseKey = call.key.replace(PLURAL_SUFFIX_RE, '')
        if (enMap.has(baseKey)) {
          mismatches.push(
            `${call.file}:${call.line} ${call.key} uses plural defaultValue_one, but pelago-en.json defines only base key ${baseKey}`
          )
        }
      }
    }
    expect(mismatches).toEqual([])
  })

  it('uses a single consistent code default for every pelago.* and ztc.* key across src/', () => {
    const byKey = new Map<string, LocalizationCall[]>()
    for (const call of allCalls) {
      if (SENTINEL_FALLBACK_KEYS.has(call.key)) {
        continue
      }
      const list = byKey.get(call.key) ?? []
      list.push(call)
      byKey.set(call.key, list)
    }
    const conflicts: string[] = []
    for (const [key, list] of byKey) {
      const unique = new Set(list.map((entry) => entry.fallback))
      if (unique.size > 1) {
        const detail = list
          .map((entry) => `  ${entry.file}:${entry.line} ${JSON.stringify(entry.fallback)}`)
          .join('\n')
        conflicts.push(`${key}\n${detail}`)
      }
    }
    expect(conflicts).toEqual([])
  })

  it('keeps identical {{...}} placeholder sets across en, zh, and zh-Hant for all pelago.* and ztc.* keys', () => {
    const mismatches: string[] = []
    const catalogKeys = new Set<string>([...enMap.keys(), ...zhMap.keys(), ...zhHantMap.keys()])
    for (const key of catalogKeys) {
      if (!key.startsWith('pelago.') && !key.startsWith('ztc.')) {
        continue
      }
      const enVal = enMap.get(key)
      const zhVal = zhMap.get(key)
      const hantVal = zhHantMap.get(key)
      if (
        enVal !== undefined &&
        zhVal !== undefined &&
        placeholderSetKey(enVal) !== placeholderSetKey(zhVal)
      ) {
        mismatches.push(
          `catalog en vs zh: ${key} (${placeholderSetKey(enVal)} vs ${placeholderSetKey(zhVal)})`
        )
      }
      if (
        enVal !== undefined &&
        hantVal !== undefined &&
        placeholderSetKey(enVal) !== placeholderSetKey(hantVal)
      ) {
        mismatches.push(
          `catalog en vs zh-Hant: ${key} (${placeholderSetKey(enVal)} vs ${placeholderSetKey(hantVal)})`
        )
      }
      if (
        zhVal !== undefined &&
        hantVal !== undefined &&
        placeholderSetKey(zhVal) !== placeholderSetKey(hantVal)
      ) {
        mismatches.push(
          `catalog zh vs zh-Hant: ${key} (${placeholderSetKey(zhVal)} vs ${placeholderSetKey(hantVal)})`
        )
      }
    }

    const seenCallKeys = new Set<string>()
    for (const call of allCalls) {
      if (SENTINEL_FALLBACK_KEYS.has(call.key) || seenCallKeys.has(call.key)) {
        continue
      }
      seenCallKeys.add(call.key)
      const baseKey = call.key.replace(PLURAL_SUFFIX_RE, '')
      const zhVal = zhMap.get(call.key) ?? zhMap.get(baseKey)
      const hantVal = zhHantMap.get(call.key) ?? zhHantMap.get(baseKey)
      const codePh = placeholderSetKey(call.fallback)
      if (zhVal !== undefined && codePh !== placeholderSetKey(zhVal)) {
        mismatches.push(
          `code vs zh: ${call.key} @ ${call.file}:${call.line} (${codePh} vs ${placeholderSetKey(zhVal)})`
        )
      }
      if (hantVal !== undefined && codePh !== placeholderSetKey(hantVal)) {
        mismatches.push(
          `code vs zh-Hant: ${call.key} @ ${call.file}:${call.line} (${codePh} vs ${placeholderSetKey(hantVal)})`
        )
      }
    }
    expect(mismatches).toEqual([])
  })
})
