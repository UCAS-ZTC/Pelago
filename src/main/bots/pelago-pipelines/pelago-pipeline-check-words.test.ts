// What the owner reads when a check of a workflow did not pass: the real checks, worded with the real catalogs.
import { describe, expect, it, vi } from 'vitest'
import en from '../../../shared/i18n/pelago-en.json'
import zhHant from '../../../shared/i18n/pelago-zh-Hant.json'
import zh from '../../../shared/i18n/pelago-zh.json'
import { createOrcaI18n } from '../../../shared/i18n/orca-i18n-instance'
import type { MessageTranslate } from '../../../shared/ztc-bots/pelago-message-translate'
import type {
  PelagoPipelineGateResult,
  PelagoPipelineGateSpec
} from '../../../shared/ztc-bots/pelago-pipeline-contract'
import { workflowCheckReason } from '../../../shared/ztc-bots/pelago-pipeline-feedback-words'
import { formatLocalizedGateReason } from '../../../shared/ztc-bots/pelago-pipeline-gate-reason-messages'
import { formatLocalizedPipelineRunError } from '../../../shared/ztc-bots/pelago-pipeline-run-error-messages'
import type {
  PelagoVerificationSummary,
  PelagoVerifiedArtifactSummary
} from '../../../shared/ztc-bots/pelago-verified-artifact-contract'
import type { ZtcEventCondition } from '../../../shared/ztc-events/ztc-event-types'
import { evaluatePipelineGate } from './pelago-pipeline-gates'

vi.mock('../../pelago-direct/pelago-direct-model-catalog', () => ({
  collectActiveModelFabricVaultSecrets: vi.fn(async () => ['hidden-word'])
}))

const CATALOGS = { en, zh, 'zh-Hant': zhHant }

function translateIn(language: keyof typeof CATALOGS): MessageTranslate {
  const { i18n, translate } = createOrcaI18n({
    loadCatalog: () => undefined,
    englishResources: en
  })
  i18n.addResourceBundle(language, 'translation', CATALOGS[language])
  void i18n.changeLanguage(language)
  return translate
}

const T = { en: translateIn('en'), zh: translateIn('zh'), hant: translateIn('zh-Hant') }

