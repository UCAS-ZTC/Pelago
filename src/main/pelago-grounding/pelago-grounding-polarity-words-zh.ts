// Chinese words that negate a statement or have an opposite, and the words that only look like one.
import type { PolarityMode } from './pelago-grounding-polarity'

export type ChinesePolarityWord = {
  word: string
  keys: readonly string[]
  mode: PolarityMode
  /** The word does not count when one of these characters follows. */
  notBefore: string
  /** The word does not count when one of these characters precedes it. */
  notAfter: string
}

// `word!xy` does not count before x or y; `xy~word` does not count after x or y. The longest word wins.
const NO_POLARITY = [
  '不仅 不僅 不但 不光 不只 不单单 不單單 不断!电電 不斷!电電 不过!关關 不過!关關 只不过 只不過 不管 不论 不論 不久 不时 不時 不日',
  '不同 不同意见 不同意見 不少 不错 不錯 不禁 不由 不愧 不妨 不凡 不俗 不菲 不乏 不难 不難 不锈钢 不鏽鋼 不动产 不動產 不可逆 不可或缺 不可避免 不可抗力 不可否认 不可否認',
  '不得不 不得已 不约而同 不約而同 不外乎 不懈 不惜 不已 不料 不知不觉 不知不覺 不朽 不倒翁 不等!于於同 不亚于 不亞於 不遗余力 不遺餘力 差不多 对不起 對不起 了不起',
  '埋没 埋沒 淹没 淹沒 沉没 沉沒 沒收 没收 没落 沒落 没药 沒藥 吞没 吞沒 覆没 覆沒 出没 出沒 没准 沒準 没错 沒錯',
  '未来 未來 未免 未央 未婚妻 未婚夫 未成年',
  '无锡 無錫 无人机 無人機 无人驾驶 無人駕駛 无人车 無人車 无人值守 無人值守 无人零售 无线 無線 无论 無論 无限 無限 无缝 無縫 无疑 無疑 无数 無數 无比 無比 无非 無非 无奈 無奈 无穷 無窮 无机 無機 无聊 無聊 无花果 無花果 无为 無為',
  '非常 非洲 非凡 非得 非但 除非 莫非 南非 北非 东非 東非 西非 中非合作 中非论坛 中非論壇 中非关系 中非關係 非遗 非遺 是非曲直 大是大非 是非观 非典 非主流',
  '是否 否则 否則 能否 可否 与否 與否 勿忘我 增值 升级 升級 升学 升學 晋升 晉升 降雨 降水 降落 降临 降臨 减肥 減肥 以上海 高低 高下 涨跌 漲跌 升降 增减 增減 上下'
]

const WORDS: readonly (readonly [readonly string[], PolarityMode, string])[] = [
  [
    ['not'],
    'strict',
    '不 没 沒 没有 沒有 未 未曾 未能 尚未 还没 還沒 还没有 還沒有 并未 並未 并没有 並沒有 并没 並沒 并非 並非 并不 並不 绝非 絕非 而非 不是 并不是 並不是 不能 无 無 无法 無法 毫无 毫無 不到 非 勿 否 缺乏 缺少'
  ],
  [['not', 'low'], 'strict', '不足'],
  [
    ['not'],
    'strict',
    '区區特級级类類分個个性识識差辨鉴鑑告派国國送离離临臨永甄赐賜~别!人的名处處墅致具出样樣离離无無称稱 区區特級级类類分個个性识識差辨鉴鑑告派国國送离離临臨永甄赐賜~別!人的名处處墅致具出样樣离離无無称稱'
  ],
  [
    ['never', 'not'],
    'strict',
    '从不 從不 从未 從未 从没 從沒 从没有 從沒有 绝不 絕不 决不 決不 永不'
  ],
  [['maybe'], 'strict', '未必 不一定 不见得 不見得 说不定 說不定'],
  [
    ['rarely'],
    'strict',
    '很少 极少 極少 鲜有 鮮有 几乎不 幾乎不 几乎没有 幾乎沒有 几乎没 幾乎沒 不常 偶尔 偶爾'
  ],
  [['hard'], 'strict', '难以 難以 很难 很難 难于 難於 不易 不容易'],
  [
    ['accept:no'],
    'strict',
    '拒绝 拒絕 拒收 拒付 驳回 駁回 否决 否決 反对 反對 谢绝 謝絕 婉拒 回绝 回絕'
  ],
  [
    ['accept:no', 'not'],
    'strict',
    '不同意 不接受 不批准 不认可 不認可 不赞成 不贊成 不支持 未同意 未批准 未接受'
  ],
  [['accept:yes'], 'optional', '同意 接受 批准 认可 認可 赞成 贊成 采纳 採納 通过 通過'],
  [
    ['allow:no', 'not'],
    'strict',
    '禁止 严禁 嚴禁 不得 不准 不許 不许 不可以 不允许 不允許 请勿 請勿 切勿 禁用'
  ],
  [['allow:yes'], 'optional', '允许 允許 准许 準許 许可 許可 可以'],
  [['truth:no'], 'strict', '否认 否認 否定'],
  [['truth:yes'], 'optional', '承认 承認 确认 確認 肯定'],
  [['result:bad'], 'strict', '失败 失敗 落败 落敗'],
  [['result:good'], 'optional', '成功'],
  [
    ['direction:up'],
    'number',
    '增长 增長 增加 增多 增至 上升 上涨 上漲 上调 上調 上浮 提升 提高 升高 升至 攀升 走高 回升 扩大 擴大 增产 增產 涨幅 漲幅 增幅 新增 扩张 擴張'
  ],
  [
    ['direction:down'],
    'number',
    '下降 下跌 减少 減少 降低 降至 下滑 回落 下调 下調 下浮 缩减 縮減 缩小 縮小 缩水 縮水 压缩 壓縮 削减 削減 走低 收窄 萎缩 萎縮 减产 減產 跌幅 降幅 滑落 收缩 收縮 跌至 减至 減至 裁减 裁減'
  ],
  [
    ['level:above'],
    'number',
    '超过 超過 高于 高於 大于 大於 多于 多於 超出 高出 至少 优于 優於 好于 好於'
  ],
  [
    ['level:above'],
    'strict',
    '不少于 不少於 不低于 不低於 不小于 不小於 未低于 未低於 没有低于 沒有低於 不止 不下于 不下於'
  ],
  [['level:below'], 'number', '低于 低於 少于 少於 小于 小於 至多 劣于 劣於 差于 差於'],
  [
    ['level:below'],
    'strict',
    '不超过 不超過 不高于 不高於 不大于 不大於 不多于 不多於 未超过 未超過 没有超过 沒有超過 没超过 沒超過 不超 未达到 未達到'
  ]
]

