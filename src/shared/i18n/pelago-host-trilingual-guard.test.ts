// Long-term guard ensuring host-side user-facing text stays trilingual (en / zh / zh-Hant)
// and newly added Chinese-only literals in watched host copy directories fail CI without false-positiving on wordlists.
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { COMPANY_TOOL_WORDS } from '../../main/bots/pelago-company-tools/pelago-company-tool-words'
import { COMPANY_OVERVIEW_COPY } from '../../main/bots/pelago-org/pelago-company-overview-copy'
import { DELEGATION_PROGRESS_COPY } from '../../main/bots/pelago-org/pelago-delegation-progress-copy'
import { OWNER_WAITS_BELOW_WORDS } from '../../main/bots/pelago-org/pelago-owner-waits-below'
import { RESTART_CHECK_READINESS_COPY } from '../../main/bots/pelago-restart-check/pelago-restart-check-host-readiness-tables'
import { RESTART_CHECK_UNCHECKED_WORDS } from '../../main/bots/pelago-restart-check/pelago-restart-check-unchecked-words'
import { RESTART_CHECK_HOST_COPY } from '../../main/bots/pelago-restart-check/pelago-restart-check-host-tables'
import { pelagoDigestLabels } from '../ztc-bots/pelago-operating-digest-words'
import { SIMPLE_WORKFLOW_COPY } from '../ztc-bots/pelago-simple-workflow-copy'
import { PELAGO_SYSTEM_NOTE_WORDS } from '../ztc-bots/pelago-system-note'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const HAN_RE = /[\u3400-\u9fff]/
const PLACEHOLDER_RE = /\{\{[^}]+\}\}/g
const OBVIOUS_SIMPLIFIED_RE =
  /[\u4eec\u4e2a\u8fd9\u4e3a\u53d1\u52a8\u6001\u603b\u89c8\u52a1\u5458\u957f\u5c5e\u56e2\u961f\u5ba1\u786e\u8ba4\u5355\u8bf7\u5173\u8fd0\u8bb0\u5f55\u8d25\u89c4\u5219\u5f52\u6ca1\u8bfb\u95ee\u9879\u9875\u5904\u8fd8\u6570\u636e\u7f16\u53f7\u65f6\u95f4\u949f\u8fdb\u9a8c\u8fde\u94a5\u7f51\u8111\u8f6f\u5907\u8054\u7ea7\u8bbe\u4f59\u8fbe\u6682\u5c97\u8f6e\u542f\u9519\u7eed\u89e6\u574f\u50a8\u6863\u8230\u8d39\u9884\u590d\u5220\u72ec\u4ec5\u56f4\u5386\u5e94\u534f\u4ece\u4f17\u4f18\u4f1a\u4f1f\u4f20\u4f24\u4f26\u4f2a\u4f53\u7b80\u62a5\u6c47\u7ed9\u8be5\u5bf9\u5f00\u95ed\u89c1\u8d1d\u8f66\u9a6c\u9c7c\u9e1f\u98ce\u4e66\u4e70\u4e71\u4e89\u4ea7\u4eb2\u4ed3\u4eea\u4ef7\u65e0\u70b9\u4e0e\u6765\u7ecf\u673a\u73b0\u8bf4\u8ba9\u8bdd\u6807]/

// Watched host directories where user-facing text lives (excludes regex/wordlist modules such as pelago-grounding).
const WATCHED_HOST_DIRS = [
  'src/main/bots/pelago-org',
  'src/main/bots/pelago-restart-check',
  'src/main/bots/pelago-company-tools',
  'src/main/bots/pelago-computers'
] as const

// Explicit manifest of verified trilingual files permitted to contain CJK string literals inside WATCHED_HOST_DIRS.
// Split locale files (`-zh.ts` / `-zh-hant.ts`) are validated as pairs alongside their `-en.ts` sibling.
const VERIFIED_TRILINGUAL_INLINE_FILES = new Set<string>([
  'src/main/bots/pelago-company-tools/pelago-company-tool-words.ts',
  'src/main/bots/pelago-org/pelago-combat-memory-dedup.ts',
  'src/main/bots/pelago-org/pelago-delegation-briefing-blocks.ts',
  'src/main/bots/pelago-org/pelago-delegation-briefing-card.ts',
  'src/main/bots/pelago-org/pelago-delegation-briefing-copy.ts',
  'src/main/bots/pelago-org/pelago-delegation-progress-copy.ts',
  'src/main/bots/pelago-org/pelago-department-charter-ai.ts',
  'src/main/bots/pelago-org/pelago-operating-digest-labels.ts',
  'src/main/bots/pelago-org/pelago-operating-digest-prompt.ts',
  'src/main/bots/pelago-org/pelago-owner-waits-below.ts',
  'src/main/bots/pelago-restart-check/pelago-restart-check-host-readiness-tables.ts',
  'src/main/bots/pelago-restart-check/pelago-restart-check-host-tables.ts',
  'src/main/bots/pelago-restart-check/pelago-restart-check-unchecked-words.ts'
])

