import { describe, expect, it } from 'vitest'
import { askedWords } from './asked-words'

describe('the words a question is about', () => {
  it('leaves out what stands in any question, numbers and single characters', () => {
    expect(askedWords('请问这次活动的场地布置费用是多少？')).toEqual(['活动', '场地', '布置', '费用'])
    expect(askedWords('What is the price for 60 people, and who should we ask?')).toEqual(['price', 'people', 'ask'])
    expect(askedWords('是还是不是？ 60')).toEqual([])
  })

  it('keeps a name the dictionary does not know', () => {
    expect(askedWords('云帆公司的联系人')).toEqual(['云帆', '联系'])
    expect(askedWords('云帆|报价|场地布置')).toEqual(['云帆', '报价', '场地', '布置'])
  })
})
