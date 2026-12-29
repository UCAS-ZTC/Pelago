// Fact check without a model: a claim that says the opposite of its source, or names another unit, is never grounded.
import { describe, expect, it } from 'vitest'
import { alignClaimsAgainstText } from './pelago-extraction-resolver'
import { verifyClaimsDeterministically } from './pelago-grounded-artifact-builder'

function verify(
  source: string,
  claim: string,
  groundingPolicy: 'annotate' | 'strict' = 'annotate'
) {
  return verifyClaimsDeterministically({
    title: 'Fact check',
    producerKind: 'bot_cli',
    groundingPolicy,
    source: { kind: 'inline_text', label: 'source.md', text: source },
    claims: [{ extractionClass: 'fact', extractionText: claim }]
  }).verification
}

function grounded(source: string, claim: string): boolean {
  return verify(source, claim).verdict === 'verified'
}

/** [sentence, opposite sentence, word of the first, word of the second] */
const OPPOSITES: [string, string, string | null, string | null][] = [
  ['该项目没完成最终验收', '该项目完成最终验收', '没', null],
  ['客户不同意该项变更方案', '客户同意该项变更方案', '不同意', '同意'],
  ['值班人员不少于三人', '值班人员少于三人', '不少于', '少于'],
  ['客户未必接受本次报价方案', '客户接受本次报价方案', '未必', null],
  [
    'The vendor rarely meets the delivery deadline',
    'The vendor meets the delivery deadline',
    'rarely',
    null
  ],
  [
    'The vendor refused to extend the support contract',
    'The vendor agreed to extend the support contract',
    'refused',
    'agreed'
  ],
  ['该项目未完成最终验收', '该项目已完成最终验收', '未', null],
  ['工程中心没有专职安全员', '工程中心有专职安全员', '没有', null],
  ['员工不能在周末访问生产系统', '员工能在周末访问生产系统', '不能', null],
  ['该条款对双方均无约束力', '该条款对双方均有约束力', '无', null],
  ['本次活动系非营利性质的公益项目', '本次活动系营利性质的公益项目', '非', null],
  ['检修期间请别关闭主控制器电源', '检修期间请关闭主控制器电源', '别', null],
  ['检修期间切勿关闭主控制器电源', '检修期间可关闭主控制器电源', '切勿', null],
  ['本次涨价并非管理层的决定', '本次涨价是管理层的决定', '并非', null],
  ['数据迁移项目尚未全部结束', '数据迁移项目已经全部结束', '尚未', null],
  ['该供应商从不按期交付货物', '该供应商总按期交付货物', '从不', null],
  ['董事会拒绝了该项收购方案', '董事会同意了该项收购方案', '拒绝', '同意'],
  ['园区东侧大门周末开放', '园区东侧大门周末关闭', '开放', '关闭'],
  ['本次展览对学生免费开放', '本次展览对学生收费开放', '免费', '收费'],
  ['合同禁止乙方对外转让义务', '合同允许乙方对外转让义务', '禁止', '允许'],
  ['系统难以支持离线安装部署', '系统可以支持离线安装部署', '难以', null],
  ['本月活跃用户数超过500万', '本月活跃用户数低于500万', '超过', '低于'],
  ['本月活跃用户数高于预期目标', '本月活跃用户数低于预期目标', '高于', '低于'],
  ['公司本年度研发投入增加8%', '公司本年度研发投入减少8%', '增加', '减少'],
  ['公司本年度产品价格上升8%', '公司本年度产品价格下降8%', '上升', '下降'],
  ['公司本年度运营成本同比增8%', '公司本年度运营成本同比降8%', '增', '降'],
  ['设备净重不超过25公斤', '设备净重超过25公斤', '不超过', '超过'],
  ['参加本次培训的人数在30人以上', '参加本次培训的人数在30人以下', '以上', '以下'],
  ['海外业务板块本年度实现盈利', '海外业务板块本年度出现亏损', '盈利', '亏损'],
  ['The new service does not support refunds', 'The new service does support refunds', 'not', null],
  [
    "The new service doesn't support full refunds",
    'The new service does support full refunds',
    "doesn't",
    null
  ],
  [
    'The unit has never failed the drop test',
    'The unit has often failed the drop test',
    'never',
    null
  ],
  [
    'The cover cannot be removed by the user',
    'The cover can be removed by the user',
    'cannot',
    null
  ],
  ['There is no backup of the old database', 'There is a backup of the old database', 'no', null],
  [
    'The pump hardly works in cold weather',
    'The pump always works in cold weather',
    'hardly',
    null
  ],
  [
    'The pilot continues without further public funding',
    'The pilot continues with further public funding',
    'without',
    null
  ],
  [
    'Marketing spending will increase by 15% next year',
    'Marketing spending will decrease by 15% next year',
    'increase',
    'decrease'
  ],
  [
    'The response time stayed above the agreed target',
    'The response time stayed below the agreed target',
    'above',
    'below'
  ],
  [
    'The plan needs more than 20 engineers',
    'The plan needs less than 20 engineers',
    'more than',
    'less than'
  ],
  [
    'Offline installation is unsupported on this system',
    'Offline installation is supported on this system',
    'unsupported',
    'supported'
  ],
  [
    'Users are not allowed to open the housing',
    'Users are allowed to open the housing',
    'not allowed',
    'allowed'
  ]
]

