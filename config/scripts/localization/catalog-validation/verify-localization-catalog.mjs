import fs from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import process from 'node:process'

// TypeScript 7 is a native CLI; AST consumers still need the legacy JavaScript API.
import ts from 'typescript-api'

import { LOCALIZATION_SURFACES, readLocalizationSurface } from './localization-surfaces.mjs'
import {
  collectGenericTermRegressions,
  collectGlossaryViolations,
  reportGlossaryProblems
} from './locale-glossary-checks.mjs'
import {
  interpolationVariablesMatch,
  pluralFamilyDefaults,
  resolveLocaleSourceKey,
  syncLocalePluralForms
} from '../../locale-catalog/locale-plural-forms.mjs'

const SOURCE_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mts', '.cts'])
const SKIP_PATH_PARTS = new Set(['.git', 'dist', 'node_modules', 'out', '__snapshots__', 'assets'])
const LOCALIZATION_FUNCTION_NAMES = new Set([
  't',
  'translate',
  'translateMain',
  'translateSearchKeyword'
])
const PLACEHOLDER_RE = /\{\{[^}]+\}\}/g
const PLURAL_SUFFIX_RE = /_(zero|one|two|few|many|other)$/
const PELAGO_OVERLAY_DIR = path.join('src', 'shared', 'i18n')
// Pre-existing fallback text drift in legacy upstream/Pelago files outside the localization catalog;
// new keys must still keep a single fallback string and consistent placeholders.
const PELAGO_LEGACY_REUSED_FALLBACK_KEYS = new Set([
  'auto.components.settings.appearance.search.1f2880a9d5',
  'auto.components.settings.orcaAccount.title',
  'pelago.imBridge.push.briefingModeLabel',
  'pelago.modelFabric.keys.actionFailed',
  'pelago.onboarding.launch.fabricNotReadyNotice',
  'pelago.pipelines.allowShellGatesImport',
  'pelago.pipelines.outputKeyLabel',
  'pelago.pipelines.requiresWorkspaceToggle',
  'pelago.pipelines.shellCaptureJsonLabel',
  'pelago.pipelines.sinkImTitle',
  'pelago.pipelines.skipIfRunningLabel',
  'pelago.pipelines.stepRetryableLabel',
  'pelago.vault.passwordShort',
  'ztc.events.editor.route.presetEvalDesc',
  'ztc.events.editor.route.presetEvalDetail',
  'ztc.events.editor.route.presetEvalRoute1',
  'ztc.events.editor.route.presetHierarchyCardTitle',
  'ztc.events.editor.route.presetHierarchyDesc',
  'ztc.events.editor.route.presetHierarchyName',
  'ztc.events.editor.route.presetHierarchyRoute'
])
const PELAGO_LEGACY_INCONSISTENT_VAR_KEYS = new Set([
  'pelago.pipelines.shellCaptureJsonLabel',
  'ztc.events.editor.route.presetEvalDetail',
  'ztc.events.editor.route.presetHierarchyCardTitle'
])
export const LOCALIZATION_SOURCE_ROOTS = LOCALIZATION_SURFACES.desktop.sourceRoots

function normalizePath(root, filePath) {
  return path.relative(root, filePath).split(path.sep).join('/')
}

function isSkippedFile(root, filePath) {
  const relative = normalizePath(root, filePath)
  if (
    relative.endsWith('.d.ts') ||
    // Build output (bundled engines, protocol schemas) is not translatable source.
    relative.includes('.generated.') ||
    relative.includes('.test.') ||
    relative.includes('.spec.') ||
    relative.includes('/__tests__/')
  ) {
    return true
  }
  return relative.split('/').some((part) => SKIP_PATH_PARTS.has(part))
}

export async function collectSourceFiles(root, dir) {
  if (SOURCE_EXTENSIONS.has(path.extname(dir))) {
    return isSkippedFile(root, dir) ? [] : [dir]
  }
  const entries = await fs.readdir(dir, { withFileTypes: true })
  const files = []

  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (!SKIP_PATH_PARTS.has(entry.name)) {
        files.push(...(await collectSourceFiles(root, fullPath)))
      }
      continue
    }
    if (
      entry.isFile() &&
      SOURCE_EXTENSIONS.has(path.extname(entry.name)) &&
      !isSkippedFile(root, fullPath)
    ) {
      files.push(fullPath)
    }
  }

  return files
}

