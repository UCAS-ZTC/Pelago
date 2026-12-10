// High-value unit tests for the pure-TS CJK-aware WordAligner, Numeric Integrity Gate, chunker, and task mapper.
import { describe, expect, it } from 'vitest'
import { mapDelegationStatusToTaskState } from '../../shared/ztc-bots/pelago-verified-artifact-contract'
import { chunkDocumentByBoundary } from './pelago-document-chunker'
import {
  alignClaimsAgainstText,
  buildVerificationSummary,
  parseRawExtractionClaims,
  resolveAndDeduplicateSpans
} from './pelago-extraction-resolver'
import { verifyClaimsDeterministically } from './pelago-grounded-extractor'
import { alignExtractionToSource, buildSourceAlignmentIndex } from './pelago-word-aligner'

describe('pelago-word-aligner & grounding engine', () => {
  it('aligns mixed CJK/English claims with exact UTF-16 offsets and CRLF line parity', () => {
    const crlfDoc =
      '第一行标题：Q3 经营简报\r\n第二行：核心营收同比增长 18.5%，净利润达到 1,250 万元。\r\n第三行：系统负载稳定在 0.05-0.41，温度 38.8℃。'
    const spans = alignClaimsAgainstText({
      fullSourceText: crlfDoc,
      claims: [
        { extractionClass: 'metric', extractionText: '核心营收同比增长 18.5%' },
        { extractionClass: 'metric', extractionText: '净利润达到 １２５０ 万元' },
        { extractionClass: 'telemetry', extractionText: '系统负载稳定在 0.05-0.41，温度 38.8℃' }
      ]
    })

    expect(spans).toHaveLength(3)
    expect(spans[0]!.alignmentStatus).toBe('exact')
    expect(spans[0]!.lineStart).toBe(2)
    expect(crlfDoc.slice(spans[0]!.charStart!, spans[0]!.charEnd!)).toBe('核心营收同比增长 18.5%')

    // Fullwidth digits + comma-grouped source number still align exactly via NFKC + comma normalization.
    expect(spans[1]!.alignmentStatus).toBe('exact')
    expect(spans[1]!.lineStart).toBe(2)
    expect(crlfDoc.slice(spans[1]!.charStart!, spans[1]!.charEnd!)).toBe('净利润达到 1,250 万元')

    expect(spans[2]!.alignmentStatus).toBe('exact')
    expect(spans[2]!.lineStart).toBe(3)
    expect(crlfDoc.slice(spans[2]!.charStart!, spans[2]!.charEnd!)).toBe(
      '系统负载稳定在 0.05-0.41，温度 38.8℃'
    )
  })

  it('rejects hallucinated numbers via Numeric Integrity Gate even when fuzzy text overlap >= 0.75', () => {
    const source = '季度财报显示：本期核心产品营收同比增长 18.5%，月活用户突破 1,200 万人。'
    const index = buildSourceAlignmentIndex(source)

    // 18.5% -> 81.5% must NEVER pass fuzzy alignment.
    const swappedDigits = alignExtractionToSource(index, '本期核心产品营收同比增长 81.5%')
    expect(swappedDigits.alignmentStatus).toBe('ungrounded')
    expect(swappedDigits.charStart).toBeNull()

    // 1,200 -> 2,100 must also be rejected.
    const wrongUsers = alignExtractionToSource(index, '月活用户突破 2,100 万人')
    expect(wrongUsers.alignmentStatus).toBe('ungrounded')

    // Every extraction token present in order inside a slightly wider source span -> `greater`.
    const validGreater = alignExtractionToSource(index, '本期核心产品营收同比增 18.5%')
    expect(validGreater.alignmentStatus).toBe('greater')
    expect(validGreater.matchedText).toContain('18.5%')

    // Minor wording substitution WITH verbatim number -> `fuzzy`.
    const validFuzzy = alignExtractionToSource(index, '本期核心产品营收同比上升 18.5%')
    expect(validFuzzy.alignmentStatus).toBe('fuzzy')
    expect(validFuzzy.matchedText).toContain('18.5%')
  })

  it('enforces minimum token density (>= 1/3) to block scattered-word hallucinations', () => {
    const source =
      'Alpha module initializes early. ' +
      'Unrelated filler words occupy a very long middle paragraph about weather and coffee and logistics and schedules. ' +
      'Beta checkpoint completes later.'
    const index = buildSourceAlignmentIndex(source)
    const scattered = alignExtractionToSource(index, 'Alpha module Beta checkpoint')
    expect(scattered.alignmentStatus).toBe('ungrounded')
    expect(scattered.charStart).toBeNull()
  })

  it('disambiguates repeated occurrences sequentially using cursor order', () => {
    const source = 'Phase A: status OK.\nPhase B: status OK.'
    const spans = alignClaimsAgainstText({
      fullSourceText: source,
      claims: [
        { extractionClass: 'status', extractionText: 'status OK' },
        { extractionClass: 'status', extractionText: 'status OK' }
      ]
    })
    expect(spans[0]!.lineStart).toBe(1)
    expect(spans[1]!.lineStart).toBe(2)
    expect(spans[1]!.charStart!).toBeGreaterThan(spans[0]!.charEnd!)
  })

  it('chunks long CJK documents along sentence boundaries without splitting UTF-16 surrogate pairs', () => {
    const emojiSentence = '🚀 运营周报总结：本轮自然流量稳定增长，用户转化率表现优异。'
    const doc = Array.from({ length: 80 }, () => emojiSentence).join('\n')
    const chunks = chunkDocumentByBoundary(doc, { maxChars: 500, overlapChars: 60 })
    expect(chunks.length).toBeGreaterThan(3)
    for (const chunk of chunks) {
      expect(doc.slice(chunk.baseCharOffset, chunk.endCharOffset)).toBe(chunk.text)
      // Verify no orphan high surrogate at chunk boundaries.
      const lastCode = chunk.text.charCodeAt(chunk.text.length - 1)
      expect(lastCode >= 0xd800 && lastCode <= 0xdbff).toBe(false)
    }
  })

  it('deduplicates overlapping spans preferring exact over fuzzy and merging complementary attributes', () => {
    const source = '本次活动总预算为 50 万元，负责人为张明。'
    const first = alignClaimsAgainstText({
      fullSourceText: source,
      claims: [
        {
          extractionClass: 'budget',
          extractionText: '本次活动总预算 50 万元',
          attributes: { currency: 'CNY' }
        }
      ]
    })
    const second = alignClaimsAgainstText({
      fullSourceText: source,
      claims: [
        {
          extractionClass: 'budget',
          extractionText: '本次活动总预算为 50 万元',
          attributes: { owner: '张明' }
        }
      ]
    })
    const merged = resolveAndDeduplicateSpans([...first, ...second])
    expect(merged).toHaveLength(1)
    expect(merged[0]!.alignmentStatus).toBe('exact')
    expect(merged[0]!.attributes).toEqual({ currency: 'CNY', owner: '张明' })
  })

  it('parses fenced extraction JSON and supports annotate vs strict deterministic verification', () => {
    const raw =
      '```json\n{"extractions":[{"extractionClass":"kpi","extractionText":"留存率 42%"},{"extractionClass":"kpi","extractionText":"虚假指标 999%"}]}\n```'
    const parsed = parseRawExtractionClaims(raw)
    expect(parsed.schemaValid).toBe(true)
    expect(parsed.claims).toHaveLength(2)

    const annotated = verifyClaimsDeterministically({
      title: 'Weekly Report',
      producerKind: 'bot_cli',
      source: { kind: 'inline_text', label: 'weekly.md', text: '本周留存率 42%，整体达标。' },
      claims: parsed.claims,
      groundingPolicy: 'annotate'
    })
    expect(annotated.verification.verdict).toBe('partial')
    expect(annotated.verification.groundedCount).toBe(1)
    expect(annotated.verification.ungroundedCount).toBe(1)
    expect(annotated.spans).toHaveLength(2)

    const strict = verifyClaimsDeterministically({
      title: 'Weekly Report Strict',
      producerKind: 'bot_cli',
      source: { kind: 'inline_text', label: 'weekly.md', text: '本周留存率 42%，整体达标。' },
      claims: parsed.claims,
      groundingPolicy: 'strict'
    })
    expect(strict.verification.ungroundedCount).toBe(1)
    expect(strict.spans).toHaveLength(1)
    expect(strict.spans[0]!.alignmentStatus).toBe('exact')

    expect(buildVerificationSummary([], true).verdict).toBe('unverified')
    expect(mapDelegationStatusToTaskState('assigned')).toBe('submitted')
    expect(mapDelegationStatusToTaskState('stalled')).toBe('input-required')
    expect(mapDelegationStatusToTaskState('accepted')).toBe('completed')
  })

  it('blocks sign flips, numeric truncation, Chinese numeral/unit swaps, fullwidth comma gluing, and leaks', () => {
    const finDoc =
      '财报摘要：净利润为 -18.5 亿元，同比增长百分之十八，支持Python，Go，Rust，18.5% 转化率，基准系数 0.5。'
    const index = buildSourceAlignmentIndex(finDoc)

    // Negative sign inversion (`-18.5` -> `18.5`) must be ungrounded.
    expect(alignExtractionToSource(index, '净利润为 18.5 亿元').alignmentStatus).toBe('ungrounded')
    expect(alignExtractionToSource(index, '净利润为 -18.5 亿元').alignmentStatus).toBe('exact')

    // Raw substring boundary check prevents truncating `18.5%` to `18`.
    expect(alignExtractionToSource(index, 'Rust，18').alignmentStatus).toBe('ungrounded')

    // Unit/magnitude swap (`亿元` -> `万元`) and Chinese numeral swap (`百分之十八` -> `百分之八十`) blocked.
    expect(alignExtractionToSource(index, '净利润为 -18.5 万元').alignmentStatus).toBe('ungrounded')
    expect(alignExtractionToSource(index, '同比增长百分之八十').alignmentStatus).toBe('ungrounded')

    // Fullwidth CJK comma must not glue adjacent Latin words together.
    expect(alignExtractionToSource(index, 'Go').alignmentStatus).toBe('exact')
    expect(alignExtractionToSource(index, 'Rust').alignmentStatus).toBe('exact')

    // Leading-dot decimal matches `0.5` cleanly.
    expect(alignExtractionToSource(index, '基准系数 .5').alignmentStatus).toBe('exact')

    // Large doc >150 KB scales chunk size dynamically so tail content is never silently truncated.
    const bigDoc = `${'正文段落内容。'.repeat(25_000)}\n尾部标记：FINAL_TAIL_MARKER_999`
    const bigChunks = chunkDocumentByBoundary(bigDoc)
    expect(bigChunks.at(-1)?.text).toContain('FINAL_TAIL_MARKER_999')

    // Secret scrubbing covers structuredData, span attributes, and title while preserving line numbers.
    const secret = 'sk-pelago-super-secret-value-123456'
    const verified = verifyClaimsDeterministically({
      title: `Audit ${secret}`,
      producerKind: 'bot_cli',
      vaultSecrets: [secret],
      source: {
        kind: 'inline_text',
        label: 'env.txt',
        text: `line1\nTOKEN=${secret}\nline3 revenue 42%`
      },
      claims: [
        {
          extractionClass: 'metric',
          extractionText: 'line3 revenue 42%',
          attributes: { leaked: secret }
        }
      ],
      structuredData: { nested: { token: secret } }
    })
    expect(verified.title).not.toContain(secret)
    expect(verified.spans[0]?.lineStart).toBe(3)
    expect(JSON.stringify(verified)).not.toContain(secret)
  })
})