// Only a conflict when claim and source each have one side: these words are often dropped in a true paraphrase.
const OPPOSITES = [
  '盈利 盈餘 盈余 获利 獲利 扭亏 扭虧/亏损 虧損',
  '之前 以前 早于 早於/之后 之後 以后 以後 晚于 晚於',
  '提前/推迟 推遲 延期 延后 延後 延迟 延遲',
  '最高 最大 最多/最低 最小 最少',
  '启用 啟用 开启 開啟 打开 打開 开放 開放/停用 关闭 關閉 封闭 封閉',
  '免费 免費/收费 收費 付费 付費',
  '全部 所有 全体 全體/部分',
  '上线 上線/下线 下線 下架',
  '买入 買入 购买 購買 收购 收購 增持/卖出 賣出 出售 减持 減持',
  '流入/流出',
  '进口 進口/出口',
  '国内 國內 境内 境內/国外 國外 境外 海外',
  '内部 內部/外部',
  '领先 領先/落后 落後',
  '快于 快於/慢于 慢於',
  '胜诉 勝訴/败诉 敗訴',
  '加入/退出',
  '入职 入職/离职 離職',
  '开始 開始 启动 啟動 继续 繼續 恢复 恢復 召开 召開 举行 舉行/结束 結束 停止 终止 終止 暂停 暫停 取消 中止',
  '上半年/下半年',
  '上午/下午',
  '正面/负面 負面',
  '利好/利空',
  '高风险 高風險/低风险 低風險',
  '变好 變好 改善 好转 好轉/变差 變差 恶化 惡化',
  '增强 增強 加强 加強/减弱 減弱 削弱',
  '赞成票 贊成票/反对票 反對票',
  '收入/支出'
]

function parseEntry(
  entry: string,
  keys: readonly string[],
  mode: PolarityMode
): ChinesePolarityWord {
  const [before, rest] = entry.includes('~') ? entry.split('~') : ['', entry]
  const [word, notBefore = ''] = rest!.split('!')
  return { word: word!, keys, mode, notBefore, notAfter: before! }
}

const ALL_WORDS: ChinesePolarityWord[] = [
  ...NO_POLARITY.flatMap((line) =>
    line.split(' ').map((entry) => parseEntry(entry, [], 'optional'))
  ),
  ...WORDS.flatMap(([keys, mode, line]) =>
    line.split(' ').map((entry) => parseEntry(entry, keys, mode))
  ),
  ...OPPOSITES.flatMap((line, pair) =>
    line
      .split('/')
      .flatMap((side, index) =>
        side.split(' ').map((entry) => parseEntry(entry, [`pair${pair}:${index}`], 'optional'))
      )
  )
]

/** Words by first character, longest first. */
export const CHINESE_POLARITY_WORDS: ReadonlyMap<string, readonly ChinesePolarityWord[]> = (() => {
  const byFirst = new Map<string, ChinesePolarityWord[]>()
  for (const word of ALL_WORDS) {
    const list = byFirst.get(word.word[0]!) ?? []
    list.push(word)
    byFirst.set(word.word[0]!, list)
  }
  for (const list of byFirst.values()) {
    list.sort((a, b) => b.word.length - a.word.length)
  }
  return byFirst
})()