function flattenCatalogKeys(value, prefix = '') {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return prefix ? [prefix] : []
  }
  return Object.entries(value).flatMap(([key, child]) =>
    flattenCatalogKeys(child, prefix ? `${prefix}.${key}` : key)
  )
}

function expressionNameText(node) {
  if (ts.isIdentifier(node)) {
    return node.text
  }
  if (ts.isPropertyAccessExpression(node)) {
    return `${expressionNameText(node.expression) ?? ''}.${node.name.text}`.replace(/^\./, '')
  }
  return undefined
}

function reportAt(root, filePath, sourceFile, node, key, fallback) {
  const position = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile))
  return {
    filePath: normalizePath(root, filePath),
    line: position.line + 1,
    column: position.character + 1,
    key,
    fallback
  }
}

export function collectLocalizationKeyReferences(filePath, sourceText, root = process.cwd()) {
  const sourceKind =
    filePath.endsWith('.tsx') || filePath.endsWith('.jsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  const sourceFile = ts.createSourceFile(
    filePath,
    sourceText,
    ts.ScriptTarget.Latest,
    true,
    sourceKind
  )
  const references = []

  function visit(node) {
    if (ts.isCallExpression(node)) {
      const name = expressionNameText(node.expression)
      const functionName = name?.split('.').at(-1)
      const firstArg = node.arguments[0]
      if (
        functionName &&
        LOCALIZATION_FUNCTION_NAMES.has(functionName) &&
        firstArg &&
        ts.isStringLiteralLike(firstArg)
      ) {
        const secondArg = node.arguments[1]
        const thirdArg = node.arguments[2]
        // Local bilingual helpers like `t('English', '中文', '繁體')` pass a string literal as the 3rd arg, not i18next options.
        if (thirdArg && ts.isStringLiteralLike(thirdArg)) {
          ts.forEachChild(node, visit)
          return
        }
        const fallback = secondArg && ts.isStringLiteralLike(secondArg) ? secondArg.text : undefined
        const keys = pluralFamilyDefaults(ts, firstArg.text, fallback, thirdArg) ?? [
          [firstArg.text, fallback]
        ]
        for (const [key, value] of keys) {
          references.push(reportAt(root, filePath, sourceFile, firstArg, key, value))
        }
      }
    }

    ts.forEachChild(node, visit)
  }

  visit(sourceFile)
  return references
}

function formatMissingReferences(missing) {
  return missing
    .map(
      (reference) => `${reference.filePath}:${reference.line}:${reference.column} ${reference.key}`
    )
    .join('\n')
}

function formatMissingKeys(label, keys) {
  return keys.map((key) => `${label}: ${key}`).join('\n')
}

// Language packs require nested names even though i18next also accepts flat keys.
function collectDottedCatalogKeys(value, prefix = '') {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return []
  }
  return Object.entries(value).flatMap(([key, child]) => {
    const keyPath = prefix ? `${prefix}.${key}` : key
    return [...(key.includes('.') ? [keyPath] : []), ...collectDottedCatalogKeys(child, keyPath)]
  })
}

function reportDottedCatalogKeys(fileName, catalog) {
  const dottedKeys = collectDottedCatalogKeys(catalog)
  if (dottedKeys.length === 0) {
    return 0
  }
  console.error(`${fileName} has keys with a dot in the name. Write them as nested objects.`)
  console.error(formatMissingKeys('dotted', dottedKeys.slice(0, 20)))
  if (dottedKeys.length > 20) {
    console.error(`...and ${dottedKeys.length - 20} more dotted keys`)
  }
  return 1
}

function normalizeInterpolationVariables(value) {
  return collectInterpolationVariables(value)
    .map((variable) => variable.slice(2, -2))
    .join('|')
}

function formatFallbackReferenceGroups(groups) {
  return groups
    .map(({ key, references }) => {
      const locations = references
        .map(
          (reference) =>
            `  ${reference.filePath}:${reference.line}:${reference.column} ${JSON.stringify(reference.fallback)}`
        )
        .join('\n')
      return `${key}\n${locations}`
    })
    .join('\n\n')
}

function groupFallbackReferencesByKey(references) {
  const byKey = new Map()

  for (const reference of references) {
    if (typeof reference.fallback !== 'string') {
      continue
    }
    const existing = byKey.get(reference.key) ?? []
    existing.push(reference)
    byKey.set(reference.key, existing)
  }
  return byKey
}

// Why: the catalog holds one value per key, so a second sentence on the same key never renders.
function normalizeBrandFallback(value) {
  return value.replace(/\ban Orca\b/g, 'a Pelago').replace(/\bOrca\b/g, 'Pelago')
}

