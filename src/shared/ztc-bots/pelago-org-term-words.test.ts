import { describe, expect, it } from 'vitest'
import { orgRoleInSentence, orgTermForCount } from './pelago-org-term-words'

describe('the owner\u2019s words for units and roles in a sentence', () => {
  it.each([
    ['Department', 3, 'Departments'],
    ['Department', 1, 'Department'],
    ['Department', 0, 'Departments'],
    ['Group', 2, 'Groups'],
    ['Task Force', 2, 'Task Forces'],
    ['Agency', 2, 'Agencies'],
    ['Boss', 2, 'Bosses'],
    ['Branch', 2, 'Branches'],
    ['Sales', 2, 'Sales'],
    ['Field Staff', 2, 'Field Staff'],
    ['小组', 2, '小组']
  ])('%s x %i -> %s', (label, count, words) => {
    expect(orgTermForCount(label, count, 'en-US')).toBe(words)
  })

  it('leaves the words alone in a Chinese window', () => {
    expect(orgTermForCount('Team', 3, 'zh-CN')).toBe('Team')
    expect(orgRoleInSentence('COO', null, 'zh-TW')).toBe('COO')
  })

  it.each([
    ['Chief of Staff', 'Olivia Hart', 'the Chief of Staff'],
    ['COO', null, 'the COO'],
    ['Olivia', 'Olivia Hart', 'Olivia'],
    ['My Right Hand', 'Olivia Hart', 'My Right Hand'],
    ['The Boss', undefined, 'The Boss'],
    ['幕僚长', '林知夏', '幕僚长']
  ])('%s (%s) -> %s', (label, person, words) => {
    expect(orgRoleInSentence(label, person, 'en')).toBe(words)
  })
})
