import { describe, expect, it } from 'vitest'
import {
  botGroupAudience,
  botGroupDraftAudience,
  botGroupMentions,
  botGroupMentionSegments,
  botGroupReplyMentions
} from './bot-group-mentions'
import { BotFailureError } from './bot-failure-copy'

const OPS = { id: 'bot-ops', name: '运营助理' }
const OPS_SHORT = { id: 'bot-ops-short', name: '运营' }
const FIN = { id: 'bot-fin', name: '财务助理' }
const ALICE = { id: 'bot-alice', name: 'Alice' }
const BOB = { id: 'bot-bob', name: 'Ops Helper' }
const EXAMPLE = { id: 'bot-example', name: 'example' }

function makeGroup(
  botIds: readonly string[],
  replyMode: { kind: 'all' } | { kind: 'mentions' } | { kind: 'bot'; botId: string } = {
    kind: 'mentions'
  }
) {
  return {
    replyMode,
    members: botIds.map((botId) => ({
      botId,
      sessionId: `sess-${botId}`
    }))
  }
}

describe('botGroupMentions CJK & punctuation boundaries', () => {
  const bots = [OPS, FIN, ALICE, BOB]
  const group = makeGroup(bots.map((b) => b.id))

  it.each([
    '@运营助理 帮我看下',
    '@运营助理，帮我看下',
    '@运营助理：帮我看下',
    '@运营助理。',
    '@运营助理！',
    '@运营助理？',
    '@运营助理；',
    '@运营助理、',
    '@运营助理）',
    '@运营助理】',
    '@运营助理》',
    '@运营助理帮我看下',
    '@运营助理（急）帮我看下',
    '@运营助理【紧急】核对一下',
    '@运营助理《Q3报表》核对一下',
    '@运营助理「待确认」',
    '@运营助理『重点』',
    '@运营助理〈附注〉',
    '@运营助理〔1〕',
    '@运营助理(urgent)',
    '@运营助理[1]',
    '请@运营助理 帮我看下',
    '请@运营助理帮我看下',
    '请@运营助理，帮我看下',
    '（@运营助理）帮我看下',
    '【@运营助理】帮我看下'
  ])('resolves %s to the CJK member without blocking send', (text) => {
    expect(botGroupAudience(text, group, bots)).toEqual([OPS.id])
    expect(botGroupDraftAudience(text, group, bots)).toEqual({
      ids: [OPS.id],
      addressed: true
    })
  })

  it('handles multi-mention CJK address lists separated by Chinese punctuation', () => {
    expect(botGroupAudience('@运营助理，@财务助理：帮我看下报表', group, bots)).toEqual([
      OPS.id,
      FIN.id
    ])
    expect(botGroupAudience('@运营助理、@财务助理 同步下进度', group, bots)).toEqual([
      OPS.id,
      FIN.id
    ])
    // Leading list continues across Chinese separators, so an unknown second mention is caught.
    expect(() => botGroupAudience('@运营助理，@不存在的人 帮我看下', group, bots)).toThrow(
      BotFailureError
    )
    expect(botGroupDraftAudience('@运营助理，@不存在的人，帮我看下', group, bots)).toBe('invalid')
    // Draft span stops at CJK opening brackets & punctuation too, flagging finished invalid mentions.
    expect(botGroupDraftAudience('@不存在的人（急）帮我看下', group, bots)).toBe('invalid')
    expect(botGroupDraftAudience('@不存在的人《Q3报表》', group, bots)).toBe('invalid')
    expect(botGroupDraftAudience('@不存在的人～', group, bots)).toBe('invalid')
    expect(botGroupAudience('@财务助理《Q3报表》核对一下', group, bots)).toEqual([FIN.id])
    // While still typing the second mention at the end of the draft, do not mark invalid yet.
    expect(botGroupDraftAudience('@运营助理，@财', group, bots)).toEqual({
      ids: [OPS.id],
      addressed: true
    })
  })

  it('prefers the longest matching CJK member name when no space follows', () => {
    const overlapBots = [OPS_SHORT, OPS]
    const overlapGroup = makeGroup([OPS_SHORT.id, OPS.id])

    expect(botGroupAudience('@运营助理帮我看下', overlapGroup, overlapBots)).toEqual([OPS.id])
    expect(botGroupAudience('@运营帮我看下', overlapGroup, overlapBots)).toEqual([OPS_SHORT.id])
  })

  it('supports CJK member names followed directly by ASCII letters or digits without blocking send (P2-47b)', () => {
    const finDir = { id: 'bot-fin-dir', name: '财务总监' }
    const ops2 = { id: 'bot-ops-2', name: '运营助理2' }
    const mixBots = [finDir, OPS, ALICE]
    const mixGroup = makeGroup(mixBots.map((b) => b.id))

    expect(botGroupAudience('@财务总监Q3财报请核对', mixGroup, mixBots)).toEqual([finDir.id])
    expect(botGroupAudience('@运营助理2026计划安排一下', mixGroup, mixBots)).toEqual([OPS.id])
    expect(botGroupAudience('请@运营助理v2版本核对', mixGroup, mixBots)).toEqual([OPS.id])
    expect(botGroupDraftAudience('@财务总监Q3财报', mixGroup, mixBots)).toEqual({
      ids: [finDir.id],
      addressed: true
    })
    expect(botGroupMentionSegments('请@财务总监Q3财报', [finDir.name])).toEqual([
      { text: '请', mention: false },
      { text: '@财务总监', mention: true },
      { text: 'Q3财报', mention: false }
    ])
    expect(
      botGroupReplyMentions('请@财务总监Q3财报核对并同步。', mixGroup, mixBots, OPS.id)
    ).toEqual([{ id: finDir.id, start: 1 }])

    // Longest-match still wins when a member name itself ends with a digit (`运营助理2`).
    const withOps2 = [OPS, ops2]
    const withOps2Group = makeGroup([OPS.id, ops2.id])
    expect(botGroupAudience('@运营助理2 帮我看下', withOps2Group, withOps2)).toEqual([ops2.id])
    expect(botGroupAudience('@运营助理2026计划', withOps2Group, withOps2)).toEqual([OPS.id])
  })

  it('supports ASCII member names followed immediately by CJK text or punctuation, without prefix leaks', () => {
    expect(botGroupAudience('@Alice帮我看下', group, bots)).toEqual([ALICE.id])
    expect(botGroupAudience('@Alice，帮我看下', group, bots)).toEqual([ALICE.id])
    expect(botGroupAudience('@Ops Helper：请确认', group, bots)).toEqual([BOB.id])
    expect(botGroupAudience('请@Alice 帮我看下', group, bots)).toEqual([ALICE.id])
    expect(botGroupAudience('@everyone帮我看下', group, bots)).toEqual(bots.map((b) => b.id))
    expect(botGroupAudience('@everyone，请查收', group, bots)).toEqual(bots.map((b) => b.id))
    // Must not falsely match ASCII prefix continuations.
    expect(() => botGroupAudience('@AliceTeam please check', group, bots)).toThrow(BotFailureError)
    expect(() => botGroupAudience('@Alice2 please check', group, bots)).toThrow(BotFailureError)
  })

  it('supports Japanese and Korean text around @mentions', () => {
    const jaKoBots = [
      { id: 'ja', name: 'アシスタント' },
      { id: 'ko', name: '운영도우미' }
    ]
    const jaKoGroup = makeGroup(['ja', 'ko'])
    expect(botGroupAudience('お願い@アシスタント確認して', jaKoGroup, jaKoBots)).toEqual(['ja'])
    expect(botGroupAudience('부탁해@운영도우미확인해줘', jaKoGroup, jaKoBots)).toEqual(['ko'])
  })

  it('highlights CJK mention segments accurately without swallowing following text', () => {
    expect(botGroupMentionSegments('请@运营助理帮我看下', [OPS.name])).toEqual([
      { text: '请', mention: false },
      { text: '@运营助理', mention: true },
      { text: '帮我看下', mention: false }
    ])
    expect(botGroupMentionSegments('@运营助理，帮我看下', [OPS.name])).toEqual([
      { text: '@运营助理', mention: true },
      { text: '，帮我看下', mention: false }
    ])
  })

  it('resolves CJK bot-to-bot reply handoffs via botGroupReplyMentions without matching domains', () => {
    expect(
      botGroupReplyMentions('调研已完成，请@运营助理帮我看下预算。', group, bots, FIN.id)
    ).toEqual([{ id: OPS.id, start: 7 }])
    expect(botGroupReplyMentions('@运营助理，请继续跟进。', group, bots, FIN.id)).toEqual([
      { id: OPS.id, start: 0 }
    ])
    expect(botGroupReplyMentions('@运营助理（急）请处理。', group, bots, FIN.id)).toEqual([
      { id: OPS.id, start: 0 }
    ])
    expect(botGroupReplyMentions('请联系 user@example.com 核对。', group, bots, FIN.id)).toEqual([])
    // CJK text directly before a domain-like `@example.com` must NOT trigger a handoff to bot `example`.
    const withExample = [...bots, EXAMPLE]
    const withExampleGroup = makeGroup(withExample.map((b) => b.id))
    expect(
      botGroupReplyMentions('测试@example.com 域名不要触发', withExampleGroup, withExample, FIN.id)
    ).toEqual([])
    expect(
      botGroupReplyMentions(
        '请查看@example. 句末提及仍可触发',
        withExampleGroup,
        withExample,
        FIN.id
      )
    ).toEqual([{ id: EXAMPLE.id, start: 3 }])
  })
})