function collectReusedFallbackKeys(references, ignoreLegacyKeys = false) {
  return [...groupFallbackReferencesByKey(references).entries()]
    .filter(([key, keyReferences]) => {
      if (ignoreLegacyKeys && PELAGO_LEGACY_REUSED_FALLBACK_KEYS.has(key)) {
        return false
      }
      return new Set(keyReferences.map((r) => normalizeBrandFallback(r.fallback))).size > 1
    })
    .map(([key, keyReferences]) => ({ key, references: keyReferences }))
}

/** Prints keys reused for different fallback text; returns true when any exist. */
function reportReusedFallbackKeys(references, ignoreLegacyKeys = false) {
  const reusedFallbackKeys = collectReusedFallbackKeys(references, ignoreLegacyKeys)
  if (reusedFallbackKeys.length === 0) {
    return false
  }
  console.error('Localization keys are reused for different fallback text; give each its own key.')
  console.error('')
  console.error(formatFallbackReferenceGroups(reusedFallbackKeys))
  return true
}

function collectInconsistentFallbackVariables(references, ignoreLegacyKeys = false) {
  return [...groupFallbackReferencesByKey(references).entries()]
    .filter(([key]) => !(ignoreLegacyKeys && PELAGO_LEGACY_INCONSISTENT_VAR_KEYS.has(key)))
    .map(([key, keyReferences]) => {
      const uniqueFallbackVariables = new Set(
        keyReferences.map((reference) => normalizeInterpolationVariables(reference.fallback))
      )
      return {
        key,
        references: keyReferences,
        uniqueFallbackVariableCount: uniqueFallbackVariables.size
      }
    })
    .filter(({ uniqueFallbackVariableCount }) => uniqueFallbackVariableCount > 1)
}

function collectInterpolationVariables(value) {
  if (typeof value === 'string') {
    const matches = value.match(PLACEHOLDER_RE) ?? []
    return [...matches].sort()
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return []
  }
  return Object.values(value).flatMap((child) => collectInterpolationVariables(child))
}

function flattenCatalogEntries(value, prefix = '', entries = new Map()) {
  if (typeof value === 'string') {
    entries.set(prefix, value)
    return entries
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return entries
  }
  for (const [key, child] of Object.entries(value)) {
    flattenCatalogEntries(child, prefix ? `${prefix}.${key}` : key, entries)
  }
  return entries
}

function getCatalogEntry(catalog, key) {
  return key.split('.').reduce((cursor, part) => cursor?.[part], catalog)
}

function setCatalogEntry(catalog, key, value) {
  const parts = key.split('.')
  let cursor = catalog
  for (const part of parts.slice(0, -1)) {
    if (typeof cursor[part] !== 'object' || cursor[part] === null || Array.isArray(cursor[part])) {
      cursor[part] = {}
    }
    cursor = cursor[part]
  }
  cursor[parts.at(-1)] = value
}

function collectLocaleParityIssues(enCatalog, localeCatalog, localeName) {
  const enEntries = flattenCatalogEntries(enCatalog)
  const localeEntries = flattenCatalogEntries(localeCatalog)
  const missingInLocale = [...enEntries.keys()].filter((key) => !localeEntries.has(key))
  const extraInLocale = [...localeEntries.keys()].filter(
    (key) => !resolveLocaleSourceKey(enEntries, localeName, key)
  )
  const interpolationMismatches = []

  for (const [key, localeValue] of localeEntries) {
    const sourceKey = resolveLocaleSourceKey(enEntries, localeName, key)
    if (!sourceKey) {
      continue
    }
    const enVariables = collectInterpolationVariables(enEntries.get(sourceKey))
    const localeVariables = collectInterpolationVariables(localeValue)
    if (!interpolationVariablesMatch(sourceKey, enVariables, localeVariables)) {
      interpolationMismatches.push(key)
    }
  }

  return { enEntries, localeEntries, missingInLocale, extraInLocale, interpolationMismatches }
}

function referencesMissingFallbacks(missing) {
  return missing.filter((reference) => typeof reference.fallback !== 'string')
}

function collectMissingCatalogEntries(missing) {
  const entries = new Map()

  for (const reference of missing) {
    if (typeof reference.fallback !== 'string') {
      continue
    }
    if (!entries.has(reference.key)) {
      entries.set(reference.key, reference.fallback)
    }
  }

  return entries
}

