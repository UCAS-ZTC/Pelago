// How a note is dated in a MEMORY.md, old lines included, and what a refused text is told about the place it was for.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  addBotMemoryFact,
  botMemoryDate,
  editBotMemoryFact,
  parseBotMemoryFacts
} from '../../../shared/bot-memory-lines'
import { quickAddBotMemoryChange } from '../../../shared/bot-memory-quick-add'
import type * as BotHomeModule from '../bot-home'

const state = vi.hoisted(() => ({ botsRoot: '' }))
vi.mock('../bot-home', async (original) => ({
  ...(await original<typeof BotHomeModule>()),
  botsRootFolder: () => state.botsRoot
}))

import zh from '../../../shared/i18n/pelago-zh.json'
import { getRuntimeDesktopSurface, setRuntimeDesktopSurface } from '../../runtime/construction/runtime-desktop-surface'
import { PelagoDerivedMemoryIndexStore } from '../memory-index/memory-derived-index-store'
import { isDuplicateMemoryFact } from './pelago-combat-memory-dedup'
import { readPelagoDepartmentMemory } from './pelago-department-memory'
import { applyApprovedDepartmentProposal } from './pelago-department-proposal-apply'
import { assertNoSecretsInStagedWrite } from './pelago-subordinate-fs-safe'

const OLD = '- [2026-12-29] 投放前先核对预算 · from: Ada'
const TODAY = botMemoryDate(new Date())

beforeEach(() => {
  state.botsRoot = mkdtempSync(join(tmpdir(), 'pelago-dates-'))
  mkdirSync(join(state.botsRoot, '_departments', 'core'), { recursive: true })
})
afterEach(() => rmSync(state.botsRoot, { recursive: true, force: true }))

const runtime = { pelagoOrg: { getDepartment: async () => ({ deptId: 'core', name: 'Core' }) } } as never
const file = () => join(state.botsRoot, '_departments', 'core', 'MEMORY.md')
const approve = (text: string) =>
  applyApprovedDepartmentProposal(runtime, 'department.memory.set', 'core', { op: 'append', text, sourceLabel: 'Ben' })

describe('the date of a note', () => {
  it('is written without brackets by an approved suggestion, and old lines stay as they are', async () => {
    writeFileSync(file(), `${OLD}\n`)
    await approve('预算由财务部给出')
    expect(await readPelagoDepartmentMemory('core')).toBe(`${OLD}\n- ${TODAY} 预算由财务部给出 · from: Ben\n`)
  })

  it('is read the same way with and without brackets', () => {
    const plain = OLD.replace('[2026-12-29]', '2026-12-29')
    for (const line of [OLD, plain]) {
      expect(parseBotMemoryFacts(line)).toEqual([{ line: 0, date: '2026-12-29', text: '投放前先核对预算', source: 'Ada' }])
    }
    // A time in the brackets, or a link, is no date of a note.
    expect(parseBotMemoryFacts('- [2026-12-29 09:30] x')[0]!.date).toBeNull()
    expect(parseBotMemoryFacts('- [2026-12-29](https://a.example)')[0]!.date).toBeNull()
    expect(editBotMemoryFact(OLD, parseBotMemoryFacts(OLD)[0]!, '先核对预算')).toBe('- 2026-12-29 先核对预算 · from: Ada')
  })

  it('does not hide that a fact is known already', async () => {
    expect(addBotMemoryFact(OLD, '投放前先核对预算', TODAY)).toBe(OLD)
    expect(addBotMemoryFact(OLD, '[2026-12-29] 投放前先核对预算', TODAY)).toBe(OLD)
    expect(quickAddBotMemoryChange(OLD, '[2026-12-29] 投放前先核对预算', TODAY).stated).toBe(true)
    expect(quickAddBotMemoryChange(OLD, '2026-12-29 投放前先核对预算', TODAY).stated).toBe(true)
    // The same words of another day say something else.
    expect(quickAddBotMemoryChange(OLD, '2026-12-30 投放前先核对预算', TODAY).stated).toBe(false)
    expect(isDuplicateMemoryFact('投放前先核对预算', [OLD])).toBe(true)
    writeFileSync(file(), `${OLD}\n`)
    await approve('投放前先核对预算')
    expect(await readPelagoDepartmentMemory('core')).toBe(`${OLD}\n`)
  })

  it('orders both ways of writing by time', async () => {
    writeFileSync(file(), ['- 2026-12-28 first', '- [2026-12-29] second', '- 2026-12-30 third', '- [2026-12-31] fourth'].join('\n'))
    const index = PelagoDerivedMemoryIndexStore.open(join(state.botsRoot, 'index.sqlite'))
    try {
      await index.rebuildFromMarkdownSources({ sources: [{ sourceId: 'd', scope: 'department', filePath: file() }] })
      const order = index.listChronology({ direction: 'asc' }).map(({ content }) => content.split(' ').at(-1))
      expect(order).toEqual(['first', 'second', 'third', 'fourth'])
    } finally {
      index.close()
    }
  })
})

describe('a text with a key in it', () => {
  const before = getRuntimeDesktopSurface()
  afterEach(() => setRuntimeDesktopSurface(before))
  const secret = ['password=', 'Hunter', '2026!'].join('')

  it.each([
    ['_shared/SOUL.md', '公司共同指令', "the company's shared instructions"],
    ['_shared/MEMORY.md', '公司共享记忆', "the company's shared memory"],
    ['_shared/memory/release.md', '公司共享记忆', "the company's shared memory"],
    ['_departments/core/MEMORY.md', '部门记忆', 'the department memory'],
    ['MEMORY.md', '员工的私有记忆', "the employee's private memory"],
    ['SOUL.md', '员工职责说明', "the employee's role description"],
    ['skills/report/SKILL.md', '技能', 'a skill']
  ])('meant for %s is refused by the name of that place', async (label, inChinese, inEnglish) => {
    setRuntimeDesktopSurface({ ...before, translateNotification: undefined })
    await expect(assertNoSecretsInStagedWrite(secret, label, [])).rejects.toThrow(`cannot be saved in ${inEnglish}.`)
    setRuntimeDesktopSurface({
      ...before,
      translateNotification: (key, fallback, values) => {
        const words = key.split('.').reduce<unknown>((at, name) => (at as Record<string, unknown>)?.[name], zh)
        return (typeof words === 'string' ? words : fallback).replace('{{place}}', String(values?.place))
      }
    })
    await expect(assertNoSecretsInStagedWrite(secret, label, [])).rejects.toThrow(`不能写进${inChinese}。`)
  })
})
