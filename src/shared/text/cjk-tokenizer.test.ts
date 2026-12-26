import { describe, expect, it } from 'vitest'
import {
  cjkShadowText,
  containsCjk,
  extractCjkBigramTerms,
  matchesSharedMemoryLine,
  scoreSharedMemoryLineMatch,
  segmentCjkText
} from './cjk-tokenizer'

describe('cjk-tokenizer (W0-06 zero-dependency Intl.Segmenter + CJK bigrams)', () => {
  it('leaves pure English, code paths, and symbols 100% untouched', () => {
    const codeSamples = [
      'foo_bar.ts',
      'src/main/ai-vault-search/session-search-schema.ts',
      'C++ std::vector<int> fooBarBaz()',
      'error: ECONNREFUSED 127.0.0.1:8080 --flag=true',
      ''
    ]
    for (const sample of codeSamples) {
      expect(containsCjk(sample)).toBe(false)
      expect(segmentCjkText(sample)).toBe(sample)
      expect(extractCjkBigramTerms(sample)).toEqual([])
      expect(cjkShadowText(sample)).toBe('')
    }
  })

  it('segments continuous Chinese runs and inserts CJK<->ASCII boundaries without breaking code symbols', () => {
    expect(containsCjk('模型路由中心')).toBe(true)
    const mixed = segmentCjkText('排查TypeScript函数调用里的foo_bar.ts问题')
    expect(mixed).toContain('TypeScript')
    expect(mixed).toContain('foo_bar.ts')
    // Boundaries separate Latin tokens from adjacent CJK tokens so unicode61 indexes them cleanly.
    expect(mixed).toMatch(/查 TypeScript 函数/)
    expect(mixed).toMatch(/ foo_bar\.ts /)
  })

  it('emits overlapping CJK bigrams covering arbitrary 2+ char domain compounds', () => {
    const bigrams = extractCjkBigramTerms('模型路由中心工作区数据库超时排查')
    expect(bigrams).toEqual(
      expect.arrayContaining([
        '模型',
        '路由',
        '中心',
        '工作',
        '作区',
        '数据',
        '据库',
        '超时',
        '排查'
      ])
    )

    // Classic ambiguity boundary: `球拍` inside `乒乓球拍卖完了` is captured via bigrams.
    expect(extractCjkBigramTerms('乒乓球拍卖完了')).toContain('球拍')
  })

  it('matches continuous Chinese, compound technical terms, and mixed queries in shared memory without false positives', () => {
    const line =
      '- 生产环境统一通过模型路由中心调度 API，并按工作区远程连接超时排查清单处理 TypeScript 函数调用与 foo_bar.ts 报错。'

    expect(matchesSharedMemoryLine(line, '模型路由中心')).toBe(true)
    expect(matchesSharedMemoryLine(line, '工作区远程连接')).toBe(true)
    expect(matchesSharedMemoryLine(line, '模型路由中心超时排查')).toBe(true)
    expect(matchesSharedMemoryLine(line, 'TypeScript函数调用')).toBe(true)
    expect(matchesSharedMemoryLine(line, 'foo_bar.ts')).toBe(true)
    expect(matchesSharedMemoryLine(line, '超时排查')).toBe(true)

    // Unrelated scattered characters must not falsely match `超时排查`.
    expect(matchesSharedMemoryLine('超多时候安排查看一下文档', '超时排查')).toBe(false)
    // Missing ASCII requirement rejects even if CJK matches.
    expect(matchesSharedMemoryLine(line, 'Rust函数调用')).toBe(false)
    // Empty/whitespace queries never match.
    expect(matchesSharedMemoryLine(line, '   ')).toBe(false)

    // Exact substring match scores strictly higher than split-compound match.
    expect(scoreSharedMemoryLineMatch(line, '模型路由中心')).toBeGreaterThan(
      scoreSharedMemoryLineMatch(line, '模型路由中心超时排查')
    )
  })
})