function applyMissingEnglishEntries(catalog, missing) {
  const entries = collectMissingCatalogEntries(missing)
  let changed = 0

  for (const [key, fallback] of entries) {
    if (getCatalogEntry(catalog, key) !== undefined) {
      continue
    }
    setCatalogEntry(catalog, key, fallback)
    changed += 1
  }

  return changed
}

// Why: JSON.parse silently keeps the last duplicate key.
function collectDuplicateCatalogKeys(fileName, text) {
  const sourceFile = ts.parseJsonText(fileName, text)
  const duplicates = []
  const visit = (node, prefix) => {
    if (!ts.isObjectLiteralExpression(node)) {
      return
    }
    const seen = new Set()
    for (const property of node.properties) {
      if (!ts.isPropertyAssignment(property)) {
        continue
      }
      const name = property.name.text
      const key = prefix ? `${prefix}.${name}` : name
      if (seen.has(name)) {
        const { line } = sourceFile.getLineAndCharacterOfPosition(property.getStart(sourceFile))
        duplicates.push(`${fileName}:${line + 1} ${key}`)
      }
      seen.add(name)
      visit(property.initializer, key)
    }
  }
  for (const statement of sourceFile.statements) {
    visit(statement.expression, '')
  }
  return duplicates
}

async function readCatalogFile(catalogPath) {
  const text = await fs.readFile(catalogPath, 'utf8')
  const duplicates = collectDuplicateCatalogKeys(path.basename(catalogPath), text)
  if (duplicates.length > 0) {
    console.error('Localization catalog has duplicate keys; JSON keeps only the last value.')
    console.error('')
    console.error(duplicates.map((duplicate) => `- ${duplicate}`).join('\n'))
    return undefined
  }
  return JSON.parse(text)
}

function verifyLocaleCatalog(enCatalog, localeName, localeCatalog) {
  const { enEntries, localeEntries, missingInLocale, extraInLocale, interpolationMismatches } =
    collectLocaleParityIssues(enCatalog, localeCatalog, localeName)
  const genericTermRegressions = collectGenericTermRegressions(enEntries, localeEntries, localeName)
  const glossaryViolations = collectGlossaryViolations(localeEntries, localeName)

  // Feature PRs own English declarations; missing target translations use i18next fallback until localization supplies them.
  console.log(
    `${localeName}.json coverage: ${enEntries.size - missingInLocale.length}/${enEntries.size} translated, ${missingInLocale.length} missing.`
  )

  if (
    extraInLocale.length > 0 ||
    interpolationMismatches.length > 0 ||
    genericTermRegressions.length > 0 ||
    glossaryViolations.length > 0
  ) {
    console.error(`Locale catalog validation failed for ${localeName}.json.`)
    if (extraInLocale.length > 0) {
      console.error('')
      console.error(formatMissingKeys('extra', extraInLocale.slice(0, 20)))
      if (extraInLocale.length > 20) {
        console.error(`...and ${extraInLocale.length - 20} more extra keys`)
      }
    }
    if (interpolationMismatches.length > 0) {
      console.error('')
      console.error(
        formatMissingKeys('interpolation mismatch', interpolationMismatches.slice(0, 20))
      )
      if (interpolationMismatches.length > 20) {
        console.error(`...and ${interpolationMismatches.length - 20} more interpolation mismatches`)
      }
    }
    reportGlossaryProblems(localeName, genericTermRegressions, glossaryViolations)
    return 1
  }

  console.log(`Verified ${localeEntries.size} existing ${localeName}.json entries.`)
  return 0
}

function parseArgs(argv) {
  const pluginCatalogs = []
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index]
    if (argument === '--plugin-catalog') {
      const catalogPath = argv[index + 1]
      if (!catalogPath || catalogPath.startsWith('--')) {
        throw new Error('--plugin-catalog requires a JSON catalog path')
      }
      pluginCatalogs.push(catalogPath)
      index += 1
    } else if (argument.startsWith('--plugin-catalog=')) {
      pluginCatalogs.push(argument.slice('--plugin-catalog='.length))
    }
  }
  return {
    fix: argv.includes('--fix'),
    pluginCatalogs,
    surface: readLocalizationSurface(argv)
  }
}

