import { describe, expect, it } from 'vitest'
import { tidyUpPrompt } from '../bot-memory-tidy-up'
import { buildConsolidationPrompts } from './pelago-combat-memory-dedup'
import { collectCombatMemoryCorpus } from './pelago-combat-memory-sources'
import { taskCorrections } from './pelago-task-corrections'

const task = (title: string, more: object = {}) =>
  ({ assigneeBotId: 'me', issuerBotId: 'lead', title, status: 'accepted', summary: `${title} 已交付，文件在 D:\\x。`, ...more }) as never
const back = (feedback: string | null, rejectedAt = 10) => ({ revision: 0, status: 'submitted', summary: '', feedback, rejectedAt })

describe('what goes from finished work into the memory', () => {
  it('is only why work was sent back, by whom, newest first', () => {
    const lines = taskCorrections(
      [
        task('报名通知', { revisionHistory: [back('数量也要用公式。', 20), back('旧的。', 1)] }),
        task('流程表', { issuerBotId: null, revisionHistory: [back('别写英文。', 30)] }),
        task('周报'),
        task('别人的清单', { assigneeBotId: 'other', revisionHistory: [back('与我无关。', 40)] })
      ],
      'me',
      5
    )
    expect(lines).toEqual([
      { by: 'owner', text: 'Sent your work on "流程表" back: 别写英文。' },
      { by: 'manager', text: 'Sent your work on "报名通知" back: 数量也要用公式。' }
    ])
  })

  it('is nothing when nothing was sent back: a delivery is no lesson', () => {
    expect(taskCorrections([task('周报'), task('通知', { revisionHistory: [back(null)] })], 'me', 0)).toEqual([])
  })

  // A finished reading day was offered as company memory: "60 people in 6 groups", with a sheet for the owner.
  it('is the same for the company’s and the departments’ memory', async () => {
    const runtime = {
      bots: { enabled: () => false, list: () => [] },
      pelagoOrg: {
        listDepartments: async () => [],
        listDelegations: async () => [
          task('读书日串词', { settledAt: 100, updatedAt: 100 }),
          task('物品清单', { settledAt: 100, updatedAt: 100, revisionHistory: [back('数量也要用公式。')] })
        ]
      }
    } as never
    const { snippets } = await collectCombatMemoryCorpus(runtime, 0)
    expect(snippets.map(({ text }) => text)).toEqual(['Task: 物品清单 | Sent back because: 数量也要用公式。'])
    const { systemPrompt } = buildConsolidationPrompts({
      corpus: { snippets, departments: [], secrets: [], counts: {} } as never,
      existingSharedMemory: '', deptMemoryPreviews: new Map(), locale: 'zh'
    })
    expect(systemPrompt).toContain('headcount, budget, wording or word limit of one event or order belongs to that order')
  })

  it('is told apart from the owner’s words', () => {
    const text = tidyUpPrompt({
      memory: '', files: [], today: '2027-01-02',
      chats: [{ title: 'Work of yours that was sent back', lines: [{ by: 'manager', text: '数量也要用公式。' }] }]
    } as never)
    expect(text).toContain('Your manager: 数量也要用公式。')
    expect(text).not.toContain('Owner: 数量也要用公式。')
  })
})
