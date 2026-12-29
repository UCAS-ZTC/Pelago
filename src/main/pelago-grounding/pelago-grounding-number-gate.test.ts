// Fact check without a model: a number that differs from the source is never grounded, and the result says which.
import { describe, expect, it } from 'vitest'
import { alignClaimsAgainstText } from './pelago-extraction-resolver'
import { verifyClaimsDeterministically } from './pelago-grounded-artifact-builder'

function verify(
  source: string,
  claims: string | string[],
  groundingPolicy?: 'annotate' | 'strict'
) {
  return verifyClaimsDeterministically({
    title: 'Fact check',
    producerKind: 'bot_cli',
    source: { kind: 'inline_text', label: 'source.md', text: source },
    claims: [claims].flat().map((extractionText) => ({ extractionClass: 'fact', extractionText })),
    ...(groundingPolicy ? { groundingPolicy } : {})
  })
}

function grounded(source: string, claim: string): boolean {
  return verify(source, claim).verification.verdict === 'verified'
}

describe('a changed number is never grounded', () => {
  it.each([undefined, 'strict'] as const)('rejects the reported case (policy %s)', (policy) => {
    const { verification } = verify('工程中心有一名专员', '工程中心有五名专员', policy)
    expect(verification).toMatchObject({
      verdict: 'ungrounded',
      groundingRate: 0,
      groundedCount: 0,
      ungroundedCount: 1
    })
    expect(verification.numberMismatches).toEqual([
      { claimText: '工程中心有五名专员', claimNumber: '五', sourceNumber: '一' }
    ])
  })

  it.each([
    ['工程中心有1名专员', '工程中心有5名专员', '5', '1'],
    ['工程中心有１名专员', '工程中心有５名专员', '５', '１'],
    ['工程中心有两名专员', '工程中心有三名专员', '三', '两'],
    ['共五名', '共一名', '一', '五'],
    ['预算共计伍拾万元整', '预算共计陆拾万元整', '陆拾万', '伍拾万'],
    ['项目总预算为100万元', '项目总预算为1000万元', '1000万', '100万'],
    ['项目总预算为一百万元', '项目总预算为一千万元', '一千万', '一百万'],
    ['本季度整体转化率为3.5%左右', '本季度整体转化率为35%左右', '35%', '3.5%'],
    ['本季度整体转化率为35左右', '本季度整体转化率为35%左右', '35%', '35'],
    ['净利润同比变化为-5%左右', '净利润同比变化为5%左右', '5%', '-5%'],
    ['净利润同比变化为负五个点', '净利润同比变化为五个点', '五', '负五'],
    ['同比增长百分之十八左右', '同比增长百分之八十左右', '百分之八十', '百分之十八'],
    ['占全部样本的三分之一左右', '占全部样本的三分之二左右', '三分之二', '三分之一'],
    ['合同签订于2026年3月5日', '合同签订于2026年4月5日', '4', '3'],
    ['当前线上版本为 1.2.3 稳定版', '当前线上版本为 1.2.4 稳定版', '1.2.4', '1.2.3'],
    ['当前线上版本为 1.2.3 稳定版', '当前线上版本为 12.3 稳定版', '12.3', '1.2.3'],
    ['自驾行程约5万里', '自驾行程约5里', '5', '5万'],
    ['实测气温达三百度左右', '实测气温达三度左右', '三', '三百'],
    ['参会嘉宾有100多人', '参会嘉宾有100人', '100', '100多'],
    ['会议时间周一定于九点', '会议时间本周定于九点', null, '一'],
    ['当前线上版本 1.20 已经发布', '当前线上版本 1.2 已经发布', '1.2', '1.20'],
    ['工程中心现有伍名专员', '工程中心现有陆名专员', '陆', '伍'],
    ['他们俩负责本次验收工作', '他们仨负责本次验收工作', '仨', '俩'],
    ['会议定于下午三点开始', '会议定于下午四点开始', '四', '三'],
    ['The team has three senior engineers', 'The team has five senior engineers', 'five', 'three'],
    [
      'The contract was signed on March 5 2026',
      'The contract was signed on April 5 2026',
      'April',
      'March'
    ],
    ['Trial results for Phase II are final', 'Trial results for Phase III are final', 'III', 'II'],
    ['The deal is worth about $5M in total', 'The deal is worth about $5B in total', '5B', '5M']
  ])('%s / %s', (source, claim, claimNumber, sourceNumber) => {
    const { verification } = verify(source, claim)
    expect(verification.verdict).toBe('ungrounded')
    expect(verification.numberMismatches?.[0]).toMatchObject({ claimNumber, sourceNumber })
  })

  it('finds one changed number in a longer sentence', () => {
    const source =
      '截至2026年6月底，研发中心共有员工128名，其中工程师96名，产品经理12名，人均交付周期为14天，客户满意度达到97.5%。'
    expect(grounded(source, source)).toBe(true)
    const { verification } = verify(source, source.replace('96', '69'))
    expect(verification.verdict).toBe('ungrounded')
    expect(verification.numberMismatches?.[0]).toMatchObject({
      claimNumber: '69',
      sourceNumber: '96'
    })
  })

  it('rejects numbers swapped between places', () => {
    expect(
      grounded('研发部有三名专员，市场部有五名专员', '研发部有五名专员，市场部有三名专员')
    ).toBe(false)
    expect(grounded('A 组完成 12 项，B 组完成 21 项', 'A 组完成 21 项，B 组完成 12 项')).toBe(false)
  })

  it('counts a missing or an extra number as different', () => {
    const missing = verify('研发部现在共有5名资深专员', '研发部现在共有资深专员')
    expect(missing.verification.verdict).toBe('ungrounded')
    expect(missing.verification.numberMismatches?.[0]).toMatchObject({
      claimNumber: null,
      sourceNumber: '5'
    })
    const extra = verify('研发部现在共有资深专员', '研发部现在共有5名资深专员')
    expect(extra.verification.verdict).toBe('ungrounded')
    expect(extra.verification.numberMismatches?.[0]).toMatchObject({
      claimNumber: '5',
      sourceNumber: null
    })
  })

  it('rejects a claim that cuts a longer number short', () => {
    expect(grounded('项目总预算为五十万元', '项目总预算为五')).toBe(false)
    expect(grounded('项目总预算为五十万元', '项目总预算为五十')).toBe(false)
    expect(grounded('当前版本为 1.2.3', '当前版本为 1.2')).toBe(false)
  })
})

