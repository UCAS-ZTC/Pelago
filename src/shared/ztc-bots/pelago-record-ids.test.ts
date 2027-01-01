import { describe, expect, it } from 'vitest'
import { withoutRecordIds } from './pelago-record-ids'

const ID = 'D-78b996af91ec42a5'

describe('a sentence without the numbers of records', () => {
  it.each([
    // As the chief employee wrote it on 2027-01-01.
    [`已安排测试新员六运行（十分钟计时任务），子任务 ID：${ID}。测试反重力第一次派单失败。`, '已安排测试新员六运行（十分钟计时任务）。测试反重力第一次派单失败。'],
    [`已把任务派给测试主管（${ID}），让他再派给测试专员。`, '已把任务派给测试主管，让他再派给测试专员。'],
    [`安排好了。子任务 ID：${ID}。明天再看。`, '安排好了。明天再看。'],
    [`子任务 ID：${ID}。明天再看。`, '明天再看。'],
    [`已派出（子任务 ID：${ID}）。`, '已派出。'],
    [`子任务 ID：${ID} 已完成`, '子任务 已完成'],
    [`任务编号为 ${ID}，已交给 Ada。`, '已交给 Ada。'],
    [`已派出子任务：${ID}。`, '已派出子任务。'],
    [`对应子任务 ID：${ID}，今晚完成。`, '对应子任务，今晚完成。'],
    [`派出两项：${ID}、P-f65943a9。`, '派出两项。'],
    [`Handed on to Ben, subtask ID: \`${ID}\`. He reports tonight.`, 'Handed on to Ben. He reports tonight.'],
    [`Done (task ID: ${ID}).`, 'Done.'],
    [`The task ${ID} is done.`, 'The task is done.'],
    [`测试主管的委派 ${ID} 我没法用附件交付`, '测试主管的委派 我没法用附件交付']
  ])('%s', (text, plain) => expect(withoutRecordIds(text)).toBe(plain))

  it('keeps the indentation of a list', () =>
    expect(withoutRecordIds(`- 已派出（${ID}）\n    - 明天再看`)).toBe('- 已派出\n    - 明天再看'))

  it.each(['店名：星河小馆。', 'Use plan D-12 for this', '合计：300 元', 'a  b', '开门时间：'])('leaves "%s" as it is', (text) =>
    expect(withoutRecordIds(text)).toBe(text)
  )
})
