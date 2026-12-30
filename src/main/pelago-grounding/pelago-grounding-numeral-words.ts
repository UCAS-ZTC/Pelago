// Everyday words that contain a numeral character but state no quantity.
// Leaving a word out is safe: a numeral read as a quantity can only turn a pass into "please check".

// `word!xy` skips the word unless the next character is x or y; `word?xy` also needs a next Han character.
const NON_QUANTITY_WORDS = [
  '一起!事案交安火诉訴投纠糾严嚴重故车車',
  '十分?钟鐘鍾之的',
  '四季!度',
  '万分!之',
  '萬分!之',
  '万一!千百十个個',
  '萬一!千百十个個',
  '一点点 一點點 一点儿 一點兒 差一点 差一點 一点也 一點也 一点都 一點都',
  '一定 一般 一样 一樣 一直 一些 一旦 一致 一切 一同 一向 一律 一再 一贯 一貫 一系列 一味 一共 一经 一經 一概 一并 一併',
  '一举 一舉 一连 一連 一流 一体 一體 一番 一边 一邊 一旁 一方面 一会儿 一會兒 一带一路 一帶一路 一次性 一如 一齐 一齊',
  '一路!公',
  '一瞬 一心 一口气 一口氣 一刀切 一把手 一站式 一元化 一目了然 一帆风顺 一帆風順 一视同仁 一視同仁 一网打尽 一網打盡',
  '一鼓作气 一鼓作氣 一心一意 一清二楚 一干二净 一乾二淨 一五一十 一举两得 一舉兩得',
  '一一!零〇一二三四五六七八九',
  '统一 統一 唯一 单一 單一 专一 專一 同一 逐一 合一 任一 归一 歸一 划一 劃一 其一 之一 不一 独一无二 獨一無二 说一不二 說一不二',
  '二手 二维 二維 二胡 二次元 二氧化 三氧化',
  '三明治 三文鱼 三文魚 三峡 三峽 三亚 三亞 三星!级級酒 三轮车 三輪車 三角形 三角洲 三角函数 三角函數 长三角 長三角 珠三角 三脚架 三腳架',
  '三里屯 三明市 三农 三農 再三 三心二意 三三两两 三三兩兩 三番五次 张三 張三 李四 王五 赵六 趙六',
  '四川 四肢 四合院 四海 四面八方 四通八达 四通八達 四舍五入 四捨五入 五金 五官 五粮液 五糧液 五台山 五道口',
  '五谷 五穀 五花八门 五花八門 五颜六色 五顏六色 六安 六神 七夕 七匹狼 七嘴八舌 七上八下 乱七八糟 亂七八糟 八卦 八达岭 八達嶺 八宝 八寶 王八',
  '九江 九寨 九龙 九龍 九州 九阳 九陽 九牛一毛 十足 十字 十堰 十三陵 十全十美 十万火急 十萬火急 两岸 兩岸 两性 兩性 两栖 兩棲 两极 兩極 两全其美 兩全其美',
  '接二连三 接二連三 不三不四 丢三落四 丟三落四 举一反三 舉一反三 朝三暮四 略知一二',
  '百度 百货 百貨 百姓 百科 百事可乐 百事可樂 百合 百灵 百靈 百般 百分点 百分點 百分比 百分制 百花齐放 百花齊放 百里挑一',
  '千方百计 千方百計 千里马 千里馬 千禧 千斤顶 千斤頂 千家万户 千家萬戶 千变万化 千變萬化 千载难逢 千載難逢 千钧一发 千鈞一髮 成千上万 成千上萬 千千万万 千千萬萬',
  '千万别 千萬別 千万不 千萬不 千万要 千萬要 千万勿 千萬勿 千万记 千萬記 千万小心 千萬小心',
  '万科 萬科 万达 萬達 万能 萬能 万物 萬物 万岁 萬歲 万象 萬象 万事 萬事 万众 萬眾 万里 萬里 万圣 萬聖 万向 萬向 万维网 萬維網 万般 萬般 万恶 萬惡 万无一失 萬無一失 万万没 萬萬沒 万万不 萬萬不 亿万 億萬',
  '零售 零件 零部件 零配件 零食 零散 零碎 零钱 零錢 零星 零头 零頭 零用 零下 归零 歸零 清零 孤零零 飘零 飄零 凋零',
  '大陆 大陸 登陆 登陸 着陆 著陸 陆续 陸續 陆军 陸軍 陆地 陸地 内陆 內陸 陆战 陸戰 水陆 水陸 陆上 陸上 陆运 陸運 队伍 隊伍 收拾 拾取 拾起 拾金 參加 參考 參與 參數 參照 參閱 參見 參展 參觀 參謀 參賽 參會 參戰',
  '上半 下半 前半 后半 後半 大半 多半 夜半'
].flatMap((line) => line.split(' '))

type NonQuantityWord = { word: string; notBefore: string; needsHan: boolean }

const WORDS_BY_FIRST_CHAR = new Map<string, NonQuantityWord[]>()
for (const entry of NON_QUANTITY_WORDS) {
  const cut = entry.search(/[!?]/)
  const word = cut === -1 ? entry : entry.slice(0, cut)
  const rule = {
    word,
    notBefore: cut === -1 ? '' : entry.slice(cut + 1),
    needsHan: cut !== -1 && entry[cut] === '?'
  }
  const list = WORDS_BY_FIRST_CHAR.get(word[0]!) ?? []
  list.push(rule)
  WORDS_BY_FIRST_CHAR.set(word[0]!, list)
}
for (const list of WORDS_BY_FIRST_CHAR.values()) {
  list.sort((a, b) => b.word.length - a.word.length)
}

/** Every character such a word can start with, for the scanner's candidate class. */
export const NON_QUANTITY_FIRST_CHARS = [...WORDS_BY_FIRST_CHAR.keys()].join('')

// After these a numeral is an ordinal or a weekday: `\u7b2c\u4e00\u5b9a\u5f8b`, `\u5468\u4e00\u5b9a\u4e8e`.
const ORDINAL_OR_WEEKDAY_BEFORE = '\u7b2c\u5468\u9031\u671f'
const HAN_CHAR = /^\p{Script=Han}$/u
// "ten minutes" and "ten points", not "very".
const TEN_MINUTES_OR_POINTS_AFTER = '\u70b9\u9ede\u5f97\u6263\u52a0\u5171'

/** End of the non-quantity word that starts at `pos`, or -1. */
export function nonQuantityWordEnd(text: string, pos: number): number {
  if (ORDINAL_OR_WEEKDAY_BEFORE.includes(text[pos - 1] ?? ' ')) {
    return -1
  }
  for (const { word, notBefore, needsHan } of WORDS_BY_FIRST_CHAR.get(text[pos]!) ?? []) {
    if (!text.startsWith(word, pos)) {
      continue
    }
    const next = text[pos + word.length] ?? ''
    if (next && notBefore.includes(next)) {
      continue
    }
    if (
      needsHan &&
      (!HAN_CHAR.test(next) || TEN_MINUTES_OR_POINTS_AFTER.includes(text[pos - 1] ?? ' '))
    ) {
      continue
    }
    return pos + word.length
  }
  return -1
}
