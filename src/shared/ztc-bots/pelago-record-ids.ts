// Takes the numbers Pelago gives its records out of a sentence, and with a number the words that only announce it:
// "Done, task ID: D-1a2b3c4d. Next ..." reads "Done. Next ...". They mean nothing to a reader.

/** Tasks, approvals and questions. */
const RECORD_ID_RE = /\x60?\b[DPQ]-[0-9a-f]{8,32}\b\x60?/gi
/** Where a number stood. */
const HOLE = '\uE000'
/** Where a number went together with the words around it. */
const GAP = '\uE001'

/** What may follow a number when nothing more is said of it. */
const END = '(?=[ \\t]*(?:[\uFF0C,\u3001;\uFF1B\u3002.!\uFF01?\uFF1F)\uFF09\\]\u3011\\n]|$))'
const IS = '(?:[:\uFF1A=]|\u4E3A|\u70BA|\u662F)'
const ID_WORD = '(?:ID|number|\u7F16\u53F7|\u7DE8\u865F|\u5355\u53F7|\u55AE\u865F)'
const RECORD =
  '(?:sub-?tasks?|tasks?|delegations?|approvals?|requests?|questions?|\u5B50?\u4EFB[\u52A1\u52D9]|\u59D4\u6D3E|\u6D3E[\u5355\u55AE]|[\u5BA1\u5BE9]\u6279|\u7533[\u8BF7\u8ACB]|\u63D0[\u95EE\u554F])'
const LINKS = new RegExp(`${HOLE}(?:(?:\\s|[\u3001,\uFF0C/&]|\u548C|\u4E0E|\u53CA|and)*${HOLE})+`, 'g')
/** A clause that says nothing but "task ID: number". */
const ANNOUNCED = new RegExp(
  `(?:[\uFF0C,\u3001;\uFF1B]\\s*|(?<=(?:^|[\u3002.!\uFF01?\uFF1F:\uFF1A(\uFF08\\[\u3010\\n])\\s*))(?:${RECORD}\\s*${ID_WORD}?|${ID_WORD})\\s*${IS}\\s*${HOLE}${END}`,
  'gi'
)
/** "ID: number" in a clause that says more, and a colon that leads to nothing now. */
const NAMED = new RegExp(`\\s*(?:${ID_WORD}\\s*${IS}?|[:\uFF1A](?=\\s*${HOLE}${END}))\\s*${HOLE}`, 'gi')
const BRACKETS = new RegExp(`[(\uFF08[\u3010]\\s*[${HOLE}${GAP}]\\s*[)\uFF09\\]\u3011]`, 'g')
/** What ended the clause that went, after a sentence that had ended already, or at the very start. */
const LEFT_OVER = new RegExp(`(^|[\u3002.!\uFF01?\uFF1F\uFF1B;\uFF1A:]\\s*)${GAP}\\s*[\uFF0C,\u3001;\uFF1B\u3002.]\\s*`, 'g')

export function withoutRecordIds(text: string, ids: RegExp = RECORD_ID_RE): string {
  const holed = text.replace(ids, HOLE)
  if (holed === text) {
    return text
  }
  return holed
    .replace(LINKS, HOLE)
    .replace(ANNOUNCED, GAP)
    .replace(NAMED, HOLE)
    .replace(BRACKETS, GAP)
    .replace(LEFT_OVER, '$1')
    .replace(new RegExp(`[ \\t]*[${HOLE}${GAP}][ \\t]*`, 'g'), ' ')
    .replace(/(?<=\S)[ \t]{2,}/g, ' ')
    .replace(/[ \t]+(?=[\uFF0C,\u3001;\uFF1B\u3002.!\uFF01?\uFF1F:\uFF1A)\uFF09]|$)/gm, '')
    .replace(/^[ \t]+/, '')
}