/** Words of programs that must never reach the owner. */
const MACHINE_WORDS =
  /grounding|[a-z]Count|[a-z]Claims|schemaValid|verdict|JSON|output\.|prev\.|steps\.|verification|Shell gate|\{\{|undefined|null|[<>=]/

function summary(patch: Partial<PelagoVerificationSummary>): PelagoVerifiedArtifactSummary {
  const verification: PelagoVerificationSummary = {
    totalClaims: 5,
    groundedCount: 4,
    exactCount: 4,
    fuzzyCount: 0,
    ungroundedCount: 1,
    groundingRate: 0.8,
    schemaValid: true,
    verdict: 'partial',
    ungroundedTexts: [],
    ...patch
  }
  return { artifactId: 'art_1', verification } as PelagoVerifiedArtifactSummary
}

async function check(
  gate: PelagoPipelineGateSpec,
  options: {
    found?: Partial<PelagoVerificationSummary>
    prev?: Record<string, unknown>
    shell?: { exitCode: number | null; stderr?: string; timedOut?: boolean }
    stale?: 'stale' | 'missing'
  } = {}
): Promise<PelagoPipelineGateResult> {
  return evaluatePipelineGate(
    {
      getArtifact: async () => ({ sources: [{ label: 'report.pdf' }] }) as never,
      getManyArtifactSummaries: async () => [summary(options.found ?? {})],
      checkSourceFreshness: async () => [{ sourceIndex: 0, status: options.stale ?? 'fresh' }] as never,
      runShell: async () => ({ stdout: '', stderr: '', timedOut: false, exitCode: 0, ...options.shell })
    },
    {
      gate,
      evalRoot: { prev: options.prev ?? {}, output: options.prev ?? {}, input: {} },
      prevStepArtifactIds: ['art_1'],
      runArtifactIds: [],
      runId: 'run-1',
      fallbackCwd: process.cwd(),
      allowedRoots: [process.cwd()]
    }
  )
}

function expectWords(
  result: PelagoPipelineGateResult,
  words: { zh: string; en: string; hant?: string }
): void {
  expect(result.passed).toBe(false)
  expect(formatLocalizedGateReason(T.zh, result)).toBe(words.zh)
  expect(formatLocalizedGateReason(T.en, result)).toBe(words.en)
  if (words.hant) {
    expect(formatLocalizedGateReason(T.hant, result)).toBe(words.hant)
  }
  for (const t of Object.values(T)) {
    expect(formatLocalizedGateReason(t, result)).not.toMatch(MACHINE_WORDS)
  }
}

describe('a source check that did not pass', () => {
  const no = { zh: '出处核对没有通过：', en: 'Source check did not pass: ', hant: '出處核對沒有通過：' }

  it.each<[string, PelagoPipelineGateSpec, Parameters<typeof check>[1], { zh: string; en: string; hant?: string }]>([
    [
      'share and number say one thing once',
      { kind: 'grounding', minGroundingRate: 1, maxUngroundedCount: 0, requiredVerdict: 'verified' },
      {},
      {
        zh: '5 条里有 1 条和原文对不上',
        en: '1 of 5 claims does not match the source',
        hant: '5 條裡有 1 條和原文對不上'
      }
    ],
    [
      'the share that was asked for',
      { kind: 'grounding', minGroundingRate: 0.875 },
      { found: { groundedCount: 3, ungroundedCount: 2, groundingRate: 0.6 } },
      {
        zh: '5 条里有 2 条和原文对不上（至少要有 87.5% 对得上）',
        en: '2 of 5 claims do not match the source (at least 87.5% must match)'
      }
    ],
    [
      'the number that was allowed',
      { kind: 'grounding', maxUngroundedCount: 1 },
      { found: { groundedCount: 2, ungroundedCount: 3, groundingRate: 0.4 } },
      {
        zh: '5 条里有 3 条和原文对不上（最多允许 1 条）',
        en: '3 of 5 claims do not match the source (at most 1 allowed)'
      }
    ],
    [
      'the verdict alone',
      { kind: 'grounding', requiredVerdict: 'verified' },
      {},
      { zh: '5 条里有 1 条和原文对不上', en: '1 of 5 claims does not match the source' }
    ],
    [
      'too few claims',
      { kind: 'grounding', minTotalClaims: 8 },
      {},
      { zh: '只有 5 条内容，至少要 8 条', en: 'only 5 claims were found, at least 8 are needed' }
    ],
    [
      'no claims at all',
      { kind: 'grounding', minGroundingRate: 0.9 },
      { found: { totalClaims: 0, groundedCount: 0, ungroundedCount: 0, groundingRate: 0, verdict: 'unverified' } },
      { zh: '没有可以核对的内容', en: 'there was nothing to check' }
    ],
    [
      'a wrong format',
      { kind: 'grounding', requiredVerdict: 'verified' },
      { found: { groundedCount: 5, ungroundedCount: 0, groundingRate: 1, schemaValid: false } },
      { zh: '结果的格式不符合要求', en: 'the result does not have the required format' }
    ],
    [
      'a source that was changed',
      { kind: 'grounding', requireFreshSources: true },
      { stale: 'stale' },
      { zh: '原文件后来改过：report.pdf', en: 'the source was changed later: report.pdf' }
    ],
    [
      'a source that is gone',
      { kind: 'grounding', requireFreshSources: true },
      { stale: 'missing' },
      { zh: '原文件找不到了：report.pdf', en: 'the source can no longer be found: report.pdf' }
    ]
  ])('%s', async (_name, gate, options, words) => {
    expectWords(await check(gate, options), {
      zh: no.zh + words.zh,
      en: no.en + words.en,
      ...(words.hant ? { hant: no.hant + words.hant } : {})
    })
  })

  it('reads the text an older run has stored', () => {
    const old = (detail: string, t = T.zh): string =>
      formatLocalizedGateReason(t, {
        reason: `Grounding gate missed: ${detail}`,
        reasonCode: 'grounding_failed',
        reasonParams: { detail }
      })
    expect(old('groundingRate 0.80 < 1.00; ungroundedCount 1 > 0')).toBe(
      '出处核对没有通过：5 条里有 1 条和原文对不上'
    )
    expect(old('groundingRate 0.80 < 1.00; ungroundedCount 1 > 0', T.en)).toBe(
      'Source check did not pass: 1 of 5 claims does not match the source'
    )
    // 0.99 fits many totals, so none is claimed.
    expect(old('groundingRate 0.99 < 1.00; ungroundedCount 1 > 0')).toBe(
      '出处核对没有通过：有 1 条和原文对不上'
    )
    expect(old('groundingRate 0.50 < 0.90')).toBe(
      '出处核对没有通过：只有 50% 和原文对得上（至少要有 90% 对得上）'
    )
    expect(
      old('verdict "partial" !== "verified"; stale sources: a, b.pdf (stale), art_9 (missing)')
    ).toBe('出处核对没有通过：有些内容和原文对不上；原文件后来改过：a, b.pdf；有原文件找不到了')
    expect(
      formatLocalizedPipelineRunError(
        T.zh,
        'Gate "逐条核对原文" failed: Grounding gate missed: groundingRate 0.80 < 1.00; ungroundedCount 1 > 0'
      )
    ).toBe('「逐条核对原文」没有通过：出处核对没有通过：5 条里有 1 条和原文对不上')
  })
})

describe('a condition on the result that did not hold', () => {
  const bad = { zh: '结果不符合要求：', en: 'The result did not meet the conditions: ' }
  const prev = { score: 70, status: 'draft', tags: ['a'], ready: false, summary: 'short text', ok: false }

  it.each<[ZtcEventCondition, string, string]>([
    [{ path: 'output.score', op: '>=', value: 90 }, '「score」至少要 90（现在是 70）', '“score” must be at least 90 (it is 70)'],
    [{ path: 'output.score', op: '>', value: 90 }, '「score」必须大于 90（现在是 70）', '“score” must be more than 90 (it is 70)'],
    [{ path: 'output.score', op: '<=', value: 10 }, '「score」最多只能 10（现在是 70）', '“score” must be at most 10 (it is 70)'],
    [{ path: '$.score', op: '<', value: 10 }, '「score」必须小于 10（现在是 70）', '“score” must be less than 10 (it is 70)'],
    [{ path: 'prev.status', op: '=', value: 'final' }, '「status」必须是“final”（现在是 draft）', '“status” must be “final” (it is draft)'],
    [{ path: 'prev.status', op: '!=', value: 'draft' }, '「status」不能是“draft”', '“status” must not be “draft”'],
    [{ path: 'prev.status', op: 'in', value: ['ok', 'done'] }, '「status」必须是其中之一：ok, done（现在是 draft）', '“status” must be one of these: ok, done (it is draft)'],
    [{ path: 'prev.status', op: 'not_in', value: ['draft', 'old'] }, '「status」不能是其中任何一个：draft, old（现在是 draft）', '“status” must be none of these: draft, old (it is draft)'],
    [{ path: 'prev.summary', op: 'contains', value: 'risk' }, '结果正文里必须有“risk”（现在是 short text）', 'the result must contain “risk” (it is short text)'],
    [{ path: 'prev.tags', op: 'contains', value: 'b' }, '「tags」里必须有“b”', '“tags” must contain “b”'],
    [{ path: 'prev.status', op: 'startsWith', value: 'v' }, '「status」必须以“v”开头（现在是 draft）', '“status” must start with “v” (it is draft)'],
    [{ path: 'prev.status', op: 'matches', value: '^v[0-9]+$' }, '「status」的写法不符合要求（现在是 draft）', '“status” does not have the required form (it is draft)'],
    [{ path: 'prev.owner', op: 'exists' }, '缺少「owner」', '“owner” is missing'],
    [{ path: 'prev.status', op: '!exists' }, '「status」必须是空的（现在是 draft）', '“status” must be empty (it is draft)'],
    [{ path: 'prev.owner', op: '=', value: 'me' }, '缺少「owner」', '“owner” is missing'],
    [{ path: 'prev.ready', op: '=', value: true }, '「ready」必须是“是”（现在是 否）', '“ready” must be “yes” (it is no)'],
    [{ path: 'output.ok', op: '=', value: true }, '没有标为合格', 'it was not marked as passed'],
    [
      { all: [{ path: 'output.score', op: '>=', value: 90 }, { path: 'prev.tags', op: 'exists' }, { path: 'prev.owner', op: 'exists' }] },
      '「score」至少要 90（现在是 70）；缺少「owner」',
      '“score” must be at least 90 (it is 70); “owner” is missing'
    ],
    [
      { any: [{ path: 'output.score', op: '>=', value: 90 }, { path: 'prev.owner', op: 'exists' }] },
      '至少要满足一条：「score」至少要 90（现在是 70）；缺少「owner」',
      'at least one of these is needed: “score” must be at least 90 (it is 70); “owner” is missing'
    ]
  ])('%j', async (condition, zhWords, enWords) => {
    expectWords(await check({ kind: 'json_path', condition }, { prev }), {
      zh: bad.zh + zhWords,
      en: bad.en + enWords
    })
  })

  it('names the missing fields without the path in front of them', async () => {
    const condition: ZtcEventCondition = { path: 'prev.score', op: 'exists' }
    expectWords(
      await check({ kind: 'json_path', condition, requiredKeys: ['prev.owner', 'steps.step-1-review.passed'] }, { prev }),
      { zh: '结果里缺少：「owner」, 是否合格', en: 'Missing in the result: “owner”, whether it passed' }
    )
  })

  it('keeps the text for the model, and no secret in the record', async () => {
    const result = await check(
      { kind: 'json_path', condition: { path: 'prev.note', op: '=', value: 'x' } },
      { prev: { note: 'hidden-word' } }
    )
    expect(result.reason).toBe('JSON condition evaluated to false.')
    expect(JSON.stringify(result.failedConditions)).not.toContain('hidden-word')
  })

  it('reads the text an older run has stored', () => {
    expect(formatLocalizedGateReason(T.zh, { reason: 'JSON condition evaluated to false.', reasonCode: 'json_failed' })).toBe(
      '结果不符合要求，检查未通过。'
    )
    expect(formatLocalizedGateReason(T.zh, { reason: 'Missing required keys: prev.owner' })).toBe('结果里缺少：「owner」')
  })
})

describe('a command that did not pass', () => {
  const gate: PelagoPipelineGateSpec = { kind: 'shell', command: 'npm test', timeoutMs: 30_000 }

  it.each<[string, NonNullable<Parameters<typeof check>[1]>['shell'], string, string]>([
    ['with output', { exitCode: 1, stderr: '2 tests failed' }, '检查命令没通过：2 tests failed', 'Check command failed: 2 tests failed'],
    ['without output', { exitCode: 1 }, '检查命令没通过。', 'Check command failed.'],
    ['too slow', { exitCode: null, timedOut: true }, '检查命令超过 30 秒没有做完，已停止。', 'The check command was stopped: it was not finished after 30 s.'],
    ['could not start', { exitCode: null }, '检查命令没能运行。', 'The check command could not be run.']
  ])('%s, from the facts and from the stored text', async (_name, shell, zhWords, enWords) => {
    const result = await check(gate, { shell })
    expectWords(result, { zh: zhWords, en: enWords })
    expect(formatLocalizedGateReason(T.zh, { reason: result.reason })).toBe(zhWords)
    expect(workflowCheckReason(result.reason, T.en)).toBe(enWords)
  })
})

describe('why work went back', () => {
  const stored =
    'Grounding gate missed: groundingRate 0.80 < 1.00; ungroundedCount 1 > 0  Ungrounded claims to fix: 营业额比 11 月增长 81.5%。 (the claim says "81.5%", the source says "18.5%")'

  it('says it in the language of the window, also from the stored text alone', () => {
    expect(workflowCheckReason(stored, T.zh)).toBe(
      '出处核对没有通过：5 条里有 1 条和原文对不上。没有找到出处的内容：营业额比 11 月增长 81.5%。（陈述写的是 81.5%，原文写的是 18.5%）'
    )
    expect(workflowCheckReason(stored, T.en)).toBe(
      'Source check did not pass: 1 of 5 claims does not match the source. No source was found for: 营业额比 11 月增长 81.5%。 (The claim says 81.5%, the source says 18.5%)'
    )
    expect(formatLocalizedPipelineRunError(T.zh, `Loop "核对" exhausted 2 iterations: ${stored}`)).not.toMatch(
      MACHINE_WORDS
    )
  })

  it('words the fixed sentences of the host and keeps the words of people', () => {
    expect(workflowCheckReason('Loop exit condition not yet satisfied after iteration 2.', T.zh)).toBe(
      '第 2 轮之后还没有达到要求。'
    )
    expect(workflowCheckReason('Owner requested another revision pass.', T.zh)).toBe('你要求再做一轮。')
    expect(workflowCheckReason('标题再短一点', T.zh)).toBe('标题再短一点')
    expect(workflowCheckReason('检查未通过：缺少结论 JSON condition evaluated to false.', T.zh)).toBe('缺少结论')
  })
})
