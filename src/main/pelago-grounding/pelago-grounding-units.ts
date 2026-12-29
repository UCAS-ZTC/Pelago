// Units next to a number. A unit is compared by meaning, never converted: `5 kg` is `5 公斤`, and not `5000 g`.

export type QuantityUnit = {
  /** Meanings; `¥` can be yuan or yen, `pound` money or weight. Two units agree when they share one. */
  keys: readonly string[]
  /** The unit may be left out: `2026` and `2026年` are the same year. */
  isOptional: boolean
  raw: string
  start: number
  end: number
}

type UnitRule = readonly [keys: string, chinese: string, english: string, exactCase?: string]

const REQUIRED_UNITS: readonly UnitRule[] = [
  ['usd', '美元|美金', 'usd|us dollars?|dollars?|bucks'],
  ['eur', '欧元|歐元', 'eur|euros?'],
  ['gbp', '英镑|英鎊', 'gbp|pounds? sterling'],
  ['jpy', '日元|日圆|日圓', 'jpy|yen'],
  ['hkd', '港元|港币|港幣', 'hkd'],
  ['twd', '新台币|新臺幣|台币|臺幣', 'twd|nt dollars?'],
  ['krw', '韩元|韓元', 'krw'],
  [
    'cny',
    '元人民币|元人民幣|人民币|人民幣|元(?![旦素年件老宵])|圆整|圓整|块钱|塊錢',
    'rmb|cny|yuan|renminbi'
  ],
  ['cny jpy', '', '', '[\u00a5\uffe5]'],
  ['usd', '', '', '\\$'],
  ['eur', '', '', '\u20ac'],
  ['gbp', '', '', '\u00a3'],
  ['kg', '公斤|千克(?![拉])', 'kg|kgs|kilograms?|kilogrammes?|kilos?'],
  ['mg', '毫克', 'mg|milligrams?'],
  ['g', '克(?![服隆拉制])', 'grams?|grammes?', 'g'],
  ['t', '公吨|公噸|吨(?!位)|噸(?!位)', 'tons?|tonnes?', 't'],
  ['jin', '斤', ''],
  ['lb gbp', '磅', 'pounds?|lbs?'],
  ['oz', '盎司', 'oz|ounces?'],
  ['km2', '平方公里|平方千米', 'sq ?km|square kilomet(?:er|re)s?|km(?:\u00b2|2)'],
  ['m2', '平方米|平米|㎡', 'sq ?m|sqm|square met(?:er|re)s?|m(?:\u00b2|2)'],
  ['m3', '立方米|立方', 'cubic met(?:er|re)s?|m(?:\u00b3|3)'],
  ['mu', '亩|畝', ''],
  ['ha', '公顷|公頃', 'ha|hectares?'],
  ['km', '公里|千米', 'km|kms|kilomet(?:er|re)s?'],
  ['cm', '厘米|釐米|公分', 'cm|centimet(?:er|re)s?'],
  ['mm', '毫米', 'mm|millimet(?:er|re)s?'],
  ['um', '微米', '(?:\u00b5|\u03bc|u)m|microns?'],
  ['nm', '纳米|納米|奈米', 'nm|nanomet(?:er|re)s?'],
  ['m', '米(?![饭飯粉线線酒面])|公尺', 'met(?:er|re)s?', 'm'],
  ['mile', '英里', 'mi|miles?'],
  ['ft', '英尺', 'ft|foot|feet'],
  ['inch', '英寸|吋', 'inch|inches'],
  ['ml', '毫升', 'ml|millilit(?:er|re)s?'],
  ['l', '公升|升(?![级級学學至到高幅职職温溫])', 'lit(?:er|re)s?|l'],
  ['ms', '毫秒', 'ms|msec|milliseconds?'],
  ['us', '微秒', '(?:\u00b5|\u03bc|u)s|microseconds?'],
  ['s', '秒(?:钟|鐘)?(?![杀殺])', 'sec|secs|seconds?', 's'],
  ['min', '分钟|分鐘', 'mins?|minutes?'],
  ['h', '小时|小時|钟头|鐘頭', 'h|hrs?|hours?'],
  ['workday', '个工作日|個工作日|工作日', '(?:working|business) days?'],
  ['day', '天(?![然空气氣津府])', 'days?'],
  [
    'week',
    '周(?![年边邊围圍报報])|週(?!年)|个星期|個星期|星期(?![一二三四五六日天])|个礼拜|個禮拜',
    'weeks?|wks?'
  ],
  ['month', '个月|個月', 'months?|mos'],
  ['kwh degree', '千瓦时|千瓦時', 'kwh'],
  ['mw', '兆瓦', '', 'MW'],
  ['kw', '千瓦', 'kw|kilowatts?'],
  ['w', '瓦(?![片])', 'watts?', 'W'],
  ['kv', '千伏', 'kv'],
  ['v', '伏', 'volts?', 'V'],
  ['ghz', '吉赫', 'ghz'],
  ['mhz', '兆赫', 'mhz'],
  ['hz', '赫兹|赫茲', 'hz'],
  ['kbps', '', 'kbps'],
  ['mbps', '兆比特每秒', 'mbps'],
  ['gbps', '', 'gbps'],
  ['kb', '', 'kb|kilobytes?'],
  ['mb', '兆字节|兆字節', 'mb|megabytes?'],
  ['gb', '', 'gb|gigabytes?'],
  ['tb', '', 'tb|terabytes?'],
  ['pb', '', 'pb|petabytes?'],
  ['byte', '字节|字節', 'bytes?'],
  ['celsius degree', '摄氏度|攝氏度|℃', '\u00b0 ?c|degrees? celsius'],
  ['fahrenheit', '华氏度|華氏度|℉', '\u00b0 ?f|degrees? fahrenheit'],
  ['degree celsius kwh', '度(?![假过過])', 'degrees?|\u00b0'],
  ['percentagepoint', '个百分点|個百分點|百分点|百分點', 'pp|percentage points?'],
  ['basispoint', '个基点|個基點|基点|基點', 'bps|basis points?'],
  ['times', '倍', 'x|times']
]
const OPTIONAL_UNITS: readonly UnitRule[] = [
  ['quarter', '季度|个季度|個季度', 'quarters?'],
  ['day date', '日(?![常本元期])|号|號', ''],
  ['monthofyear', '月份|月', ''],
  ['year', '年(?:度)?(?![级級轻輕龄齡])', 'years?|yrs?'],
  ['age year', '周岁|週歲|岁|歲', 'years? old'],
  ['clock', '点(?:钟)?|點(?:鐘)?|时|時', "o'clock|[ap]\\.?m\\.?"],
  ['minute point cent', '分(?![之部公别別析类類支布店行校厂廠局])', 'points?|cents?']
]

