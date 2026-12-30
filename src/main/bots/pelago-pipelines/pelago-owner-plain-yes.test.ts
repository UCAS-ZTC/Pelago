// What counts as the owner's plain yes, in the words people really use.
import { describe, expect, it } from 'vitest'
import { isPlainYes } from './pelago-owner-plain-yes'

describe('after a trial', () => {
  it.each([
    '可以', '可以，换成新的', '可以，开始按时跑', '可以，QA时间1 就换成新的', '就换成新的', '换吧', '用新的吧', '按新的来',
    '试跑结果不错，可以', '结果没什么问题，启用吧', '行', '那就这样，行吧', '好的', '好，开始吧', '挺好的，正式跑吧',
    '可以，其他不变', '確認啟用', '可以，換成新的', '沒問題', '试了一下，可以', '没问题，不用再试了',
    'ok', 'Yes, use the new one', 'no problem, turn it on', 'looks good, no changes needed'
  ])('takes "%s" for a yes', (text) => expect(isPlainYes(text, 'trial-result')).toBe(true))
  it.each([
    '再试一次', '好，再跑一次看看', '可以，但是改到 10 点', '换成每天 10 点', '可以换成新的时间表吗', '先别换成新的',
    '运行结果发我看看', '运行结果发我', '试跑结果好像有问题', '你好', '最好晚一点', '银行那条先不管', '确认一下时间', '等我确认',
    '启用之前给我看看', '启用后会怎样？', '通过邮件发给我', '可以看看结果', '可以帮我查下天气', '没问题的话告诉我', '做好告诉我',
    '好了告诉我', '不行', '不可以', '不好', '算了', '换成新的会怎样？', '今天天气如何', '用旧的',
    'run it again', 'yes, but at 10', 'good morning', 'is it ok?', 'show me before you enable it', "don’t enable it"
  ])('does not take "%s" for a yes', (text) => expect(isPlainYes(text, 'trial-result')).toBe(false))
})

describe('for a plan', () => {
  it.each(['可以', '好的，启用吧', '不错，就这样', '行，你弄吧', '审批通过', 'no problem'])('takes "%s" for a yes', (text) =>
    expect(isPlainYes(text, 'confirm')).toBe(true)
  )
  it.each(['运行结果发我', '通过邮件发给我', '我确认一下再说', '好像少了一步', '换成新的', '先试跑一次', '可以的话先跑一次'])(
    'does not take "%s" for a yes',
    (text) => expect(isPlainYes(text, 'confirm')).toBe(false)
  )
})
