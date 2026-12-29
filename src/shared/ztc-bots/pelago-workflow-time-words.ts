// Words that say when something happens. A plan that names a time but is started by hand would never run
// when its owner expects it. ASCII with escapes: this file is reachable from the server bundle.

// "every", an optional count, and a unit from the minute to the year, a part of the day or a weekday; "at set times"
const REPEATED_ZH =
  /\u6bcf(?:\u4e2a|\u500b|\u9694|\u9022)?\s*(?:\d{1,3}|[\u4e00\u4e8c\u4e09\u56db\u4e94\u516d\u4e03\u516b\u4e5d\u5341\u4e24\u5169\u534a]{1,3})?\s*(?:\u4e2a|\u500b)?\s*(?:\u5929|\u65e5|\u5468|\u9031|\u6708|\u5e74|\u5b63|\u5c0f\u65f6|\u5c0f\u6642|\u5206\u949f|\u5206\u9418|\u949f\u5934|\u9418\u982d|\u65e9|\u665a|\u661f\u671f|\u793c\u62dc|\u79ae\u62dc|\u5de5\u4f5c\u65e5|\u5468\u672b|\u9031\u672b)|\u5b9a\u65f6|\u5b9a\u6642|\u5b9a\u671f/
// Monday "to" ...
const WEEKDAY_ZH =
  /(?:\u5468|\u9031|\u661f\u671f|\u793c\u62dc|\u79ae\u62dc)[\u4e00\u4e8c\u4e09\u56db\u4e94\u516d\u65e5\u5929]\s*(?:\u5230|\u81f3|[-~\uff5e\u2014])/
// a part of the day, a weekday or the weekend, then a clock time
const CLOCK_ZH =
  /(?:\u65e9\u4e0a|\u65e9\u6668|\u4e0a\u5348|\u4e2d\u5348|\u4e0b\u5348|\u508d\u665a|\u665a\u4e0a|\u51cc\u6668|\u5de5\u4f5c\u65e5|\u5468\u672b|\u9031\u672b)\s*(?:\d{1,3}|[\u4e00\u4e8c\u4e09\u56db\u4e94\u516d\u4e03\u516b\u4e5d\u5341\u4e24\u5169\u534a]{1,3})\s*(?:\u70b9|\u9ede|:|\uff1a|\u65f6|\u6642)/
const REPEATED_EN =
  /\b(?:every|each)\s+(?:other\s+)?(?:\d+\s+)?(?:weekday|workday|day|week|month|year|quarter|hour|minute|morning|noon|afternoon|evening|night|work\s+day|working\s+day|business\s+day|mon|tues|wednes|thurs|fri|satur|sun)|\b(?:daily|weekly|monthly|hourly|nightly|biweekly|quarterly|yearly)\b|\bon\s+(?:weekdays|workdays)\b/i
const CLOCK_EN = /\bat\s+\d{1,2}(?::\d{2}\b|(?::\d{2})?\s*(?:a\.?m\b|p\.?m\b|o'?clock\b))/i

const TIME_WORDS = [REPEATED_ZH, WEEKDAY_ZH, CLOCK_ZH, REPEATED_EN, CLOCK_EN]

/** The first words in these texts that speak of a time, as they stand there; null when none do. */
export function workflowTimeWords(texts: readonly (string | null | undefined)[]): string | null {
  for (const text of texts) {
    for (const words of TIME_WORDS) {
      const hit = text ? words.exec(text) : null
      if (hit) {
        return hit[0].trim()
      }
    }
  }
  return null
}