describe('botGroupMentions English & email non-match invariants', () => {
  const bots = [ALICE, BOB, EXAMPLE]
  const group = makeGroup(bots.map((b) => b.id))

  it.each([
    'user@example.com',
    'a.b@corp.io',
    'first_last@example.org',
    '123@example.com',
    'café@example.com',
    'Please email user@example.com or a.b@corp.io today.',
    '请联系 user@example.com 和 a.b@corp.io 确认',
    '价格是50@个'
  ])('does not treat %s as a bot mention', (text) => {
    expect(
      botGroupMentions(
        text,
        bots,
        bots.map((b) => b.id)
      )
    ).toEqual([])
    expect(botGroupAudience(text, group, bots)).toEqual([])
    expect(botGroupDraftAudience(text, group, bots)).toEqual({ ids: [], addressed: false })
  })

  it('preserves standard English mention rules, quotes, code spans, and ambiguity detection', () => {
    expect(botGroupAudience('@Alice, please review.', group, bots)).toEqual([ALICE.id])
    expect(botGroupAudience('@Alice @Ops Helper: check this', group, bots)).toEqual([
      ALICE.id,
      BOB.id
    ])
    expect(botGroupAudience('@everyone check in', group, bots)).toEqual(bots.map((b) => b.id))
    expect(botGroupAudience('`@Alice` and "@Alice" and “@Alice” stay prose', group, bots)).toEqual(
      []
    )
    expect(botGroupAudience('See @/src/app.ts for details', group, bots)).toEqual([])
    // Unknown non-leading mention stays plain text; unknown leading mention throws.
    expect(botGroupAudience('Ask @nobody later', group, bots)).toEqual([])
    expect(() => botGroupAudience('@nobody check this', group, bots)).toThrow(BotFailureError)
    // Duplicate member names are ambiguous.
    const dupBots = [ALICE, { id: 'bot-alice-2', name: 'Alice' }]
    const dupGroup = makeGroup(dupBots.map((b) => b.id))
    expect(() => botGroupAudience('@Alice hi', dupGroup, dupBots)).toThrow(BotFailureError)
  })
})
