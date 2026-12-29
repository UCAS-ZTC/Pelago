// English words that negate a statement or have an opposite, and the phrases that only look like one.
import type { PolarityMode } from './pelago-grounding-polarity'

const NUMBER_AHEAD =
  '(?= ?(?:by |to |about |around )?[$\u20ac\u00a3\u00a5]?(?:\\d|one|two|three|four|five|six|seven|eight|nine|ten|twenty|fifty|a hundred|a thousand))'
const NT =
  "(?:do|does|did|is|are|was|were|wo|ca|could|should|would|have|has|had|need|might)n['\u2019]t"
const NEGATOR = `(?:${NT}|cannot|can not|not|never)`

/** Tried in this order at each word, so a phrase stands before the words in it. */
export const ENGLISH_POLARITY_PATTERNS: readonly (readonly [
  keys: readonly string[],
  mode: PolarityMode,
  pattern: string
])[] = [
  [[], 'optional', 'not only|not just|not least|no doubt|no matter|nothing but|no\\. ?(?=\\d)'],
  [
    ['level:below'],
    'strict',
    `${NEGATOR} (?:to |have |be )?exceed(?:s|ed|ing)?|(?:no|not) (?:more|greater|higher|longer|later) than|at most|up to${NUMBER_AHEAD}`
  ],
  [['level:above'], 'strict', '(?:no|not) (?:less|fewer|lower) than|at least|in excess of'],
  [
    ['level:above'],
    'number',
    `(?:more|greater|higher|longer) than|above|over${NUMBER_AHEAD}|exceed(?:s|ed|ing)?`
  ],
  [
    ['level:below'],
    'number',
    `(?:less|fewer|lower|smaller|shorter) than|below|under${NUMBER_AHEAD}`
  ],
  [
    ['allow:no', 'not'],
    'strict',
    "prohibit(?:s|ed|ing)?|forbid(?:s|den)?|forbade|bans?|banned|disallow(?:s|ed)?|must not|mustn['\u2019]t|(?:is|are|was|were)n['\u2019]t (?:allowed|permitted)|not (?:allowed|permitted)"
  ],
  [['maybe', 'not'], 'strict', '(?:may|might) not'],
  [['maybe'], 'strict', 'not necessarily|unlikely'],
  [['rarely'], 'strict', 'hardly|rarely|seldom|scarcely|barely|almost never'],
  [['hard'], 'strict', '(?:hard|difficult) to|struggl(?:e|es|ed|ing) to'],
  [['not', 'result:bad'], 'strict', 'fail(?:s|ed|ing)? to'],
  [['result:bad'], 'strict', 'fail(?:s|ed|ing|ures?)?|unsuccessful(?:ly)?'],
  [['result:good'], 'optional', 'succeed(?:s|ed)?|success(?:es|ful|fully)?|pass(?:es|ed)?'],
  [['never', 'not'], 'strict', 'never|at no time'],
  [
    ['not'],
    'strict',
    `${NT}|cannot|can not|no longer|not|no|none|nothing|nobody|no one|neither|nor|without|unable|lack(?:s|ed|ing)?|absent`
  ],
  [
    ['accept:no'],
    'strict',
    'refus(?:e|es|ed|ing|als?)|reject(?:s|ed|ing|ions?)?|oppos(?:e|es|ed|ing)|disagree(?:s|d|ing|ments?)?|disapprov(?:e|es|ed|al)|veto(?:es|ed)?|turned down|declin(?:e|es|ed|ing) to(?! ?[$\u20ac\u00a3\u00a5]?\\d)'
  ],
  [
    ['accept:yes'],
    'optional',
    'agree(?:s|d|ing)?|accept(?:s|ed|ing|ance)?|approv(?:e|es|ed|ing|al)'
  ],
  [['allow:yes'], 'optional', 'allow(?:s|ed|ing)?|permit(?:s|ted)?'],
  [['truth:no'], 'strict', 'den(?:y|ies|ied|ying|ials?)'],
  [['truth:yes'], 'optional', 'admit(?:s|ted)?|confirm(?:s|ed)?|acknowledg(?:e|es|ed)'],
  [
    ['direction:up'],
    'number',
    `increas(?:e|es|ed|ing)|ris(?:e|es|ing|en)|rose|grow(?:s|n|ing|th)?|grew|climb(?:s|ed)?|surg(?:e|es|ed)|jump(?:s|ed)?|up${NUMBER_AHEAD}`
  ],
  [
    ['direction:down'],
    'number',
    `decreas(?:e|es|ed|ing)|declin(?:e|es|ed|ing)|drop(?:s|ped|ping)?|fall(?:s|en|ing)?|fell|shr(?:ink|inks|ank|unk)|reduc(?:e|es|ed|ing|tions?)|cuts?|lower(?:s|ed|ing)|plung(?:e|es|ed)|slump(?:s|ed)?|dip(?:s|ped)?|down${NUMBER_AHEAD}`
  ],
  [
    ['direction:up'],
    'optional',
    'gain(?:s|ed)?|rais(?:e|es|ed|ing)|expand(?:s|ed)?|improv(?:e|es|ed)'
  ]
]

/** Only a conflict when claim and source each have one side. */
export const ENGLISH_OPPOSITES: readonly (readonly [string, string])[] = [
  ['profit(?:s|able|ability)?', 'loss(?:es)?'],
  ['before|prior to|earlier than', 'after|later than'],
  ['maximum|max|highest|largest|biggest', 'minimum|min|lowest|smallest|least|fewest'],
  ['more', 'less|fewer'],
  ['all|many|most', 'few|some'],
  ['voted for|in favou?r of', 'against'],
  ['high|higher', 'low|lower'],
  ['enabl(?:e|es|ed)|activat(?:e|es|ed)', 'disabl(?:e|es|ed)|deactivat(?:e|es|ed)'],
  ['open(?:s|ed)?', 'clos(?:e|es|ed)|shut'],
  [
    'start(?:s|ed)?|beg(?:in|ins|an)|continu(?:e|es|ed)|resum(?:e|es|ed)|launch(?:es|ed)?',
    'stop(?:s|ped)?|end(?:s|ed)?|cancel(?:s|ed|led)?|suspend(?:s|ed)?|terminat(?:e|es|ed)'
  ],
  ['buy|buys|bought|acquir(?:e|es|ed)|purchas(?:e|es|ed)', 'sell|sells|sold|divest(?:s|ed)?'],
  ['win|wins|won', 'los(?:e|es|t)'],
  ['includ(?:e|es|ed|ing)', 'exclud(?:e|es|ed|ing)'],
  ['internal', 'external'],
  ['positive', 'negative'],
  ['faster|quicker', 'slower'],
  ['stronger', 'weaker'],
  ['better', 'worse'],
  ['online', 'offline'],
  ['true', 'false'],
  ['advantages?', 'disadvantages?'],
  ['ahead of', 'behind'],
  ['imports?|imported', 'exports?|exported'],
  ['hir(?:e|es|ed)', 'fired|laid off'],
  ['first', 'last']
]
