import { describe, expect, it } from 'vitest'
import { asksToForgetSuggestion, dismissForgottenSuggestions } from './bot-suggestion-forget'
import { EMPTY_BOT_LOOK, suggest, upNextItems, type BotLookState } from './bot-look-around-state'

const COFFEE = {
  title: '记下你喜欢美式不加糖和周五下午不开会',
  why: '你刚在主页聊天里交代的个人偏好还没写进我的长期记忆，之后做提醒和安排日程时不会自动用上。'
}
const REPORT = { title: '确认 1 月 6 日的季度报告提醒', why: '季度报告下周三要交，提醒还没有确认。' }
const SALES = {
  title: '确认「每日销售汇总」昨晚的失败是不是真任务',
  why: '如果是真任务，昨天的销售汇总就会缺一天。'
}

describe('asksToForgetSuggestion', () => {
  it.each([
    ['我喜欢美式不加糖、周五下午不开会这两件事，你都忘掉吧，以后别再提了', COFFEE],
    ['把季度报告那条忘掉', REPORT],
    ['季度報告提醒那條忘了吧', { ...REPORT, title: '確認季度報告提醒' }],
    ['不用再提每日销售汇总的失败了', SALES],
    [
      'Please forget the quarterly report reminder',
      { title: 'Confirm the quarterly report reminder', why: 'It is due on Wednesday.' }
    ]
  ])('%s', (words, suggestion) => {
    expect(asksToForgetSuggestion(words, suggestion)).toBe(true)
  })

  it.each([
    ['不要忘了季度报告的提醒', REPORT],
    ['别忘记季度报告这件事', REPORT],
    ['我忘了每日销售汇总在哪', SALES],
    ['季度报告写好了吗', REPORT],
    ['忘掉我说的周五下午不开会', { title: '安排周五下午的团建', why: '大家都有空。' }],
    ['都忘掉吧', COFFEE],
    ["Don't forget the quarterly report reminder", { title: 'Quarterly report reminder', why: '' }]
  ])('not: %s', (words, suggestion) => {
    expect(asksToForgetSuggestion(words, suggestion)).toBe(false)
  })
})

it('takes the matter off the list and keeps it from coming back, and leaves the others', () => {
  const now = 1_000_000
  let state: BotLookState = { ...EMPTY_BOT_LOOK, runs: [{ sessionId: 'look', startedAt: now }] }
  const open = (): string[] => upNextItems(state, now).map((item) => item.title)
  const store = {
    update: <T>(_botId: string, change: (held: BotLookState) => { state: BotLookState; result: T }) => {
      const next = change(state)
      state = next.state
      return next.result
    }
  }
  for (const item of [COFFEE, SALES]) {
    state = suggest(state, 'look', { ...item, ask: item.title }, now).state
  }
  expect(open()).toHaveLength(2)
  const say = (text: string, from?: { kind: 'bot' }) =>
    dismissForgottenSuggestions(
      store,
      'b1',
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only these fields are read.
      { role: 'user', blocks: [{ type: 'text', text }], ...(from ? { from } : {}) } as never,
      now
    )
  say('喜欢美式不加糖、周五下午不开会，忘掉吧', { kind: 'bot' })
  expect(open()).toHaveLength(2)
  say('喜欢美式不加糖、周五下午不开会，忘掉吧')
  expect(open()).toEqual([SALES.title])
  expect(suggest(state, 'look', { ...COFFEE, ask: 'x' }, now).outcome.ok).toBe(false)
})
