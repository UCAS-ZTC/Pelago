// How often the fact check refuses a claim that is true: exact quotes never, light paraphrases as listed below.
import { describe, expect, it } from 'vitest'
import { verifyClaimsDeterministically } from './pelago-grounded-artifact-builder'

type Report = { source: string; quotes: string[]; paraphrases: string[] }

const REPORTS: Record<string, Report> = {
  'team report (zh)': {
    source: [
      '2026年第三季度，研发中心共有员工128名，其中工程师96名，产品经理12名。',
      '本季度不仅完成了支付系统的重构，还上线了新的风控平台。',
      '团队规模不断扩大，招聘费用同比增长18.5%，达到320万元。',
      '数据迁移项目尚未完成，预计在11月底前结束。',
      '客户服务部没有收到重大投诉，平均响应时间为15分钟。',
      '由于供应商未按时交货，两台服务器的安装推迟了三周。',
      '未来半年，公司将非常重视信息安全，计划投入不少于200万元。',
      '测试环境的可用性低于99%，不符合内部标准。'
    ].join('\n'),
    quotes: [
      '研发中心共有员工128名，其中工程师96名，产品经理12名',
      '本季度不仅完成了支付系统的重构，还上线了新的风控平台',
      '团队规模不断扩大，招聘费用同比增长18.5%，达到320万元',
      '数据迁移项目尚未完成，预计在11月底前结束',
      '客户服务部没有收到重大投诉，平均响应时间为15分钟',
      '由于供应商未按时交货，两台服务器的安装推迟了三周',
      '未来半年，公司将非常重视信息安全，计划投入不少于200万元',
      '测试环境的可用性低于99%，不符合内部标准'
    ],
    paraphrases: [
      '研发中心共有128名员工，其中工程师96名',
      '本季度完成了支付系统重构，并上线了新的风控平台',
      '团队规模持续扩大，招聘费用同比增长18.5%，达320万元',
      '数据迁移项目还没有完成，预计在11月底前结束',
      '客户服务部未收到重大投诉，平均响应时间15分钟',
      '供应商没有按时交货，两台服务器的安装推迟了3周',
      '未来半年公司非常重视信息安全，计划投入至少200万元',
      '测试环境可用性低于99%，不符合内部标准'
    ]
  },
  'contract (zh)': {
    source: [
      '本合同总金额为人民币580,000元，分三期支付。',
      '乙方不得将本合同项下的义务转让给第三方。',
      '甲方同意在验收合格后10个工作日内支付尾款。',
      '设备净重不超过25公斤，保修期为24个月。',
      '无锡分公司负责现场安装，特别要求施工人员持证上岗。',
      '未经甲方书面同意，乙方禁止对外披露项目资料。',
      '双方对交付标准的理解没有区别，别人无权修改附件。'
    ].join('\n'),
    quotes: [
      '本合同总金额为人民币580,000元，分三期支付',
      '乙方不得将本合同项下的义务转让给第三方',
      '甲方同意在验收合格后10个工作日内支付尾款',
      '设备净重不超过25公斤，保修期为24个月',
      '无锡分公司负责现场安装，特别要求施工人员持证上岗',
      '未经甲方书面同意，乙方禁止对外披露项目资料',
      '双方对交付标准的理解没有区别'
    ],
    paraphrases: [
      '合同总金额为58万元人民币，分三期支付',
      '乙方不能将本合同项下的义务转让给第三方',
      '甲方同意验收合格后10个工作日内支付尾款',
      '设备净重不超过25kg，保修期24个月',
      '无锡分公司负责现场安装，要求施工人员持证上岗',
      '未经甲方书面同意，乙方不得对外披露项目资料',
      '双方对交付标准的理解并没有区别'
    ]
  },
  'market note (zh)': {
    source: [
      '上半年公司营收达到5.2亿元，较去年同期上升12%。',
      '原材料价格下降了8%，毛利率提高3个百分点。',
      '海外业务仍然亏损，但亏损额减少至1,200万元。',
      '董事会拒绝了该项收购方案，认为估值过高。',
      '管理层未必接受新的考核指标，不过愿意继续讨论。',
      '活跃用户超过1,200万，非洲市场的占比不到5%。',
      '该产品并非首次涨价，上一次调整是在两年前。'
    ].join('\n'),
    quotes: [
      '上半年公司营收达到5.2亿元，较去年同期上升12%',
      '原材料价格下降了8%，毛利率提高3个百分点',
      '海外业务仍然亏损，但亏损额减少至1,200万元',
      '董事会拒绝了该项收购方案，认为估值过高',
      '管理层未必接受新的考核指标，不过愿意继续讨论',
      '活跃用户超过1,200万，非洲市场的占比不到5%',
      '该产品并非首次涨价，上一次调整是在两年前'
    ],
    paraphrases: [
      '上半年公司营收达5.2亿元，较去年同期增长12%',
      '原材料价格下跌8%，毛利率提升3个百分点',
      '海外业务仍在亏损，亏损额减少到1200万元',
      '董事会否决了该项收购方案，认为估值过高',
      '管理层不一定接受新的考核指标，但愿意继续讨论',
      '活跃用户突破1200万，非洲市场占比不足5%',
      '该产品不是首次涨价，上一次调整在两年前'
    ]
  },
  'service report (en)': {
    source: [
      'The support team resolved 1,240 tickets in the third quarter, up 12% from the second quarter.',
      'The new billing service does not support refunds for annual plans.',
      'Average response time decreased to 45 minutes, below the target of 60 minutes.',
      'The vendor rarely meets the delivery deadline and has not provided a recovery plan.',
      'Notable improvements include faster search and a notes panel.',
      'No customer data was lost during the outage on March 5, 2026.',
      'The company refused to extend the support contract beyond 24 months.'
    ].join('\n'),
    quotes: [
      'The support team resolved 1,240 tickets in the third quarter, up 12% from the second quarter',
      'The new billing service does not support refunds for annual plans',
      'Average response time decreased to 45 minutes, below the target of 60 minutes',
      'The vendor rarely meets the delivery deadline and has not provided a recovery plan',
      'Notable improvements include faster search and a notes panel',
      'No customer data was lost during the outage on March 5, 2026',
      'The company refused to extend the support contract beyond 24 months'
    ],
    paraphrases: [
      'The support team resolved 1240 tickets in the third quarter, up 12% from the second',
      "The new billing service doesn't support refunds for annual plans",
      'The average response time fell to 45 minutes, below the 60 minute target',
      'The vendor seldom meets the delivery deadline and has not provided a recovery plan',
      'Notable improvements include a faster search and notes panel',
      'No customer data was lost in the outage on March 5, 2026',
      'The company declined to extend the support contract beyond 24 months'
    ]
  },
  'product sheet (en)': {
    source: [
      'The device weighs 5 kg and runs for at least 8 hours on one charge.',
      'It cannot be used outdoors without the protective cover.',
      'The list price is $1,299, including a 2-year warranty.',
      'Storage increased from 256 GB to 512 GB in the current model.',
      'The unit has never failed the drop test at a height of 1.5 meters.',
      'Users are not allowed to open the housing.',
      'Shipping takes no more than 5 days within Europe.'
    ].join('\n'),
    quotes: [
      'The device weighs 5 kg and runs for at least 8 hours on one charge',
      'It cannot be used outdoors without the protective cover',
      'The list price is $1,299, including a 2-year warranty',
      'Storage increased from 256 GB to 512 GB in the current model',
      'The unit has never failed the drop test at a height of 1.5 meters',
      'Users are not allowed to open the housing',
      'Shipping takes no more than 5 days within Europe'
    ],
    paraphrases: [
      'The device weighs 5 kilograms and runs at least 8 hours on one charge',
      'It can not be used outdoors without the protective cover',
      'The list price is 1,299 USD, including a two-year warranty',
      'Storage grew from 256 GB to 512 GB in the current model',
      'The unit never failed the drop test at a height of 1.5 m',
      'Users may not open the housing',
      'Shipping takes at most 5 days within Europe'
    ]
  },
  'meeting minutes (en)': {
    source: [
      'The board approved the budget of 2.5 million euros for 2027.',
      'Three members were not present, and nobody objected to the plan.',
      'The launch was postponed by two weeks because the audit is not complete.',
      'Marketing spending will be reduced by 15% next year.',
      'The team agreed to hire more than ten engineers before June.',
      'Without further funding, the pilot will end in September.'
    ].join('\n'),
    quotes: [
      'The board approved the budget of 2.5 million euros for 2027',
      'Three members were not present, and nobody objected to the plan',
      'The launch was postponed by two weeks because the audit is not complete',
      'Marketing spending will be reduced by 15% next year',
      'The team agreed to hire more than ten engineers before June',
      'Without further funding, the pilot will end in September'
    ],
    paraphrases: [
      'The board approved a budget of 2.5 million euros for 2027',
      'Three members were absent, and nobody objected to the plan',
      'The launch was postponed by 2 weeks because the audit is incomplete',
      'Marketing spending will be cut by 15% next year',
      'The team agreed to hire over ten engineers before June',
      'Without more funding, the pilot will end in September'
    ]
  }
}

function refused(kind: 'quotes' | 'paraphrases'): string[] {
  return Object.values(REPORTS).flatMap((report) => {
    const { spans } = verifyClaimsDeterministically({
      title: 'True claims',
      producerKind: 'bot_cli',
      source: { kind: 'inline_text', label: 'report.md', text: report.source },
      claims: report[kind].map((extractionText) => ({ extractionClass: 'fact', extractionText }))
    })
    return spans
      .filter((span) => span.alignmentStatus === 'ungrounded')
      .map((span) => span.extractionText)
  })
}

describe('true claims', () => {
  it('passes every exact quote', () => {
    for (const { source, quotes } of Object.values(REPORTS)) {
      expect(quotes.filter((quote) => !source.includes(quote))).toEqual([])
    }
    expect(refused('quotes')).toEqual([])
  })

  it('refuses only these light paraphrases', () => {
    expect(refused('paraphrases')).toEqual([
      // Too many moved words for the text match itself; no number or negation is the reason.
      'The average response time fell to 45 minutes, below the 60 minute target'
    ])
  })
})