async function reportPluginCatalog(root, catalog, pluginCatalogPath) {
  const resolvedPath = path.resolve(root, pluginCatalogPath)
  let pluginCatalog
  try {
    pluginCatalog = JSON.parse(await fs.readFile(resolvedPath, 'utf8'))
  } catch (error) {
    console.error(
      `Could not read plugin catalog ${normalizePath(root, resolvedPath)}: ${error instanceof Error ? error.message : String(error)}`
    )
    return 1
  }
  const { enEntries, localeEntries, missingInLocale, extraInLocale, interpolationMismatches } =
    collectLocaleParityIssues(catalog, pluginCatalog)
  const translated = enEntries.size - missingInLocale.length - interpolationMismatches.length
  const coverage = enEntries.size === 0 ? 100 : (translated / enEntries.size) * 100
  console.log(
    `Plugin catalog ${normalizePath(root, resolvedPath)}: ${translated}/${enEntries.size} core keys (${coverage.toFixed(1)}% coverage), ${localeEntries.size} catalog entries.`
  )
  if (missingInLocale.length > 0) {
    console.log(formatMissingKeys('missing', missingInLocale.slice(0, 20)))
    if (missingInLocale.length > 20) {
      console.log(`...and ${missingInLocale.length - 20} more missing keys`)
    }
  }
  if (extraInLocale.length > 0) {
    console.log(formatMissingKeys('extra', extraInLocale.slice(0, 20)))
  }
  if (interpolationMismatches.length > 0) {
    console.log(formatMissingKeys('interpolation mismatch', interpolationMismatches.slice(0, 20)))
  }
  // Missing plugin translation can fall back; mismatched variables in present value can mislead or break UI.
  return interpolationMismatches.length > 0 ? 1 : 0
}

export async function collectLocalizationReferences(root, roots = LOCALIZATION_SOURCE_ROOTS) {
  const sourceRoots = roots.map((sourceRoot) => path.join(root, sourceRoot))
  const references = []

  for (const sourceRoot of sourceRoots) {
    const files = await collectSourceFiles(root, sourceRoot)
    for (const filePath of files) {
      references.push(
        ...collectLocalizationKeyReferences(filePath, await fs.readFile(filePath, 'utf8'), root)
      )
    }
  }

  return references
}

function hasKeyOrPluralBase(entries, key) {
  if (entries.has(key)) {
    return true
  }
  if (PLURAL_SUFFIX_RE.test(key)) {
    return entries.has(key.replace(PLURAL_SUFFIX_RE, ''))
  }
  return false
}

function reportKeyList(heading, label, keys) {
  console.error(heading)
  console.error(formatMissingKeys(label, keys.slice(0, 30)))
  if (keys.length > 30) {
    console.error(`...and ${keys.length - 30} more`)
  }
}

export async function readPelagoOverlayCatalogs(root) {
  const overlayDir = path.join(root, PELAGO_OVERLAY_DIR)
  const paths = {
    en: path.join(overlayDir, 'pelago-en.json'),
    zh: path.join(overlayDir, 'pelago-zh.json'),
    zhHant: path.join(overlayDir, 'pelago-zh-Hant.json')
  }
  try {
    await fs.access(paths.en)
  } catch {
    return null
  }
  const [en, zh, zhHant] = await Promise.all([
    readCatalogFile(paths.en),
    readCatalogFile(paths.zh),
    readCatalogFile(paths.zhHant)
  ])
  return { en, zh, zhHant }
}