describe('the same value written another way still passes', () => {
  it.each([
    ['工程中心有五名专员', '工程中心有5名专员'],
    ['工程中心有5名专员', '工程中心有５名专员'],
    ['共五名', '共5名'],
    ['工程中心有两名专员', '工程中心有二名专员'],
    ['工程中心有2名专员', '工程中心有两名专员'],
    ['仓库现存一千件商品', '仓库现存1,000件商品'],
    ['仓库现存1000件商品', '仓库现存1,000件商品'],
    ['预算共计伍拾万元', '预算共计50万元'],
    ['预算共计500000元', '预算共计五十万元'],
    ['项目总投资为1.2亿元', '项目总投资为1亿2000万元'],
    ['项目总投资为一亿二千万元', '项目总投资为12000万元'],
    ['系统整体可用性达到百分之九十九点九', '系统整体可用性达到99.9%'],
    ['平均评分为三点五分', '平均评分为三点五分'],
    ['累计投资约5个亿', '累计投资约五个亿'],
    ['累计投资约5亿', '累计投资约五个亿'],
    ['单价约为3.50元', '单价约为3.5元'],
    ['当前版本 1.20 已发布', '1.20 已发布'],
    ['增长了一点五倍', '增长了1.5倍'],
    ['成立于二〇二六年三月五日', '成立于2026年3月5日'],
    ['发布日期 2026-03-05', '发布日期 2026/3/5'],
    ['净利润变化为-5万元', '净利润变化为负五万元'],
    ['Revenue reached 5 million USD', 'Revenue reached 5,000,000 USD'],
    ['The team has twenty-five engineers', 'The team has 25 engineers'],
    ['订单增长 5%-10% 之间', '订单增长 5%-10% 之间']
  ])('%s / %s', (source, claim) => {
    expect(grounded(source, claim)).toBe(true)
  })

  it('keeps matching the right row among similar ones', () => {
    const source = '研发部有5名专员。市场部有7名专员。财务部有3名专员。'
    const claims = ['研发部现有5名专员', '市场部现有7名专员', '财务部现有三名专员']
    expect(verify(source, claims).verification).toMatchObject({
      verdict: 'verified',
      groundedCount: 3
    })
    expect(verify(source, ['研发部现有7名专员']).verification.verdict).toBe('ungrounded')
  })
})

