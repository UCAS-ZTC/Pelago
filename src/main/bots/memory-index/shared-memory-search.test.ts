// What a search of the company's shared memory finds and leaves out, on real files and the real index.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { searchZtcSharedMemory } from '../ztc-shared/ztc-shared-bot-store'
import { closeSharedBrainDerivedMemoryIndexes, searchSharedBrainDerivedMemory } from './shared-memory-derived-index'

const MEMORY = `# 公司共享记忆

- 2026-12-20 星际折纸机版本为 V3。
- 2026-12-21 每天凌晨两点把订单数据备份到北京机房。
- 2026-12-22 对外报价由财务部确认后才能发出。
- 2026-12-23 打包 orcad 前先跑 verify-release-feed.mjs，正则必须是 ASCII。
- 2026-12-24 周会改到星期四上午，地点不变。
- 2026-12-25 我的工作电脑放在三楼。
`

let root: string
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'pelago-shared-search-'))
  mkdirSync(join(root, '_shared', 'memory'), { recursive: true })
  writeFileSync(join(root, '_shared', 'MEMORY.md'), MEMORY)
})
afterEach(() => {
  closeSharedBrainDerivedMemoryIndexes()
  rmSync(root, { recursive: true, force: true })
})

const topic = (name: string, text: string) => writeFileSync(join(root, '_shared', 'memory', name), text)
const search = (query: string) => searchZtcSharedMemory(query, undefined, root)

describe('a query that has nothing to do with the memory', () => {
  it.each(['火星潜水艇', '天空之城', '公司的工具', '海底电缆'])('%s finds nothing', async (query) => {
    expect(await search(query)).toEqual([])
    expect((await searchSharedBrainDerivedMemory(query, { botsRoot: root })).hits).toEqual([])
  })
})

describe('a query that has', () => {
  it.each([
    ['nearly the same words', '数据怎么备份', '备份到北京机房'],
    ['one character', '星', '星际折纸机'],
    ['Chinese and Latin', 'orcad 正则', 'verify-release-feed'],
    ['a code name', 'verify-release-feed', 'verify-release-feed.mjs'],
    ['a version', 'V3', '星际折纸机版本为 V3'],
    ['a long sentence', '请问一下我们公司对外报价之前需要哪个部门先确认才可以', '对外报价由财务部确认'],
    ['two characters', '周会', '周会改到星期四']
  ])('finds it by %s', async (_name, query, expected) => {
    const found = await search(query)
    expect(found[0]?.line).toContain(expected)
  })

  it('finds the entries of a topic by its title', async () => {
    topic('crane.md', '# 起重机保养\n\n- 每月上一次油。\n- 钢索每年更换。\n')
    const found = (await search('起重机')).map(({ line }) => line)
    expect(found).toEqual(expect.arrayContaining(['每月上一次油。', '钢索每年更换。']))
  })

  it('puts the entry with the words in front of those that share single characters', async () => {
    const { hits } = await searchSharedBrainDerivedMemory('折纸机的版本', { botsRoot: root })
    expect(hits[0]?.content).toContain('星际折纸机版本为 V3')
    expect(hits).toHaveLength(1)
    const [weak] = (await searchSharedBrainDerivedMemory('火星基地的周会', { botsRoot: root })).hits
    expect(weak?.content).toContain('周会')
    // A small part of what was asked is no full match, also when nothing else fits better.
    expect(weak!.bm25Score).toBeLessThan(0.5)
  })
})

describe('a line and the paragraph it stands in', () => {
  it('come back as the paragraph alone', async () => {
    topic('release.md', '# 发布\n\n发布窗口是周二上午。\n发布窗口错过时等下一周。\n出了问题先回滚。\n')
    expect(await search('发布窗口')).toEqual([
      { file: 'memory/release.md', line: '发布窗口是周二上午。\n发布窗口错过时等下一周。\n出了问题先回滚。' }
    ])
  })

  it('come back as the line when the paragraph is too long to read at a glance', async () => {
    const filler = Array.from({ length: 40 }, (_, index) => `第 ${index} 步照清单核对一遍再继续往下做。`).join('\n')
    topic('release.md', `# 发布\n\n发布窗口是周二上午。\n${filler}\n`)
    expect(await search('发布窗口')).toEqual([{ file: 'memory/release.md', line: '发布窗口是周二上午。' }])
  })

  it('the same words in two files stay two results', async () => {
    topic('a.md', '- 发布窗口是周二上午。\n')
    topic('b.md', '- 发布窗口是周二上午。\n')
    expect((await search('发布窗口')).map(({ file }) => file).toSorted()).toEqual(['memory/a.md', 'memory/b.md'])
  })
})