/** Strict 3-locale parity & static source-coverage gate across pelago-{en,zh,zh-Hant}.json and base catalogs. */
export function verifyPelagoOverlayCatalogs({
  baseEnCatalog,
  baseZhCatalog,
  baseZhHantCatalog,
  pelagoEnCatalog,
  pelagoZhCatalog,
  pelagoZhHantCatalog,
  references = []
}) {
  if (!pelagoEnCatalog || !pelagoZhCatalog || !pelagoZhHantCatalog) {
    console.error('Pelago overlay catalogs failed to load (duplicate or invalid JSON).')
    return 1
  }
  for (const [fileName, overlay] of [
    ['pelago-en.json', pelagoEnCatalog],
    ['pelago-zh.json', pelagoZhCatalog],
    ['pelago-zh-Hant.json', pelagoZhHantCatalog]
  ]) {
    const dottedRootKeys = Object.keys(overlay).filter((key) => key.includes('.'))
    if (dottedRootKeys.length > 0) {
      reportKeyList(
        `${fileName} has flat dotted root keys; write them as nested objects:`,
        'dotted root',
        dottedRootKeys
      )
      return 1
    }
  }

  const pEn = flattenCatalogEntries(pelagoEnCatalog)
  const pZh = flattenCatalogEntries(pelagoZhCatalog)
  const pHant = flattenCatalogEntries(pelagoZhHantCatalog)
  const bEn = flattenCatalogEntries(baseEnCatalog ?? {})
  const bZh = flattenCatalogEntries(baseZhCatalog ?? {})
  const bHant = flattenCatalogEntries(baseZhHantCatalog ?? {})

  const mergedEn = new Map([...bEn, ...pEn])
  const mergedZh = new Map([...bZh, ...pZh])
  const mergedHant = new Map([...bHant, ...pHant])

  let failed = false

  // 1. Exact key parity between pelago-zh.json and pelago-zh-Hant.json.
  const zhMissingInHant = [...pZh.keys()].filter((k) => !pHant.has(k)).sort()
  const hantExtraVsZh = [...pHant.keys()].filter((k) => !pZh.has(k)).sort()
  if (zhMissingInHant.length > 0) {
    reportKeyList(
      'pelago-zh-Hant.json is missing keys present in pelago-zh.json:',
      'missing in pelago-zh-Hant',
      zhMissingInHant
    )
    failed = true
  }
  if (hantExtraVsZh.length > 0) {
    reportKeyList(
      'pelago-zh.json is missing keys present in pelago-zh-Hant.json:',
      'missing in pelago-zh',
      hantExtraVsZh
    )
    failed = true
  }

  // 2. Every key in pelago-en.json must exist in both pelago-zh.json and pelago-zh-Hant.json.
  const enMissingInZh = [...pEn.keys()].filter((k) => !pZh.has(k)).sort()
  const enMissingInHant = [...pEn.keys()].filter((k) => !pHant.has(k)).sort()
  if (enMissingInZh.length > 0) {
    reportKeyList(
      'pelago-zh.json is missing keys present in pelago-en.json:',
      'missing in pelago-zh',
      enMissingInZh
    )
    failed = true
  }
  if (enMissingInHant.length > 0) {
    reportKeyList(
      'pelago-zh-Hant.json is missing keys present in pelago-en.json:',
      'missing in pelago-zh-Hant',
      enMissingInHant
    )
    failed = true
  }

  // 3. Exact 3-way key parity for all `pelago.*` namespace keys across pelago-{en,zh,zh-Hant}.json.
  const zhPelagoMissingInEn = [...pZh.keys()]
    .filter((k) => k.startsWith('pelago.') && !pEn.has(k))
    .sort()
  if (zhPelagoMissingInEn.length > 0) {
    reportKeyList(
      'pelago-en.json is missing pelago.* keys present in pelago-zh.json:',
      'missing in pelago-en',
      zhPelagoMissingInEn
    )
    failed = true
  }

  // 4. Every static t('pelago....') reference in source must exist in all three overlays,
  //    and every static t('ztc....') reference must exist in pelago-zh.json & pelago-zh-Hant.json.
  const missingSourcePelagoEn = []
  const missingSourcePelagoZh = []
  const missingSourcePelagoHant = []
  const missingSourceZtcZh = []
  const missingSourceZtcHant = []
  const seenMissing = new Set()
  for (const ref of references) {
    if (ref.key.startsWith('pelago.')) {
      if (!hasKeyOrPluralBase(pEn, ref.key) && !seenMissing.has(`en:${ref.key}`)) {
        seenMissing.add(`en:${ref.key}`)
        missingSourcePelagoEn.push(ref)
      }
      if (!hasKeyOrPluralBase(pZh, ref.key) && !seenMissing.has(`zh:${ref.key}`)) {
        seenMissing.add(`zh:${ref.key}`)
        missingSourcePelagoZh.push(ref)
      }
      if (!hasKeyOrPluralBase(pHant, ref.key) && !seenMissing.has(`hant:${ref.key}`)) {
        seenMissing.add(`hant:${ref.key}`)
        missingSourcePelagoHant.push(ref)
      }
    } else if (ref.key.startsWith('ztc.')) {
      if (!hasKeyOrPluralBase(pZh, ref.key) && !seenMissing.has(`zh:${ref.key}`)) {
        seenMissing.add(`zh:${ref.key}`)
        missingSourceZtcZh.push(ref)
      }
      if (!hasKeyOrPluralBase(pHant, ref.key) && !seenMissing.has(`hant:${ref.key}`)) {
        seenMissing.add(`hant:${ref.key}`)
        missingSourceZtcHant.push(ref)
      }
    }
  }
  if (missingSourcePelagoEn.length > 0) {
    console.error('Source pelago.* keys missing from pelago-en.json:')
    console.error(formatMissingReferences(missingSourcePelagoEn))
    failed = true
  }
  if (missingSourcePelagoZh.length > 0) {
    console.error('Source pelago.* keys missing from pelago-zh.json:')
    console.error(formatMissingReferences(missingSourcePelagoZh))
    failed = true
  }
  if (missingSourcePelagoHant.length > 0) {
    console.error('Source pelago.* keys missing from pelago-zh-Hant.json:')
    console.error(formatMissingReferences(missingSourcePelagoHant))
    failed = true
  }
  if (missingSourceZtcZh.length > 0) {
    console.error('Source ztc.* keys missing from pelago-zh.json:')
    console.error(formatMissingReferences(missingSourceZtcZh))
    failed = true
  }
  if (missingSourceZtcHant.length > 0) {
    console.error('Source ztc.* keys missing from pelago-zh-Hant.json:')
    console.error(formatMissingReferences(missingSourceZtcHant))
    failed = true
  }

  // 5. Merged 3-locale leaf coverage & interpolation placeholder parity.
  const mergedEnMissingZh = [...mergedEn.keys()].filter((k) => !mergedZh.has(k)).sort()
  const mergedEnMissingHant = [...mergedEn.keys()].filter((k) => !mergedHant.has(k)).sort()
  if (mergedEnMissingZh.length > 0) {
    reportKeyList(
      'Merged zh catalog (locales/zh.json + pelago-zh.json) is missing English keys:',
      'missing in merged zh',
      mergedEnMissingZh
    )
    failed = true
  }
  if (mergedEnMissingHant.length > 0) {
    reportKeyList(
      'Merged zh-Hant catalog (locales/zh-Hant.json + pelago-zh-Hant.json) is missing English keys:',
      'missing in merged zh-Hant',
      mergedEnMissingHant
    )
    failed = true
  }

  const placeholderMismatches = []
  for (const [key, zhValue] of pZh) {
    const zhVars = collectInterpolationVariables(zhValue).join('|')
    if (pHant.has(key)) {
      const hantVars = collectInterpolationVariables(pHant.get(key)).join('|')
      if (zhVars !== hantVars) {
        placeholderMismatches.push(`zh vs zh-Hant: ${key}`)
      }
    }
    if (mergedEn.has(key)) {
      const enVars = collectInterpolationVariables(mergedEn.get(key)).join('|')
      if (enVars !== zhVars) {
        placeholderMismatches.push(`en vs zh: ${key}`)
      }
    }
  }
  if (placeholderMismatches.length > 0) {
    reportKeyList(
      'Pelago overlay interpolation placeholder mismatches:',
      'placeholder mismatch',
      placeholderMismatches
    )
    failed = true
  }

  if (failed) {
    return 1
  }
  const pelagoKeyCount = [...pEn.keys()].filter((k) => k.startsWith('pelago.')).length
  console.log(
    `Verified Pelago 3-locale overlay parity: ${pelagoKeyCount} pelago.* keys across en/zh/zh-Hant, ${pZh.size} zh/zh-Hant overlay entries, ${mergedEn.size} merged en->zh/zh-Hant keys.`
  )
  return 0
}