describe('a claim that says the opposite is never grounded', () => {
  it.each(OPPOSITES)('%s / %s', (first, second, firstWord, secondWord) => {
    for (const [source, claim, inSource, inClaim] of [
      [first, second, firstWord, secondWord],
      [second, first, secondWord, firstWord]
    ] as const) {
      for (const policy of ['annotate', 'strict'] as const) {
        const verification = verify(source, claim, policy)
        expect(verification).toMatchObject({ verdict: 'ungrounded', groundingRate: 0 })
        expect(verification.numberMismatches).toEqual([
          { claimText: claim, kind: 'wording', claimNumber: inClaim, sourceNumber: inSource }
        ])
      }
    }
  })

  it('sees a negation right before or behind the quoted passage', () => {
    expect(grounded('该系统不支持离线安装部署', '支持离线安装部署')).toBe(false)
    expect(grounded('公司拒绝延长现有的支持合同', '延长现有的支持合同')).toBe(false)
    expect(grounded('The vendor did not meet the deadline', 'meet the deadline')).toBe(false)
    expect(grounded('这批货物本周送不了', '这批货物本周送')).toBe(false)
  })

  it('finds the statement that agrees among others that do not', () => {
    const source = 'A项目未完成验收。B项目已完成验收。C项目未完成验收。'
    expect(grounded(source, 'B项目完成了验收')).toBe(true)
    expect(grounded(source, 'C项目没有完成验收')).toBe(true)
    expect(verify(source, 'C项目已完成验收').numberMismatches).toMatchObject([
      { sourceNumber: '未' }
    ])
    expect(verify('A部有5人。B部有3人。', 'B部有5人').numberMismatches).toMatchObject([
      { claimNumber: '5', sourceNumber: '3' }
    ])
    expect(grounded('产品甲价格上升，产品乙价格下降', '产品甲价格下降，产品乙价格上升')).toBe(false)
  })
})

describe('the same meaning in another word still passes', () => {
  it.each([
    ['数据迁移项目尚未完成', '数据迁移项目还没有完成'],
    ['董事会拒绝了该项收购方案', '董事会否决了该项收购方案'],
    ['合同规定乙方不得对外转让义务', '合同规定乙方禁止对外转让义务'],
    ['设备净重不超过25公斤', '设备净重至多25公斤'],
    ['本月产品销量下降了8%', '本月产品销量减少了8%'],
    ["The service doesn't support refunds", 'The service does not support refunds'],
    ['Shipping takes no more than 5 days', 'Shipping takes at most 5 days'],
    ['The audit of the plan is not complete', 'The audit of the plan is incomplete']
  ])('%s / %s', (source, claim) => {
    expect(grounded(source, claim)).toBe(true)
  })
})

describe('a character or syllable inside a word is no negation', () => {
  it.each([
    ['本季度不仅完成了系统重构工作', '本季度完成了系统重构工作'],
    ['团队规模不断扩大到六十人', '团队规模扩大到六十人'],
    ['公司未来计划投入更多研发资源', '公司计划投入更多研发资源'],
    ['管理层非常重视客户信息安全', '管理层重视客户信息安全'],
    ['无锡分公司负责设备现场安装', '分公司负责设备现场安装'],
    ['两个方案的区别在于交付时间', '两个方案差异在于交付时间'],
    ['这项工作不过需要两天时间', '这项工作需要两天时间'],
    ['施工方特别要求人员持证上岗', '施工方要求人员持证上岗'],
    ['Notable improvements include a faster search', 'Improvements include a faster search'],
    [
      'The report notes important changes to the interface',
      'The report notes changes to the interface'
    ]
  ])('%s / %s', (source, claim) => {
    expect(grounded(source, claim)).toBe(true)
    expect(verify(claim, source).numberMismatches ?? []).toEqual([])
  })
})

