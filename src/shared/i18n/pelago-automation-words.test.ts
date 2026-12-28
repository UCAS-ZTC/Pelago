// The automation pages (SOP pipelines, events, guide) stay readable for people who do not write code.
import { describe, expect, it } from 'vitest'
import en from './pelago-en.json'
import zh from './pelago-zh.json'
import zhHant from './pelago-zh-Hant.json'

type Catalog = Record<string, unknown>

const INSIDER_TERMS =
  /0[- ]?token|zero[- ]?token|零\s*token|HEARTBEAT|extract_grounded|VerifiedArtifact|watchdog|circuit[- ]?br|fail-fast|heterogeneous|看门狗|看門狗|冒泡|收割|门控|門控|落地率|未落地|异构|異構|熔断|熔斷|例程|唤醒|喚醒|热更新|熱更新|返回值|回傳值|->|\|\||↻|>=|\?\[/i

/** Page texts by key prefix. Texts written for the model (prompts) are not read by people. */
const PAGE_KEYS = [
  /^pelago\.pipelines\.(bp|role|use|create|new|no[A-Z]|empty|deploy|compose|import|run[A-Z]|input|recent|filter|status|state\.|runError\.|gateReason\.)/,
  /^raceBlueprint\./,
  /^(ztc|pelago)\.events\.(?!editor\.)/,
  /^ztc\.events\.editor\.(preset|triggerLabels\.|route\.(preset|action))/,
  /^ztc\.commandCenter\.guide\./,
  /^ztc\.blueprints\.(section|applyFailed|alreadyDeployed)/
]
const MODEL_TEXT = /(Prompt|Instructions|Feedback|MemoryLine)$/
// Old keys that no page shows any more.
const UNUSED = new Set(['pelago.pipelines.bpAuditFlow', 'pelago.pipelines.bpAuditSummary'])

function pageTexts(catalog: Catalog, path = ''): [string, string][] {
  return Object.entries(catalog).flatMap(([name, value]): [string, string][] => {
    const key = path ? `${path}.${name}` : name
    if (typeof value === 'object' && value !== null) {
      return pageTexts(value as Catalog, key)
    }
    const shown =
      PAGE_KEYS.some((pattern) => pattern.test(key)) && !MODEL_TEXT.test(key) && !UNUSED.has(key)
    return shown && typeof value === 'string' ? [[key, value]] : []
  })
}

describe('automation page words', () => {
  it.each([
    ['en', en],
    ['zh', zh],
    ['zh-Hant', zhHant]
  ])('%s has no insider words', (_language, catalog) => {
    const texts = pageTexts(catalog)
    expect(texts.length).toBeGreaterThan(80)
    expect(texts.filter(([, text]) => INSIDER_TERMS.test(text))).toEqual([])
  })
})
