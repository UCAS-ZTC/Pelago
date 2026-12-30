// Whether what the owner wrote is a plain yes. Used before an employee may pass a yes on for a plan, or
// for a scheduled task that was tried first. Anything less clear goes to the button.

export type PlainYesTo =
  /** Switch a plan on. */
  | 'confirm'
  /** Try a plan once. */
  | 'trial'
  /** Use what has just been tried, seen by the owner with its result. */
  | 'trial-result'

// Traditional forms of the words below, so that every rule is written once.
const SIMPLE: Record<string, string> = {
  '\u78ba': '\u786e',
  '\u8a8d': '\u8ba4',
  '\u555f': '\u542f',
  '\u5553': '\u542f',
  '\u5c0d': '\u5bf9',
  '\u904e': '\u8fc7',
  '\u9019': '\u8fd9',
  '\u958b': '\u5f00',
  '\u6c92': '\u6ca1',
  '\u554f': '\u95ee',
  '\u984c': '\u9898',
  '\u8a66': '\u8bd5',
  '\u63db': '\u6362',
  '\u932f': '\u9519',
  '\u5225': '\u522b',
  '\u8b8a': '\u53d8',
  '\u5f8c': '\u540e',
  '\u6642': '\u65f6',
  '\u52d5': '\u52a8',
  '\u9ede': '\u70b9',
  '\u9ebc': '\u4e48',
  '\u9ebd': '\u4e48',
  '\u70ba': '\u4e3a',
  '\u7232': '\u4e3a',
  '\u9084': '\u8fd8',
  '\u7d66': '\u7ed9',
  '\u8a34': '\u8bc9',
  '\u5e6b': '\u5e2e',
  '\u8aaa': '\u8bf4',
  '\u8b1b': '\u8bb2',
  '\u7d39': '\u7ecd',
  '\u91cb': '\u91ca',
  '\u767c': '\u53d1',
  '\u8655': '\u5904',
  '\u9577': '\u957f',
  '\u96e3': '\u96be',
  '\u5e7e': '\u51e0',
  '\u4f86': '\u6765',
  '\u8a2d': '\u8bbe',
  '\u5167': '\u5185',
  '\u55ce': '\u5417',
  '\u5011': '\u4eec',
  '\u6c7a': '\u51b3',
  '\u6e96': '\u51c6',
  '\u6a23': '\u6837',
  '\u5f9e': '\u4ece',
  '\u72c0': '\u72b6',
  '\u614b': '\u6001',
  '\u6557': '\u8d25',
  '\u904b': '\u8fd0',
  '\u9032': '\u8fdb',
  '\u500b': '\u4e2a',
  '\u88e1': '\u91cc',
  '\u6e2c': '\u6d4b',
  '\u9280': '\u94f6'
}

function simplify(text: string): string {
  return [...text.replace(/\u2019/g, "'")].map((char) => SIMPLE[char] ?? char).join('')
}

// Said with a "no" word in it, yet nothing is refused: not bad, nothing to change, the rest stays as it is.
const HARMLESS_ZH =
  /\u4e0d\u9519|\u4e0d\u7528(?:\u518d)?(?:\u6539|\u8bd5|\u8dd1|\u770b)\u4e86?|(?:\u6ca1|\u6ca1\u6709)(?:\u4ec0\u4e48)?(?:\u522b\u7684|\u8981\u6539\u7684)\u4e86?|(?:\u522b\u7684|\u5176\u4ed6\u7684?|\u5176\u5b83\u7684?|\u65f6\u95f4|\u540d\u5b57)\u90fd?(?:\u4e0d\u53d8|\u7167\u65e7|\u4e0d\u52a8|\u4e0d\u7528\u6539|\u522b\u52a8)/g
const FINE_ZH = /\u6ca1(?:\u6709|\u4ec0\u4e48|\u5565)*\u95ee\u9898/g
const HARMLESS_EN = /\bno (?:more )?(?:changes?|issues?)(?: needed)?\b|\bgood (?:morning|afternoon|evening|night|day|question)\b/gi
const FINE_EN = /\bno problems?\b/gi

const EDGE = '[\\s\uFF0C\u3002\uFF01\u3001\uFF1B,.!;]'
const YES_ZH = new RegExp(
  [
    // may do; not "may you look", "may you send me"
    '\u53ef\u4ee5(?!\u770b|\u7ed9\u6211|\u544a\u8bc9|\u5e2e|\u8bf4|\u67e5|\u8bb2|\u4ecb\u7ecd|\u89e3\u91ca|\u518d|\u53d1(?!\u5427|\u4e86)|\u5148(?!\u8fd9\u6837|\u7528|\u6309|\u542f\u7528))',
    // good and all right as answers; not "seems", "many", nor inside "run", "carry out", "bank"
    `(?:^|${EDGE}|[\u5f88\u633a\u90fd\u90a3\u4e5f\u5c31\u592a])\u597d(?![\u50cf\u8c61\u591a\u51e0\u5947\u4e45\u5904\u957f\u6b79\u597d\u96be\u5728]|\u4e86(?:\u544a\u8bc9|\u53eb|\u901a\u77e5|\u53d1|\u8ddf|\u540e))`,
    `(?:^|${EDGE}|[\u4e5f\u90fd\u5c31\u90a3\u8fd8])\u884c(?=$|${EDGE}|[\u5427\u4e86\u7684\u554a\u5440\u4f60\u5c31])`,
    '\u540c\u610f|\u5c31\u8fd9\u6837|\u6ca1\u95ee\u9898|\u5f00\u59cb\u5427',
    // confirm and switch on as orders; not "confirm the time", "after it is switched on"
    '\u786e\u8ba4(?!\u4e00\u4e0b|\u4e0b|\u524d|\u540e|\u5b8c|\u8fc7|\u65f6|\u518d)',
    '\u542f\u7528(?!\u524d|\u540e|\u4e4b|\u4ee5|\u65f6|\u72b6\u6001|\u5931\u8d25)',
    '\u6279\u51c6(?!\u524d|\u540e|\u6587)',
    `(?:\u901a\u8fc7|\u5bf9\u7684)(?=$|${EDGE}|[\u5427\u4e86\u5c31])`
  ].join('|')
)
const YES_EN =
  /\b(?:ok|okay|yes|yep|yeah|sure|fine|good|agreed?|confirm(?:ed)?|approved?|go ahead|do it|enable|switch it on|looks good|lgtm)\b/i