const VERIFIED_SPLIT_LOCALE_GROUPS = [
  {
    en: 'src/main/bots/pelago-org/pelago-company-overview-copy-en.ts',
    zh: 'src/main/bots/pelago-org/pelago-company-overview-copy-zh.ts',
    zhHant: 'src/main/bots/pelago-org/pelago-company-overview-copy-zh-hant.ts'
  }
] as const

const VERIFIED_SPLIT_CJK_FILES = new Set<string>(
  VERIFIED_SPLIT_LOCALE_GROUPS.flatMap((group) => [group.zh, group.zhHant])
)

/** Extracts string/template literal contents while skipping line and block comments. */
function extractStringLiterals(source: string): { line: number; value: string }[] {
  const literals: { line: number; value: string }[] = []
  let i = 0
  let line = 1
  const len = source.length
  while (i < len) {
    const ch = source[i]!
    const next = source[i + 1]
    if (ch === '\n') { line += 1; i += 1; continue }
    if (ch === '/' && next === '/') {
      i += 2
      while (i < len && source[i] !== '\n') { i += 1 }
      continue
    }
    if (ch === '/' && next === '*') {
      i += 2
      while (i < len && !(source[i] === '*' && source[i + 1] === '/')) {
        if (source[i] === '\n') { line += 1 }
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
          if (source[i + 1] === '\n') { line += 1 }
          i += 2
          continue
        }
        if (c === quote) { i += 1; break }
        if (c === '\n') { line += 1 }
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

function flattenEntries(
  node: unknown,
  prefix = '',
  out = new Map<string, string | 'fn'>()
): Map<string, string | 'fn'> {
  if (typeof node === 'string') {
    out.set(prefix, node)
    return out
  }
  if (typeof node === 'function') {
    out.set(prefix, 'fn')
    return out
  }
  if (node && typeof node === 'object' && !Array.isArray(node)) {
    for (const [k, v] of Object.entries(node)) {
      flattenEntries(v, prefix ? `${prefix}.${k}` : k, out)
    }
  }
  return out
}

function placeholdersOf(text: string): string[] {
  return [...new Set(text.match(PLACEHOLDER_RE) ?? [])].toSorted()
}

describe('Host-side trilingual copy guard', () => {
  it('verifies every registered host trilingual table has matching en, zh, and zh-Hant entries', () => {
    const tables: readonly [string, Readonly<Record<'en' | 'zh' | 'zh-Hant', unknown>>][] = [
      ['COMPANY_OVERVIEW_COPY', COMPANY_OVERVIEW_COPY],
      ['DELEGATION_PROGRESS_COPY', DELEGATION_PROGRESS_COPY],
      ['OWNER_WAITS_BELOW_WORDS', OWNER_WAITS_BELOW_WORDS],
      ['RESTART_CHECK_HOST_COPY', RESTART_CHECK_HOST_COPY],
      ['RESTART_CHECK_READINESS_COPY', RESTART_CHECK_READINESS_COPY],
      ['RESTART_CHECK_UNCHECKED_WORDS', RESTART_CHECK_UNCHECKED_WORDS],
      ['COMPANY_TOOL_WORDS', COMPANY_TOOL_WORDS],
      ['SIMPLE_WORKFLOW_COPY', SIMPLE_WORKFLOW_COPY],
      [
        'PELAGO_DIGEST_LABELS',
        {
          en: pelagoDigestLabels('en'),
          zh: pelagoDigestLabels('zh'),
          'zh-Hant': pelagoDigestLabels('zh-Hant')
        }
      ]
    ]

    for (const [name, table] of tables) {
      const enMap = flattenEntries(table.en)
      const zhMap = flattenEntries(table.zh)
      const hantMap = flattenEntries(table['zh-Hant'])
      expect([...zhMap.keys()].toSorted(), `${name} zh keys`).toEqual([...enMap.keys()].toSorted())
      expect([...hantMap.keys()].toSorted(), `${name} zh-Hant keys`).toEqual([...enMap.keys()].toSorted())

      for (const [key, enVal] of enMap) {
        const zhVal = zhMap.get(key)
        const hantVal = hantMap.get(key)
        expect(typeof zhVal, `${name}.${key} zh type`).toBe(typeof enVal)
        expect(typeof hantVal, `${name}.${key} zh-Hant type`).toBe(typeof enVal)
        if (enVal !== 'fn' && zhVal && zhVal !== 'fn' && hantVal && hantVal !== 'fn') {
          expect(placeholdersOf(zhVal), `${name}.${key} zh placeholders`).toEqual(placeholdersOf(enVal))
          expect(placeholdersOf(hantVal), `${name}.${key} zh-Hant placeholders`).toEqual(placeholdersOf(enVal))
          expect(HAN_RE.test(enVal), `${name}.${key} en contains CJK: ${enVal}`).toBe(false)
          expect(
            OBVIOUS_SIMPLIFIED_RE.test(hantVal),
            `${name}.${key} zh-Hant contains obvious Simplified chars: ${hantVal}`
          ).toBe(false)
        }
      }
    }

    for (const [id, tuple] of Object.entries(PELAGO_SYSTEM_NOTE_WORDS)) {
      const [enVal, zhVal, hantVal] = tuple
      expect(placeholdersOf(zhVal), `PELAGO_SYSTEM_NOTE_WORDS.${id} zh placeholders`).toEqual(
        placeholdersOf(enVal)
      )
      expect(placeholdersOf(hantVal), `PELAGO_SYSTEM_NOTE_WORDS.${id} zh-Hant placeholders`).toEqual(
        placeholdersOf(enVal)
      )
      expect(HAN_RE.test(enVal), `PELAGO_SYSTEM_NOTE_WORDS.${id} en contains CJK`).toBe(false)
      expect(
        OBVIOUS_SIMPLIFIED_RE.test(hantVal),
        `PELAGO_SYSTEM_NOTE_WORDS.${id} zh-Hant contains obvious Simplified chars`
      ).toBe(false)
    }
  })

  it('rejects any unlisted Chinese-only string literal inside watched host copy directories', () => {
    const violations: string[] = []

    for (const relDir of WATCHED_HOST_DIRS) {
      const fullDir = path.join(REPO_ROOT, relDir)
      for (const entry of readdirSync(fullDir, { withFileTypes: true })) {
        if (!entry.isFile() || !entry.name.endsWith('.ts')) {
          continue
        }
        if (/\.(?:test|spec|test-fixture)\.ts$/i.test(entry.name)) {
          continue
        }
        const relFile = `${relDir}/${entry.name}`
        const source = readFileSync(path.join(fullDir, entry.name), 'utf8')
        const cjkLiterals = extractStringLiterals(source).filter((lit) => HAN_RE.test(lit.value))
        if (cjkLiterals.length === 0) {
          continue
        }
        if (VERIFIED_SPLIT_CJK_FILES.has(relFile)) {
          continue
        }
        if (!VERIFIED_TRILINGUAL_INLINE_FILES.has(relFile)) {
          const first = cjkLiterals[0]!
          violations.push(
            `${relFile}:${first.line} has unlisted CJK string literal (${JSON.stringify(first.value.slice(0, 60))}); move user-facing text into a verified en/zh/zh-Hant trilingual table`
          )
          continue
        }
        // Inline trilingual files must explicitly handle zh-Hant (directly or via the 3-arg pickBriefingText helper).
        if (!source.includes('zh-Hant') && !source.includes('pickBriefingText(')) {
          violations.push(`${relFile} is in VERIFIED_TRILINGUAL_INLINE_FILES but does not handle 'zh-Hant'`)
        }
      }
    }

    // Every split locale group must keep its English file CJK-free and present.
    for (const group of VERIFIED_SPLIT_LOCALE_GROUPS) {
      const enSource = readFileSync(path.join(REPO_ROOT, group.en), 'utf8')
      const enCjk = extractStringLiterals(enSource).filter((lit) => HAN_RE.test(lit.value))
      if (enCjk.length > 0) {
        violations.push(`${group.en}:${enCjk[0]!.line} English split file contains CJK literal`)
      }
    }

    expect(violations).toEqual([])
  })
})