export async function main(
  root = process.cwd(),
  options = parseArgs(process.argv.slice(2)),
  sharedReferences
) {
  const surface = options.surface ?? LOCALIZATION_SURFACES.desktop
  const isDesktopSurface = surface === LOCALIZATION_SURFACES.desktop
  const localesDir = path.join(root, surface.localesDir)
  const catalogPath = path.join(localesDir, 'en.json')
  const enCatalogLabel = normalizePath(root, catalogPath)
  const catalog = await readCatalogFile(catalogPath)
  if (catalog === undefined) {
    return 1
  }
  const pelagoOverlays = isDesktopSurface ? await readPelagoOverlayCatalogs(root) : null
  const pluginCatalogs = options.pluginCatalogs ?? []
  if (pluginCatalogs.length > 0) {
    if (options.fix) {
      console.error('--fix cannot be combined with --plugin-catalog')
      return 1
    }
    for (const pluginCatalogPath of pluginCatalogs) {
      const result = await reportPluginCatalog(root, catalog, pluginCatalogPath)
      if (result !== 0) {
        return result
      }
    }
    return 0
  }
  if (reportDottedCatalogKeys('en.json', catalog) !== 0) {
    return 1
  }
  let catalogKeys = new Set(flattenCatalogKeys(catalog))
  if (pelagoOverlays?.en && pelagoOverlays?.zh) {
    for (const key of flattenCatalogKeys(pelagoOverlays.en)) {
      catalogKeys.add(key)
    }
    for (const key of flattenCatalogKeys(pelagoOverlays.zh)) {
      catalogKeys.add(key)
    }
  }
  const references =
    sharedReferences ?? (await collectLocalizationReferences(root, surface.sourceRoots))

  // Why: runs before --fix so an ambiguous key never gets its first sentence written to en.json.
  if (reportReusedFallbackKeys(references, Boolean(pelagoOverlays))) {
    return 1
  }

  const missing = references.filter((reference) => !hasKeyOrPluralBase(catalogKeys, reference.key))
  if (missing.length > 0) {
    const missingFallbacks = referencesMissingFallbacks(missing)
    if (options.fix && missingFallbacks.length === 0) {
      const added = applyMissingEnglishEntries(catalog, missing)
      await fs.writeFile(catalogPath, `${JSON.stringify(catalog, null, 2)}\n`, 'utf8')
      catalogKeys = new Set(flattenCatalogKeys(catalog))
      console.log(`Added ${added} missing localization key(s) to en.json.`)
    } else {
      if (options.fix && missingFallbacks.length > 0) {
        console.error('Some missing localization keys do not have string fallbacks to bootstrap.')
        console.error('')
        console.error(formatMissingReferences(missingFallbacks))
        return 1
      }
      console.error(`Localization keys are missing from ${enCatalogLabel}.`)
      console.error('')
      console.error(formatMissingReferences(missing))
      console.error('')
      console.error(`Run \`${surface.syncCatalogCommand}\` to add keys with string fallbacks.`)
      return 1
    }
  }

  const remainingMissing = references.filter(
    (reference) => !hasKeyOrPluralBase(catalogKeys, reference.key)
  )
  if (remainingMissing.length > 0) {
    console.error(`Localization keys are missing from ${enCatalogLabel}.`)
    console.error('')
    console.error(formatMissingReferences(remainingMissing))
    return 1
  }

  const inconsistentFallbackVariables = collectInconsistentFallbackVariables(
    references,
    Boolean(pelagoOverlays)
  )
  if (inconsistentFallbackVariables.length > 0) {
    console.error('Localization keys are used with inconsistent interpolation placeholders.')
    console.error('')
    console.error(formatFallbackReferenceGroups(inconsistentFallbackVariables))
    return 1
  }

  console.log(`Verified ${references.length} localization key references against en.json.`)

  const localeFiles = (await fs.readdir(localesDir))
    .filter(
      (fileName) =>
        fileName.endsWith('.json') &&
        fileName !== 'en.json' &&
        !fileName.startsWith('.') &&
        !fileName.includes('-catalog-cache')
    )
    .sort()

  let baseZhCatalog
  let baseZhHantCatalog

  for (const fileName of localeFiles) {
    const localeName = fileName.replace(/\.json$/, '')
    const localeCatalogPath = path.join(localesDir, fileName)
    let localeCatalog = await readCatalogFile(localeCatalogPath)
    if (localeCatalog === undefined || reportDottedCatalogKeys(fileName, localeCatalog) !== 0) {
      return 1
    }
    if (surface.fillsPluralForms) {
      const plural = await syncLocalePluralForms(localeCatalogPath, localeCatalog, options.fix)
      if (!plural.ok) {
        console.error(
          `Run \`${surface.syncCatalogCommand}\` to copy them from each \`_other\` form.`
        )
        return 1
      }
      localeCatalog = plural.catalog
    }
    if (localeName === 'zh') {
      baseZhCatalog = localeCatalog
    } else if (localeName === 'zh-Hant') {
      baseZhHantCatalog = localeCatalog
    }
    const exitCode = verifyLocaleCatalog(catalog, localeName, localeCatalog)
    if (exitCode !== 0) {
      console.error('')
      console.error('Fix or retire the existing target entry in a localization PR.')
      return exitCode
    }
  }

  if (pelagoOverlays) {
    const overlayExitCode = verifyPelagoOverlayCatalogs({
      baseEnCatalog: catalog,
      baseZhCatalog,
      baseZhHantCatalog,
      pelagoEnCatalog: pelagoOverlays.en,
      pelagoZhCatalog: pelagoOverlays.zh,
      pelagoZhHantCatalog: pelagoOverlays.zhHant,
      references
    })
    if (overlayExitCode !== 0) {
      return overlayExitCode
    }
  }

  return 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exit(await main())
}