// Splits at the top-level `|` only.
function splitSpellings(pattern: string): string[] {
  const parts: string[] = []
  let depth = 0
  let part = ''
  for (const char of pattern) {
    depth += char === '(' || char === '[' ? 1 : char === ')' || char === ']' ? -1 : 0
    if (char === '|' && depth === 0) {
      parts.push(part)
      part = ''
    } else {
      part += char
    }
  }
  return [...parts, part].filter(Boolean)
}

/** Characters a spelling can start with. */
function leadingChars(pattern: string): string[] {
  const first = /^(?:\(\?:([^)]*)\)|\[([^\]]*)\]|\\?(.))/su.exec(pattern)!
  return (first[1]?.split('|').map((part) => part[0]!) ?? [...(first[2] ?? first[3]!)]).map(
    (char) => char.toLowerCase()
  )
}

type Spelling = Pick<QuantityUnit, 'keys' | 'isOptional'> & { regex: RegExp }

const SPELLINGS_BY_CHAR = new Map<string, Spelling[]>()

function addSpellings(
  patterns: string,
  keys: string,
  isOptional: boolean,
  ignoreCase: boolean
): void {
  for (const pattern of splitSpellings(patterns)) {
    // A Latin unit must end there: `5 g` is no gram in `5 groups`.
    const boundary = /[a-z)?]$/i.test(pattern) && /[a-z]/i.test(pattern) ? '(?![A-Za-z0-9])' : ''
    const regex = new RegExp(`(?:${pattern})${boundary}`, ignoreCase ? 'iy' : 'y')
    for (const char of new Set(leadingChars(pattern))) {
      const list = SPELLINGS_BY_CHAR.get(char) ?? []
      list.push({ keys: keys.split(' '), isOptional, regex })
      SPELLINGS_BY_CHAR.set(char, list)
    }
  }
}