// not, don't, wait, forget it, change to, but, if, before, let me see, how, what, why, whether, or a question mark
const NOT_YET_ZH =
  /\u4e0d|\u522b|\u5148\u7b49|\u7b49\u6211|\u7b49\u4e00|\u7b49\u4e0b|\u7b49\u7b49|\u7a0d\u540e|\u665a\u70b9|\u56de\u5934|\u518d\u8bf4|\u518d\u770b|\u518d\u51b3\u5b9a|\u7b97\u4e86|\u53d6\u6d88|\u6539\u6210|\u6539\u4e00|\u6539\u4e0b|\u6539\u5230|\u6539\u4e3a|\u6539\u5728|\u6362\u6210|\u6362\u5230|\u4f46|\u53ea\u662f|\u53ef\u662f|\u5982\u679c|\u8981\u662f|\u5047\u5982|\u9664\u975e|\u7684\u8bdd|\u4e4b\u524d|\u4ee5\u524d|\u770b\u770b|\u770b\u4e00\u4e0b|\u7ed9\u6211\u770b|\u6709\u95ee\u9898|\u6709\u9519|\u591a\u5c11|\u4e3a\u4ec0\u4e48|\u4e3a\u5565|\u600e\u4e48|\u4ec0\u4e48|\u54ea|\u662f\u5426|\u5417|\uff1f|\?/
const NOT_YET_EN =
  /\b(?:not|no|don'?t|do not|never|can'?t|cannot|wait|hold|stop|cancel|change|instead|but|except|if|before|until|later|show me|why|how|what|which|whether|unless)\b/i

// try, run once
const TRY_IT = /\u8bd5|\u8dd1\u4e00|\b(?:try|trial|test|run it)\b/i
// switch on, confirm, start using
const SWITCH_ON = /\u542f\u7528|\u786e\u8ba4|\u5f00\u542f|\b(?:enable|confirm|switch it on|turn it on)\b/i
const FIRST = /\u5148|\bfirst\b/i

// After a trial the words of our own buttons are a yes too: use the new one, start running on time.
const USE_TRIED_ZH = new RegExp(
  `(?:\u5c31)?(?:(?:\u6362|\u6539|\u5207\u6362)(?:\u6210|\u5230|\u4e0a|\u4e3a)|\u7528\u4e0a?|\u6309)(?:\u8fd9\u4e2a)?\u65b0(?:\u7684|\u7248\u672c?|\u8bbe\u7f6e|\u5185\u5bb9|\u8981\u6c42)?(?=$|${EDGE}|[\u5427\u4e86\u6765\u8dd1\u5c31])|\u6362(?:\u4e86|\u4e0a|\u8fc7\u6765)?\u5427|(?:\u6309\u65f6|\u6b63\u5f0f|\u5f00\u59cb)\u8dd1(?=$|${EDGE}|[\u5427\u4e86])`,
  'g'
)
const USE_TRIED_EN =
  /\b(?:(?:switch|change) to|use|go with|take) (?:the )?new (?:one|version|settings?)\b|\b(?:turn|switch) it on\b/gi
// try again, run it once more, try it first
const ANOTHER_TRIAL = /(?:\u518d|\u91cd\u65b0?|\u591a|\u5148)(?:\u8bd5|\u8dd1|\u6d4b|\u6765\u4e00)|\b(?:again|another|once more|first)\b/i

function switchesOnBeforeTrying(text: string): boolean {
  const on = text.search(SWITCH_ON)
  return on !== -1 && on < text.search(TRY_IT) && !FIRST.test(text)
}

export function isPlainYes(written: string, to: PlainYesTo): boolean {
  const text = simplify(written)
    .replace(HARMLESS_ZH, ' ')
    .replace(HARMLESS_EN, ' ')
    .replace(FINE_ZH, '\u6ca1\u95ee\u9898')
    .replace(FINE_EN, 'ok')
  if (to === 'trial-result') {
    const said = text.replace(USE_TRIED_ZH, ' ok ').replace(USE_TRIED_EN, ' ok ')
    return saysYes(said) && !holdsBack(said) && !ANOTHER_TRIAL.test(said)
  }
  const said = saysYes(text) || (to === 'trial' && TRY_IT.test(text))
  // "Try it first" is a yes to the trial only; "switch it on and run it once" is a yes to the plan.
  const onlyTrial = to === 'confirm' && TRY_IT.test(text) && !switchesOnBeforeTrying(text)
  return said && !onlyTrial && !holdsBack(text)
}

const saysYes = (text: string): boolean => YES_ZH.test(text) || YES_EN.test(text)
const holdsBack = (text: string): boolean => NOT_YET_ZH.test(text) || NOT_YET_EN.test(text)