describe('every pair of values in every spelling', () => {
  const SPELLINGS: string[][] = [
    ['0', '零', '〇'],
    ['1', '１', '一', '壹'],
    ['2', '二', '两', '贰'],
    ['10', '十', '一十', '拾'],
    ['12', '十二', '１２'],
    ['20', '二十', '贰拾'],
    ['21', '二十一', '廿一'],
    ['100', '一百', '壹佰'],
    ['101', '一百零一'],
    ['110', '一百一十', '一百一'],
    ['1000', '1,000', '一千', '１，０００'],
    ['1100', '一千一百', '一千一'],
    ['10000', '1万', '一万', '10,000'],
    ['20500', '两万零五百', '2.05万'],
    ['100000000', '1亿', '一亿', '10000万'],
    ['-5', '负5', '负五', '-5.0'],
    ['0.5', '.5', '零点五'],
    ['5%', '５％', '百分之五', '5 %']
  ]

  it('passes equal values and only those', () => {
    const wrong: string[] = []
    SPELLINGS.forEach((sources, row) => {
      SPELLINGS.forEach((claims, column) => {
        for (const source of sources) {
          for (const claim of claims) {
            const passed = grounded(
              `工程中心登记的数量为${source}（已核对）`,
              `工程中心登记的数量为${claim}（已核对）`
            )
            if (passed !== (row === column)) {
              wrong.push(`${source} / ${claim}`)
            }
          }
        }
      })
    })
    expect(wrong).toEqual([])
  })
})

describe('a numeral character inside a word is not a quantity', () => {
  it.each([
    ['各部门需要统一报送月度材料', '各部门需要一起统一报送月度材料'],
    ['我们一起完成了这项重要工作', '我们完成了这项重要工作'],
    ['这个方案一定能够按时完成交付', '这个方案能够按时完成交付'],
    ['万一系统出现故障请联系值班人员', '系统出现故障请联系值班人员'],
    ['施工队伍已经收拾完毕并离场', '施工人员已经收拾完毕并离场'],
    ['早餐提供三明治以及咖啡等食品', '早餐提供咖啡以及三明治等食品'],
    ['该功能十分重要需要优先处理', '该功能重要需要优先处理']
  ])('%s / %s', (source, claim) => {
    expect(verify(source, claim).verification.numberMismatches ?? []).toEqual([])
  })

  it('still counts a quantity next to such a word', () => {
    expect(grounded('全年发生一起安全事故', '全年发生三起安全事故')).toBe(false)
    expect(grounded('大家统一一个标准执行', '大家统一两个标准执行')).toBe(false)
    expect(grounded('四季度营收明显增长', '三季度营收明显增长')).toBe(false)
  })
})

describe('cost', () => {
  it.each([
    ['digits', '1'.repeat(200_000)],
    ['zeros then a digit', `0.${'0'.repeat(200_000)}1`],
    ['numerals', '一'.repeat(200_000)],
    ['multipliers', '亿'.repeat(200_000)],
    ['decimals', '一点'.repeat(100_000)],
    ['dots', '1.'.repeat(100_000)],
    ['words', 'one '.repeat(50_000)],
    ['open brackets', '( '.repeat(100_000)]
  ])('reads a long run of %s in linear time', (_name, text) => {
    const started = performance.now()
    alignClaimsAgainstText({
      fullSourceText: text,
      claims: [
        { extractionClass: 'fact', extractionText: '工程中心有五名专员' },
        { extractionClass: 'fact', extractionText: text }
      ]
    })
    expect(performance.now() - started).toBeLessThan(4_000)
  })
})