for (const [rules, isOptional] of [
  [REQUIRED_UNITS, false],
  [OPTIONAL_UNITS, true]
] as const) {
  for (const [keys, chinese, english, exactCase = ''] of rules) {
    addSpellings(chinese, keys, isOptional, false)
    addSpellings(english, keys, isOptional, true)
    addSpellings(exactCase, keys, isOptional, false)
  }
}

/** The longest unit spelling at `pos`, so `千瓦时` is not read as `千瓦`. */
function unitAt(text: string, pos: number): QuantityUnit | null {
  let best: QuantityUnit | null = null
  for (const { regex, keys, isOptional } of SPELLINGS_BY_CHAR.get(text[pos]?.toLowerCase() ?? '') ??
    []) {
    regex.lastIndex = pos
    const raw = regex.exec(text)?.[0]
    if (raw && raw.length > (best?.raw.length ?? 0)) {
      best = { keys, isOptional, raw, start: pos, end: pos + raw.length }
    }
  }
  return best
}

const GAP_RE = /(?:[ \t]{0,2}(?:[\u4e2a\u500b](?=[\u5c0f\u949f\u9418]))?|-)/y
const MAY_BE_UNIT_RE = /^(?:\p{L}|[$\u00a5\uffe5\u20ac\u00a3\u00b0\u2103\u2109\u33a1\u00b5\u03bc])/u
const CURRENCY_BEFORE: readonly (readonly [RegExp, readonly string[]])[] = [
  [/(?:hk\$|hkd)[ \t]{0,2}$/i, ['hkd']],
  [/(?:nt\$|twd)[ \t]{0,2}$/i, ['twd']],
  [/(?:us\$|\$|\uff04|usd|\u7f8e\u5143)[ \t]{0,2}$/i, ['usd']],
  [/(?:\u20ac|eur|\u6b27\u5143)[ \t]{0,2}$/i, ['eur']],
  [/(?:\u00a3|gbp)[ \t]{0,2}$/i, ['gbp']],
  [/(?:rmb|cny|\u4eba\u6c11[\u5e01\u5e63])[ \t]{0,2}$/i, ['cny']],
  [/[\u00a5\uffe5][ \t]{0,2}$/, ['cny', 'jpy']]
]

/** The unit written after, or the currency written before, a number at [start, end). */
export function readUnit(text: string, start: number, end: number): QuantityUnit | null {
  const unit = findUnit(text, start, end)
  // `2026` alone is a year, `3` alone is not three years.
  return unit?.keys.includes('year') && !/^(?:19|20)\d\d$/.test(text.slice(start, end))
    ? { ...unit, isOptional: false }
    : unit
}

function findUnit(text: string, start: number, end: number): QuantityUnit | null {
  GAP_RE.lastIndex = end
  const at = end + (GAP_RE.exec(text)?.[0].length ?? 0)
  const after = MAY_BE_UNIT_RE.test(text.slice(at, at + 1)) ? unitAt(text, at) : null
  if (after) {
    return after
  }
  // The number itself can hold the sign, as in `-$18.50` and `($2.4)`.
  const digitAt = start + Math.max(0, text.slice(start, end).search(/[0-9.\uff10-\uff19]/))
  const before = text.slice(Math.max(0, digitAt - 8), digitAt)
  for (const [pattern, keys] of CURRENCY_BEFORE) {
    const raw = pattern.exec(before)?.[0]
    if (raw) {
      return {
        keys,
        isOptional: false,
        raw: raw.trimEnd(),
        start: digitAt - raw.length,
        end: digitAt
      }
    }
  }
  return null
}

const BRACKETED_RE = /[(\uff08][^()\uff08\uff09\n]{1,12}[)\uff09]|\u5355\u4f4d[:\uff1a][^\n]{1,12}/g

/** Units a table names once for its numbers, as in `Weight (kg)` or `单位：元`. */
export function headerUnits(text: string): string[] {
  return [...text.matchAll(BRACKETED_RE)].flatMap((match) => {
    const inner = /[:\uff1a(\uff08][ \t\u4e07\u842c\u4ebf\u5104\u5343\u767e]*/.exec(match[0])!
    return unitAt(match[0], inner.index + inner[0].length)?.keys ?? []
  })
}