describe('the cases an employee measured on 0.2.0', () => {
  it.each([
    ['系统恢复耗时3 小时', '系统恢复耗时3 分钟', 'unit', '3 分钟', '3 小时'],
    ['每次会议休息十分钟', '每次会议休息一分钟', 'number', '一', '十'],
    ['工程中心有一名专员', '工程中心有五名专员', 'number', '五', '一'],
    ['本季度项目预算为5万元', '本季度项目预算为5亿元', 'number', '5亿', '5万'],
    ['管理制度一共有二十条', '管理制度一共有五十条', 'number', '五十', '二十'],
    ['本季度转化率为8.5%', '本季度转化率为18.5%', 'number', '18.5%', '8.5%'],
    ['机房内严禁携带易燃物品', '机房内允许携带易燃物品', 'wording', '允许', '严禁'],
    ['机房内不允许携带易燃物品', '机房内允许携带易燃物品', 'wording', '允许', '不允许']
  ])('%s / %s', (source, claim, kind, claimNumber, sourceNumber) => {
    for (const policy of ['annotate', 'strict'] as const) {
      const verification = verify(source, claim, policy)
      expect(verification.verdict).toBe('ungrounded')
      const [mismatch] = verification.numberMismatches ?? []
      expect({ kind: 'number', ...mismatch }).toMatchObject({ kind, claimNumber, sourceNumber })
    }
  })
})

describe('units', () => {
  it.each([
    ['项目预算为5000元', '项目预算为5000公斤', '5000公斤', '5000元'],
    ['货物重量为5 kg', '货物重量为5 g', '5 g', '5 kg'],
    ['项目总预算为100万元', '项目总预算为100万美元', '100万美元', '100万元'],
    ['系统恢复耗时约3 小时', '系统恢复耗时约3 分钟', '3 分钟', '3 小时'],
    ['会议中场休息时间为30分钟', '会议中场休息时间为30秒', '30秒', '30分钟'],
    ['项目验收周期一共为3周', '项目验收周期一共为3天', '3天', '3周'],
    ['项目验收周期一共为3个月', '项目验收周期一共为3年', '3年', '3个月'],
    [
      'The outage lasted about 3 h in total',
      'The outage lasted about 3 min in total',
      '3 min',
      '3 h'
    ],
    [
      'The warranty runs for 2 years in total',
      'The warranty runs for 2 weeks in total',
      '2 weeks',
      '2 years'
    ],
    ['系统平均响应时间为15分钟', '系统平均响应时间为15小时', '15小时', '15分钟'],
    ['仓库距离港口约20公里', '仓库距离港口约20米', '20米', '20公里'],
    ['产品的质保期限为2年', '产品的质保期限为2个月', '2个月', '2年'],
    [
      'The parcel weighs about 5 kg in total',
      'The parcel weighs about 5 lb in total',
      '5 lb',
      '5 kg'
    ],
    [
      'The list price is $1,299 for the kit',
      'The list price is €1,299 for the kit',
      '€1,299',
      '$1,299'
    ],
    [
      'The backup needs 10 GB of free storage',
      'The backup needs 10 TB of free storage',
      '10 TB',
      '10 GB'
    ],
    ['本次参加培训的共有50人', '本次参加培训的共有50元', '50元', '50'],
    ['货物的总重量为1 kg', '货物的总重量为1 斤', '1 斤', '1 kg']
  ])('%s / %s', (source, claim, claimNumber, sourceNumber) => {
    expect(verify(source, claim).numberMismatches).toEqual([
      { claimText: claim, kind: 'unit', claimNumber, sourceNumber }
    ])
  })

  it.each([
    ['货物重量为5公斤', '货物重量为5千克'],
    ['货物重量为5千克', '货物重量为5kg'],
    ['货物重量为三千克', '货物重量为3 kg'],
    ['项目预算为5000元', '项目预算为5000人民币'],
    ['项目预算为5000元', '项目预算为5000 RMB'],
    ['项目预算为人民币5000元', '项目预算为¥5000'],
    ['系统连续运行了8小时', '系统连续运行了8个小时'],
    ['系统连续运行了8小时', '系统连续运行了8h'],
    ['项目工期约为10天左右', '项目工期约为十天左右'],
    ['The outage lasted 45 minutes', 'The outage lasted 45 min'],
    ['仓库的总面积为500平方米', '仓库的总面积为500 m²'],
    ['货物重量为5-10公斤', '货物重量为5公斤-10公斤'],
    ['整理后的报价单（元）：设备 5000', '报价单：设备 5000元'],
    ['公司成立于2026年', '公司成立于2026'],
    ['The device weighs 5 kg', 'The device weighs 5 kilograms'],
    ['The list price is $1,299', 'The list price is 1,299 USD'],
    ['It runs for 8 hours per charge', 'It runs for 8 h per charge']
  ])('passes the same unit: %s / %s', (source, claim) => {
    expect(grounded(source, claim)).toBe(true)
  })
})

describe('cost', () => {
  it.each(['不', '没有', '别', '超', '增5', 'not ', 'un', '5kg', '5 ', '(', '5-'])(
    'reads a long run of %j in linear time',
    (piece) => {
      const text = piece.repeat(Math.floor(200_000 / piece.length))
      const started = performance.now()
      alignClaimsAgainstText({
        fullSourceText: text,
        claims: ['客户不同意该项变更方案', text].map((extractionText) => ({
          extractionClass: 'fact',
          extractionText
        }))
      })
      expect(performance.now() - started).toBeLessThan(4_000)
    }
  )
})
